import { Effect, Schema } from "effect"
import { Git } from "@/git"
import { Worktree } from "@/worktree"
import DESCRIPTION_ENTER from "./enter-worktree.txt"
import DESCRIPTION_EXIT from "./exit-worktree.txt"
import * as Tool from "./tool"

export const EnterParameters = Schema.Struct({
  name: Schema.optional(Schema.String).annotate({
    description:
      "A short name for the worktree and its branch, in words — for example \"retry auth refactor\". One is generated if you omit it.",
  }),
  start_command: Schema.optional(Schema.String).annotate({
    description: "Extra shell command to run in the new worktree after the project's own start command, if any.",
  }),
})

type EnterMetadata = {
  name: string
  directory: string
  branch?: string
}

export const ExitParameters = Schema.Struct({
  directory: Schema.String.annotate({
    description: "Absolute path of the worktree, as reported by enter_worktree.",
  }),
  action: Schema.Literals(["keep", "remove"]).annotate({
    description: '"keep" leaves the worktree and its branch on disk; "remove" deletes the directory.',
  }),
  force: Schema.optional(Schema.Boolean).annotate({
    description:
      "Remove the worktree even though it holds uncommitted changes or unmerged commits. Only after the user has agreed to lose that work.",
  }),
})

type ExitMetadata = {
  directory: string
  action: string
  removed: boolean
  dirty?: number
  unmerged?: number
}

export const EnterWorktreeTool = Tool.define<typeof EnterParameters, EnterMetadata, Worktree.Service>(
  "enter_worktree",
  Effect.gen(function* () {
    const worktree = yield* Worktree.Service

    return {
      description: DESCRIPTION_ENTER,
      parameters: EnterParameters,
      execute: (params: Schema.Schema.Type<typeof EnterParameters>, ctx: Tool.Context<EnterMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "enter_worktree",
            patterns: [params.name ?? "*"],
            always: ["*"],
            metadata: { name: params.name },
          })

          const info = yield* worktree
            .create({ name: params.name, startCommand: params.start_command })
            .pipe(Effect.mapError((cause) => new Error(cause.message)))

          const others = yield* worktree.list().pipe(Effect.catch(() => Effect.succeed([])))
          const rest = others.filter((item) => item.directory !== info.directory)

          return {
            title: info.name,
            metadata: { name: info.name, directory: info.directory, branch: info.branch },
            output: [
              `Created worktree "${info.name}"${info.branch ? ` on branch ${info.branch}` : ""}.`,
              `Directory: ${info.directory}`,
              "",
              "Your working directory has not changed. Run commands there with an explicit cd, and use paths under that directory for reads and edits.",
              rest.length
                ? `\nOther worktrees:\n${rest.map((item) => `- ${item.directory}${item.branch ? ` (${item.branch})` : ""}`).join("\n")}`
                : undefined,
            ]
              .filter(Boolean)
              .join("\n"),
          }
        }).pipe(Effect.orDie),
    }
  }),
)

export const ExitWorktreeTool = Tool.define<typeof ExitParameters, ExitMetadata, Worktree.Service | Git.Service>(
  "exit_worktree",
  Effect.gen(function* () {
    const worktree = yield* Worktree.Service
    const git = yield* Git.Service

    return {
      description: DESCRIPTION_EXIT,
      parameters: ExitParameters,
      execute: (params: Schema.Schema.Type<typeof ExitParameters>, ctx: Tool.Context<ExitMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "exit_worktree",
            patterns: [`${params.action}:${params.directory}`, params.directory],
            always: [`${params.action}:*`],
            metadata: { directory: params.directory, action: params.action, force: params.force },
          })

          const list = yield* worktree.list().pipe(Effect.mapError((cause) => new Error(cause.message)))
          const found = list.find((item) => item.directory === params.directory)
          if (!found) {
            throw new Error(
              `${params.directory} is not a worktree of this project. Known worktrees: ${list.map((item) => item.directory).join(", ") || "none"}`,
            )
          }

          if (params.action === "keep") {
            return {
              title: found.name,
              metadata: { directory: found.directory, action: params.action, removed: false },
              output: [
                `Left worktree "${found.name}" in place${found.branch ? ` on branch ${found.branch}` : ""}.`,
                `Directory: ${found.directory}`,
                "Nothing was deleted; its branch still holds whatever was committed there.",
              ].join("\n"),
            }
          }

          // `Worktree.remove` runs `git worktree remove --force`, so anything not
          // committed and merged is gone without asking. The check that would have
          // stopped that has to happen here.
          const dirty = yield* git.status(found.directory).pipe(Effect.catch(() => Effect.succeed([])))
          const base = yield* git.defaultBranch(found.directory).pipe(Effect.catch(() => Effect.succeed(undefined)))
          const unmerged = base
            ? yield* git
                .run(["log", "--oneline", `${base.ref}..HEAD`], { cwd: found.directory })
                .pipe(
                  Effect.map((result) =>
                    result.exitCode === 0
                      ? result
                          .text()
                          .split("\n")
                          .map((line) => line.trim())
                          .filter(Boolean)
                      : [],
                  ),
                  Effect.catch(() => Effect.succeed([] as string[])),
                )
            : []

          if (!params.force && (dirty.length || unmerged.length)) {
            const detail = [
              dirty.length
                ? `${dirty.length} uncommitted file${dirty.length === 1 ? "" : "s"}: ${dirty
                    .slice(0, 10)
                    .map((item) => item.file)
                    .join(", ")}`
                : undefined,
              unmerged.length
                ? `${unmerged.length} commit${unmerged.length === 1 ? "" : "s"} not on ${base?.name ?? "the default branch"}: ${unmerged.slice(0, 10).join("; ")}`
                : undefined,
            ].filter(Boolean)
            return {
              title: found.name,
              metadata: {
                directory: found.directory,
                action: params.action,
                removed: false,
                dirty: dirty.length,
                unmerged: unmerged.length,
              },
              output: [
                `Did not remove "${found.name}" — it still holds work that only exists there.`,
                ...detail.map((line) => `- ${line}`),
                "",
                "Tell the user what would be lost and get their agreement, then call again with force: true. Or keep the worktree instead.",
              ].join("\n"),
            }
          }

          const removed = yield* worktree
            .remove({ directory: found.directory })
            .pipe(Effect.mapError((cause) => new Error(cause.message)))

          return {
            title: found.name,
            metadata: {
              directory: found.directory,
              action: params.action,
              removed,
              dirty: dirty.length,
              unmerged: unmerged.length,
            },
            output: removed
              ? [
                  `Removed worktree "${found.name}" and its directory.`,
                  params.force && (dirty.length || unmerged.length)
                    ? `Forced past ${dirty.length} uncommitted file(s) and ${unmerged.length} unmerged commit(s).`
                    : undefined,
                ]
                  .filter(Boolean)
                  .join("\n")
              : `Git did not remove ${found.directory}. Check whether something still has files open in it.`,
          }
        }).pipe(Effect.orDie),
    }
  }),
)
