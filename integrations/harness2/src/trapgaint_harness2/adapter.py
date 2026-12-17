"""Harness² adapter for Trapgaint's existing CLI."""

from __future__ import annotations

import json
import os
import signal
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from harness2.core import tree
from harness2.core.proposer import Proposer, ProposerError, Reply
from harness2.core.spec import BenchPrompts, BenchSpec, ChannelSpec
from harness2.substrate.base import Substrate

MAX_HARNESS_CHARS = 24_000
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build"}

SURFACE = tree.SurfaceSpec(
    name="trapgaint",
    always_on=("systemprompt.md",),
    always_on_max=MAX_HARNESS_CHARS,
    always_on_cap_reason="Trapgaint's learned guidance is limited to 24,000 characters",
    skill_dir="skills",
    skill_name_rule="must_match",
    trigger_hint="Edit only systemprompt.md.",
    autotrigger_file="systemprompt.md",
    trigger_line="{desc}\n",
    subagent_requires_mode=True,
    plugin_dir=None,
    hooks_file=None,
    reject_empty_always_on=False,
)


class TrapgaintAdapter:
    def __init__(self, workspace: Path, state: Path, tasks: list[dict], command: list[str],
                 agent: str, model: str | None, timeout: int, auto: bool):
        self.workspace = workspace.resolve(strict=True)
        self.state = state
        self.sources = state / "sources"
        self.executions = state / "executions"
        self.base = state / "base"
        self.tasks_by_id = {task["id"]: task for task in tasks}
        self.command = command
        self.agent = agent
        self.model = model
        self.timeout = timeout
        self.auto = auto
        # ChannelSpec only accepts the upstream kinds; the session is actually
        # Trapgaint's own CLI (TrapgaintProposer overrides `call` entirely), so the
        # kind is a label and "opencode" is the generic one.
        channel = ChannelSpec("opencode", model or "trapgaint/default", timeout=timeout)
        self.spec = BenchSpec(
            name="trapgaint",
            runs_root=state / "runs",
            install_mode="workspace_config",
            prompts=BenchPrompts(work="Complete the provided task using the existing Trapgaint project workspace."),
            channels={"proposer": channel, "selector": channel},
            state_deliverable=True,
            obs_trunc=50_000,
        )
        self.substrate = TrapgaintSubstrate()
        self.snapshot = state / "snapshot"
        if not self.snapshot.exists():
            copy_workspace(self.workspace, self.snapshot)
        tree.write_tree(SURFACE, self.base_tree(), self.base, stubs=False)
        for task in tasks:
            task_dir = self.sources / task["id"]
            task_dir.mkdir(parents=True, exist_ok=True)
            (task_dir / "task.md").write_text(task["prompt"], encoding="utf-8")

    def tasks(self, split: str = "all") -> list[str]:
        return list(self.tasks_by_id)

    def domain_of(self, task_id: str) -> str:
        return self.tasks_by_id[task_id]["domain"]

    def task_prompt(self, task_id: str) -> str:
        return self.tasks_by_id[task_id]["prompt"]

    def task_files(self, task_id: str) -> Path:
        return self.sources / task_id

    def base_harness(self) -> Path:
        return self.base

    def base_tree(self) -> tree.Tree:
        active = self.workspace / ".trapgaint" / "harness2" / "active.md"
        content = active.read_text(encoding="utf-8") if active.is_file() else ""
        if len(content) > MAX_HARNESS_CHARS:
            raise ValueError(f"active Harness² instructions exceed {MAX_HARNESS_CHARS} characters")
        return {"systemprompt.md": content}

    def validate_tree(self, harness: tree.Tree) -> None:
        if set(harness) != {"systemprompt.md"}:
            raise ValueError("Trapgaint currently adopts only systemprompt.md as learned guidance")
        if len(harness["systemprompt.md"]) > MAX_HARNESS_CHARS:
            raise ValueError(f"systemprompt.md exceeds {MAX_HARNESS_CHARS} characters")

    def execute(self, task_id: str, harness_dir: Path | None, run_id: str, *, timeout: int | None = None) -> Path:
        run_dir = self.executions / run_id
        if (run_dir / "answer.txt").is_file():
            return run_dir
        if run_dir.exists():
            shutil.rmtree(run_dir)
        run_dir.mkdir(parents=True)
        workspace = run_dir / "workspace"
        copy_workspace(self.snapshot, workspace)
        prompt_file = self.sources / task_id / "task.md"
        # None means the base harness: run it with the same guidance `base_tree()`
        # reports, so a proposal is compared against what it actually started from.
        instructions = (harness_dir / "systemprompt.md") if harness_dir else (self.base / "systemprompt.md")
        env = os.environ.copy()
        env["TRAPGAINT_HARNESS2_DISABLED"] = "1"
        env.pop("TRAPGAINT_HARNESS2_INSTRUCTIONS", None)
        if instructions and instructions.is_file():
            env["TRAPGAINT_HARNESS2_INSTRUCTIONS"] = str(instructions.resolve())
        args = [*self.command, "run", "--dir", str(workspace), "--format", "json", "--agent", self.agent]
        if self.model:
            args.extend(["--model", self.model])
        if self.auto:
            args.append("--auto")
        started = time.monotonic()
        try:
            completed = run_process(args, prompt_file.read_text(encoding="utf-8"), env, timeout or self.timeout)
            events = []
            for line in completed.stdout.splitlines():
                try:
                    events.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
            texts = [str(event.get("part", {}).get("text", "")) for event in events if event.get("type") == "text"]
            answer = "\n".join(text for text in texts if text.strip()).strip()
            (run_dir / "trajectory.md").write_text("\n".join(json.dumps(event, ensure_ascii=False) for event in events), encoding="utf-8")
            (run_dir / "stderr.txt").write_text(completed.stderr[-20_000:], encoding="utf-8")
            if completed.returncode != 0 or any(event.get("type") == "error" for event in events) or not answer:
                raise RuntimeError(f"Trapgaint rollout failed (exit {completed.returncode}): {completed.stderr[-1000:]}")
            (run_dir / "answer.txt").write_text(answer, encoding="utf-8")
            (run_dir / "duration.txt").write_text(str(round(time.monotonic() - started, 2)), encoding="utf-8")
        except Exception as exc:
            # Every failure (timeout, OSError, a failed rollout) is recorded on the
            # run directory, so a dead rollout is evidence, not a lost trace.
            (run_dir / "error.txt").write_text(f"{type(exc).__name__}: {exc}", encoding="utf-8")
            raise
        finally:
            shutil.rmtree(workspace, ignore_errors=True)
        return run_dir

    def delivered(self, run_dir: Path) -> bool:
        return (run_dir / "answer.txt").is_file()

    def trajectory(self, run_dir: Path, *, obs_trunc: int) -> str:
        return (run_dir / "trajectory.md").read_text(encoding="utf-8")

    def deliverable_text(self, run_dir: Path) -> str:
        return (run_dir / "answer.txt").read_text(encoding="utf-8")

    def deliverable_files(self, run_dir: Path) -> dict[str, str]:
        return {"answer.txt": self.deliverable_text(run_dir)}


