"""Drive Harness² recursion against a Trapgaint workspace.

The loop this implements is Harness²'s, not a copy of it: one task-level
Propose-Probe-Compose step per task (``--k`` steps, ``parallel`` or
``sequential``), a blind selection over the composed finals, and then an
experience reflection whose adopted harness and lesson enter a per-domain
library the next task reads. The only Trapgaint-specific pieces are the
adapter (workspace, CLI command, editable surface) and where the adopted
harness is written: ``.trapgaint/harness2/active.md``, which every later
session loads as learned guidance.

    trapgaint-harness2 --workspace . --prompt "..." --k 1 --activate
    trapgaint-harness2 --workspace . --task-file tasks.json --domain legal
    trapgaint-harness2 --workspace . --prompt "..." --dry-run
"""

from __future__ import annotations

import argparse
import json
import os
import shlex
import sys
from pathlib import Path

from harness2 import config
from harness2.core import library as library_store
from harness2.core import schedule

from .adapter import TrapgaintAdapter, TrapgaintProposer, run_process

DEFAULT_AGENT = "build"


def _build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="trapgaint-harness2",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument("--workspace", type=Path, default=Path.cwd(), help="project workspace to adapt")
    p.add_argument("--prompt", help="one task prompt to improve against")
    p.add_argument("--task-file", type=Path, help='JSON task set: [{"id", "domain", "prompt"}]')
    p.add_argument("--domain", default="general", help="experience-library domain")
    p.add_argument("--k", type=int, default=1, help="task-level recursion budget")
    p.add_argument("--mode", choices=("parallel", "sequential"), default="parallel")
    p.add_argument("--model", help="model for task runs and improvement sessions")
    p.add_argument("--agent", default=DEFAULT_AGENT, help="Trapgaint agent used for runs")
    p.add_argument("--timeout", type=int, default=3600, help="seconds per agent run")
    p.add_argument(
        "--agent-command-json",
        help='JSON argv for the Trapgaint CLI, e.g. \'["bun","run","--cwd","packages/trapgaint","src/index.ts"]\'',
    )
    p.add_argument("--check-command", help="deterministic command run on each adopted answer (stdin)")
    p.add_argument("--resume-run", help="resume an existing run ID")
    p.add_argument("--dry-run", action="store_true", help="print the stream, then exit")
    p.add_argument("--activate", action="store_true", help="write the adopted harness to active.md")
    p.add_argument("--auto", action="store_true", help="auto-approve model tool permissions")
    return p


def default_command() -> list[str]:
    """The Trapgaint CLI for this checkout: an explicit override, else the dev entrypoint."""
    raw = os.environ.get("TRAPGAINT_AGENT_COMMAND")
    if raw:
        return shlex.split(raw)
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "packages" / "trapgaint" / "src" / "index.ts").is_file():
            return ["bun", "run", "--cwd", str(parent / "packages" / "trapgaint"), "src/index.ts"]
    return ["trapgaint"]


def load_tasks(args: argparse.Namespace) -> list[dict]:
    if args.task_file:
        data = json.loads(args.task_file.read_text(encoding="utf-8"))
        if not isinstance(data, list) or not data:
            raise ValueError(f"{args.task_file} must hold a non-empty list of task objects")
        tasks = []
        for i, item in enumerate(data, 1):
            if not isinstance(item, dict) or not str(item.get("prompt", "")).strip():
                raise ValueError(f"task {i} in {args.task_file} needs a non-empty 'prompt'")
            tasks.append(
                {
                    "id": str(item.get("id") or f"task{i}"),
                    "domain": str(item.get("domain") or args.domain),
                    "prompt": str(item["prompt"]),
                }
            )
        return tasks
    if args.prompt and args.prompt.strip():
        return [{"id": "prompt", "domain": args.domain, "prompt": args.prompt}]
    raise ValueError("pass --prompt or --task-file")


def _check_command(command: str | None, cwd: Path, answer: str) -> str:
    """Run the optional deterministic check on the adopted answer; a short verdict line."""
    if not command:
        return ""
    completed = run_process(["/bin/sh", "-c", command], answer, dict(os.environ), 1800, cwd=cwd)
    output = (completed.stdout or completed.stderr or "").strip()
    return f"check exit={completed.returncode} {output[-500:]}".rstrip()


