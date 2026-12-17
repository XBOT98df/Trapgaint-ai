import path from "path"
import { Effect } from "effect"
import { CliError, effectCmd, fail } from "../effect-cmd"
export const Harness2Command = effectCmd({
  command: "harness2",
  describe: "improve a project agent with Harness²",
  instance: false,
  builder: (yargs) =>
    yargs
      .option("workspace", { type: "string", describe: "project workspace to adapt" })
      .option("prompt", { type: "string", describe: "task prompt to improve against" })
      .option("task-file", { type: "string", describe: "JSON file containing a task set" })
      .option("domain", { type: "string", describe: "persistent experience library domain" })
      .option("k", { type: "number", describe: "Harness² recursion budget (default: 1)" })
      .option("mode", { type: "string", choices: ["parallel", "sequential"], describe: "candidate refinement mode" })
      .option("model", { type: "string", describe: "model used by Harness² to propose and select changes" })
      .option("agent", { type: "string", describe: "Trapgaint agent used for task runs (default: build)" })
      .option("timeout", { type: "number", describe: "maximum seconds per agent run" })
      .option("agent-command-json", { type: "string", describe: "JSON argv for a custom Trapgaint CLI" })
      .option("check-command", { type: "string", describe: "optional deterministic command used to check baseline and candidate" })
      .option("resume-run", { type: "string", describe: "resume an existing Harness² run ID" })
      .option("dry-run", { type: "boolean", describe: "show selected tasks without invoking models" })
      .option("activate", { type: "boolean", describe: "make the selected harness active for future sessions" })
      .option("auto", { type: "boolean", describe: "auto-approve model tool permissions; model processes can access the host" }),
  handler: Effect.fn("Cli.harness2")(function* (args) {
    const root = process.env.TRAPGAINT_HARNESS2_ROOT ?? path.resolve(import.meta.dir, "../../../../../integrations/harness2")
    // Resolve workspace now, against the user's shell cwd: the spawned Python
    // process runs with the integration directory as its own cwd, and `bun run
    // --cwd` has already moved this process off the shell's directory, so PWD
    // (which the shell exports and bun preserves) is the base, not process.cwd().
    const shell = process.env.PWD ?? process.cwd()
    const workspace = args.workspace ? path.resolve(shell, args.workspace) : shell
    const command = ["run", "--project", root, "trapgaint-harness2"]
    const options = [
      ["--workspace", workspace],
      ["--prompt", args.prompt],
      ["--task-file", args.taskFile],
      ["--domain", args.domain],
      ["--k", args.k === undefined ? undefined : String(args.k)],
      ["--mode", args.mode],
      ["--model", args.model],
      ["--agent", args.agent],
      ["--timeout", args.timeout === undefined ? undefined : String(args.timeout)],
      ["--agent-command-json", args.agentCommandJson],
      ["--check-command", args.checkCommand],
      ["--resume-run", args.resumeRun],
    ] as const

    for (const [flag, value] of options) {
      if (value !== undefined) command.push(flag, String(value))
    }
    if (args.dryRun) command.push("--dry-run")
    if (args.activate) command.push("--activate")
    if (args.auto) command.push("--auto")

    const spawned = yield* Effect.tryPromise({
      try: () => Bun.spawn([process.env.TRAPGAINT_UV ?? "uv", ...command], {
        cwd: root,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }).exited,
      catch: () => new CliError({ message: "Could not start Harness². Install uv, then run `uv sync --project integrations/harness2`." }),
    })

    if (spawned !== 0) yield* fail(`Harness² exited with code ${spawned}`)
  }),
})