class TrapgaintProposer(Proposer):
    def __init__(self, *args, command: list[str], agent: str, model: str | None, timeout: int, auto: bool, **kwargs):
        super().__init__(*args, **kwargs)
        self.command = command
        self.agent = agent
        self.model = model
        self.timeout = timeout
        self.auto = auto

    def call(self, mission, context_dir, label, *, system="", timeout=None, max_attempts=None, harvest=None) -> Reply:
        started = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="trapgaint-harness2-") as temp:
            root = Path(temp)
            context = root / "context"
            if context_dir and Path(context_dir).is_dir():
                shutil.copytree(context_dir, context, symlinks=False)
            env = os.environ.copy()
            env["TRAPGAINT_HARNESS2_DISABLED"] = "1"
            env.pop("TRAPGAINT_HARNESS2_INSTRUCTIONS", None)
            args = [*self.command, "run", "--dir", str(root), "--format", "json", "--agent", self.agent]
            if self.model:
                args.extend(["--model", self.model])
            if self.auto:
                args.append("--auto")
            try:
                # The mission addresses evidence as `context/...`, so the session's
                # working directory is the root that holds it.
                completed = run_process(args, where_context(mission), env, timeout or self.timeout, cwd=root)
            except (OSError, subprocess.TimeoutExpired) as exc:
                raise ProposerError(str(exc)) from exc
            events = []
            for line in completed.stdout.splitlines():
                try:
                    events.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
            text = "\n".join(str(event.get("part", {}).get("text", "")) for event in events if event.get("type") == "text").strip()
            if completed.returncode != 0 or not text:
                raise ProposerError(f"Trapgaint proposer failed: {completed.stderr[-1000:]}")
            workspace = context / "harness" if harvest and (context / "harness").is_dir() else None
            if workspace is None and harvest and (root / harvest).is_dir():
                workspace = root / harvest
            if workspace is not None and self.audit_dir is not None:
                saved = self.audit_dir / "proposals" / safe_name(context_dir, label) / "harness"
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.rmtree(saved.parent, ignore_errors=True)
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.copytree(workspace, saved)
                workspace = saved
            reply = Reply(label=label, text=text, ok=True, attempts=1, channel=self.spec.kind, wall_s=round(time.monotonic() - started, 2), workspace=workspace)
            self._calls.append(reply)
            return reply


def copy_workspace(source: Path, target: Path) -> None:
    target.mkdir(parents=True)
    for root, dirs, files in os.walk(source, followlinks=False):
        current = Path(root)
        relative = current.relative_to(source)
        dirs[:] = [
            name for name in dirs
            if name not in SKIP_DIRS
            and not (current / name).is_symlink()
            and not (relative == Path(".trapgaint") and name == "harness2")
        ]
        destination = target / relative
        destination.mkdir(parents=True, exist_ok=True)
        for name in files:
            src = current / name
            if src.is_symlink():
                continue
            shutil.copy2(src, destination / name)


class TrapgaintSubstrate:
    name = "trapgaint"

    def surface(self):
        return SURFACE


def where_context(mission: str) -> str:
    """Name the working directory's `context/` layout once, at the top of the mission."""
    return (
        "Your working directory holds the evidence as `context/` "
        "(task, rollouts, deliverables, harness, pool, library), exactly as this mission names it. "
        "Edit `context/harness/` in place; those edits are the proposal.\n\n" + mission
    )


def safe_name(context_dir, label: str) -> str:
    import hashlib

    digest = hashlib.sha256(f"{context_dir}:{label}".encode()).hexdigest()[:20]
    return f"{digest}-{label.replace('/', '_')}"


def run_process(args: list[str], prompt: str, env: dict[str, str], timeout: int, cwd: Path | None = None):
    process = subprocess.Popen(
        args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env=env, start_new_session=True, cwd=cwd,
    )
    try:
        stdout, stderr = process.communicate(prompt, timeout=timeout)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            stdout, stderr = process.communicate(timeout=3)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            stdout, stderr = process.communicate()
        raise subprocess.TimeoutExpired(args, timeout, output=stdout, stderr=stderr)
    return subprocess.CompletedProcess(args, process.returncode, stdout, stderr)
