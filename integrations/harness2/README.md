# Harness² for Trapgaint

Recursive agent harnessing, run against this repository's own agent: the agent improves the
harness it runs under (its learned guidance) from real task executions, without changing any
model weights.

## The loop

This is Harness²'s loop, driven by the upstream package pinned in `pyproject.toml`:

1. **Propose-Probe-Compose, per task.** Base rollouts of the task run under the current
   harness. `INV` and `DOM` editor sessions each propose a harness edit; every edit is rolled
   out once on the same task; a composer session merges only what the rollouts support (or
   keeps the base).
2. **Recursion budget `--k`.** `parallel` probes `k` general and `k` domain-specific candidates
   then composes `k` finals; `sequential` refines the harness through `k` successive rounds.
3. **Blind selection.** The composed finals are judged as deliverables, with the harnesses
   hidden, and one is adopted.
4. **Experience reflection.** The adopted harness and one evidence-backed lesson enter a
   per-domain library that the next task in that domain reads before proposing.

## Where the result lives

The editable surface is a single always-on file. An adopted harness is written to
`.trapgaint/harness2/active.md`, which every later session in this project loads as
`<harness2_learned_guidance>` (see `packages/core/src/harness2.ts`). It is capped at 24,000
characters. Run state (rollouts, summaries, library, audit trail) stays under
`.trapgaint/harness2/runs/`.

## Usage

From the repository root:

```bash
uv sync --project integrations/harness2
bun run dev harness2 --prompt "fix the failing test in packages/core" --k 1 --activate
```

Or directly:

```bash
integrations/harness2/.venv/bin/trapgaint-harness2 --workspace . --prompt "..." --k 1 --activate
trapgaint-harness2 --workspace . --task-file tasks.json --domain legal --mode sequential --k 2
trapgaint-harness2 --workspace . --prompt "..." --dry-run
```

`--task-file` takes `[{"id", "domain", "prompt"}]`. `--check-command` runs a deterministic
command with the adopted answer on stdin, printing its exit code and output. `--auto`
auto-approves the model's tool permissions: the model processes can then touch the host, so
use it only in a sandbox you accept.

The agent CLI defaults to this checkout's dev entrypoint (`bun run --cwd packages/trapgaint
src/index.ts`); override it with `--agent-command-json` or `TRAPGAINT_AGENT_COMMAND`.