def _activate(workspace: Path, harness: dict[str, str]) -> Path:
    """Publish an adopted harness where every later session loads it from."""
    active = workspace / ".trapgaint" / "harness2" / "active.md"
    active.parent.mkdir(parents=True, exist_ok=True)
    active.write_text(harness.get("systemprompt.md", ""), encoding="utf-8")
    return active


def _read_harness(harness_dir: Path) -> dict[str, str]:
    """Read the one always-on file of an adopted harness directory."""
    file = harness_dir / "systemprompt.md"
    return {"systemprompt.md": file.read_text(encoding="utf-8") if file.is_file() else ""}


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    try:
        return run(args)
    except (config.ConfigError, RuntimeError, ValueError, FileNotFoundError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


def run(args: argparse.Namespace) -> int:
    if args.k < 1:
        raise ValueError("--k must be positive")
    workspace = args.workspace.expanduser().resolve(strict=True)
    tasks = load_tasks(args)
    command = json.loads(args.agent_command_json) if args.agent_command_json else default_command()
    if not isinstance(command, list) or not all(isinstance(part, str) for part in command):
        raise ValueError("--agent-command-json must be a JSON array of strings")

    mode = "agg" if args.mode == "parallel" else "seq"
    if args.dry_run:
        print(f"# workspace: {workspace}")
        print(f"# command:   {shlex.join(command)}")
        print(f"# mode:      {args.mode} ({mode})  k={args.k}")
        for task in tasks:
            print(f"{task['domain']:<24} {task['id']}")
        return 0

    state = workspace / ".trapgaint" / "harness2" / "runs" / (args.resume_run or "latest")
    state.mkdir(parents=True, exist_ok=True)
    adapter = TrapgaintAdapter(
        workspace, state, tasks, command, args.agent, args.model, args.timeout, args.auto
    )
    surface = adapter.substrate.surface()

    libraries: dict[str, library_store.Library] = {}

    def library_for(domain: str) -> library_store.Library:
        # One library per domain, threaded forward: retrieval is by construction,
        # a domain's directory only ever holds same-domain entries.
        found = libraries.get(domain)
        if found is None:
            found = library_store.Library(root=state / "library" / mode, domain=domain, surface=surface)
            libraries[domain] = found
        return found

    proposer = TrapgaintProposer(
        adapter.spec.channels["proposer"],
        audit_dir=state / "audit",
        command=command,
        agent=args.agent,
        model=args.model,
        timeout=args.timeout,
        auto=args.auto,
    )

    print(f"harness²: {len(tasks)} task(s), k={args.k}, mode={args.mode}", flush=True)
    adopted = adapter.base_tree()
    namespace = schedule.ns(adapter.spec.name, adapter.substrate.name, mode, args.k)
    for i, task in enumerate(tasks, 1):
        result = schedule.run_task(
            task["id"],
            args.k,
            adapter=adapter,
            prop=proposer,
            # The selector is the same Trapgaint session type; leaving it to
            # `_selector_for` would build a base Proposer that needs an
            # OpenCode checkout this deployment does not have.
            selector_prop=proposer,
            runs_root=adapter.spec.runs_root,
            modes=(mode,),
            library=library_for(task["domain"]),
            pool_policy="finals",
        )
        selection = result.selections.get(mode) or {}
        label = selection.get("chosen_label") or ""
        chosen_dir = namespace.task_dir(adapter.spec.runs_root, task["id"]) / "harnesses" / label
        if label and chosen_dir.is_dir():
            adopted = _read_harness(chosen_dir)
        print(
            f"  [{i}/{len(tasks)}] {task['id']}: {result.status} adopted={label or 'base'}",
            flush=True,
        )
        if selection.get("why"):
            print(f"      why: {str(selection['why']).strip().splitlines()[0][:200]}", flush=True)
        verdict = _check_command(args.check_command, workspace, adopted.get("systemprompt.md", ""))
        if verdict:
            print(f"      {verdict}", flush=True)

    if args.activate:
        print(f"activated: {_activate(workspace, adopted)}")
    else:
        print("not activated (pass --activate to make the adopted harness active)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
