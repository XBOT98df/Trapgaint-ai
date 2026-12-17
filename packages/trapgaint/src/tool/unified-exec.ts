import { spawn, type ChildProcess } from "child_process"
import path from "path"
import { Effect, Schema } from "effect"
import { Shell } from "@trapgaint-ai/core/shell"
import { redact } from "@trapgaint-ai/core/util/secret"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Plugin } from "@/plugin"
import { assertExternalDirectoryEffect } from "./external-directory"
import { ShellID } from "./shell/id"
import DESCRIPTION from "./unified-exec.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  command: Schema.optional(Schema.String).annotate({
    description: "Command to start in a new session. Omit it when you are talking to a session you already opened.",
  }),
  sessionID: Schema.optional(Schema.String).annotate({
    description: "The session to act on, as returned by an earlier call. Omit it to start a new session.",
  }),
  input: Schema.optional(Schema.String).annotate({
    description:
      "Text to write to the session's stdin. A newline is appended if you omit one. Requires sessionID. Omit it to just read whatever the process has printed since your last call.",
  }),
  yieldMs: Schema.optional(Schema.Number).annotate({
    description:
      "How long to wait for output before returning, in milliseconds. Defaults to 10000 for a new command and 250 when writing input or reading. Capped at 60000.",
  }),
  workdir: Schema.optional(Schema.String).annotate({
    description: "Working directory for a new session. Defaults to the project directory. Ignored with sessionID.",
  }),
  close: Schema.optional(Schema.Boolean).annotate({
    description: "Terminate the session after this call. Use it as soon as you are done with a session.",
  }),
})

type Metadata = {
  sessionID?: string
  command?: string
  input?: string
  output: string
  running: boolean
  exit?: number | null
  signal?: string | null
  closed?: boolean
  dropped?: boolean
  waited?: number
  sessions: number
}

const DEFAULT_START_MS = 10_000
const DEFAULT_TALK_MS = 250
const MAX_YIELD_MS = 60_000
const MAX_SESSIONS = 8
const MAX_BUFFER = 256 * 1024
const PREVIEW = 200

type Session = {
  id: string
  /** The chat session that opened this one. Only that session may name it. */
  owner: string
  command: string
  cwd: string
  child: ChildProcess
  buffer: string
  dropped: boolean
  startedAt: number
  /** Set once the process is gone; `undefined` means still running. */
  exit?: number | null
  signal?: string | null
  /** Set once stdout and stderr have both closed, i.e. no more output can arrive. */
  done: boolean
}

/*
 * Node's own `spawn` instead of the Effect spawner: a session has to outlive the
 * tool call that created it, and it has to accept stdin repeatedly. A scoped
 * handle whose stdin is a Sink can do neither.
 *
 * One process serves many chat sessions and many project directories, so every
 * lookup here is scoped by `owner` — the same shape `deferred.ts` uses for its own
 * cross-call state. Without it a session ID is a bearer token anyone can guess:
 * `s1` from another chat session could be listed, read, written to, or killed, and
 * the bare listing path asks for no permission at all. The `MAX_SESSIONS` cap is
 * per owner for the same reason — the wording ("already holding") is about what one
 * conversation has open, and a shared cap let one session starve the rest.
 */
const sessions = new Map<string, Session>()
let counter = 0
let cleanup = false

/** Kill the process groups we own if the CLI itself goes away, so nothing is orphaned. */
function installCleanup() {
  if (cleanup) return
  cleanup = true
  const handler = () => {
    for (const session of sessions.values()) {
      const pid = session.child.pid
      if (!pid || session.done) continue
      try {
        if (process.platform === "win32") session.child.kill("SIGKILL")
        else process.kill(-pid, "SIGKILL")
      } catch {}
    }
  }
  process.once("exit", handler)
}

function append(session: Session, text: string) {
  session.buffer += text
  if (session.buffer.length <= MAX_BUFFER) return
  session.buffer = session.buffer.slice(session.buffer.length - MAX_BUFFER)
  session.dropped = true
}

/** Output is handed over once: each call sees only what arrived since the previous one. */
function drain(session: Session) {
  const text = session.buffer
  const dropped = session.dropped
  session.buffer = ""
  session.dropped = false
  return { text, dropped }
}

function describe(session: Session) {
  const age = Math.round((Date.now() - session.startedAt) / 1000)
  const state = session.done ? `exited (${session.exit ?? session.signal ?? "unknown"})` : "running"
  const pending = session.buffer.length ? `, ${session.buffer.length} bytes unread` : ""
  return `${session.id}\t${state}, ${age}s old${pending}\t${session.command}`
}

function owned(owner: string) {
  return Array.from(sessions.values()).filter((session) => session.owner === owner)
}

/** `undefined` for another session's ID, exactly as for one that never existed. */
function lookup(owner: string, id: string) {
  const session = sessions.get(id)
  return session && session.owner === owner ? session : undefined
}

function listing(owner: string) {
  const mine = owned(owner)
  if (mine.length === 0) return "No open sessions."
  return ["sessionID\tstate\tcommand", ...mine.map(describe)].join("\n")
}

/** Drop sessions that are finished and fully read so they stop counting against the cap. */
function sweep() {
  for (const [id, session] of sessions) {
    if (session.done && !session.buffer.length) sessions.delete(id)
  }
}

function terminate(session: Session) {
  sessions.delete(session.id)
  return Effect.promise(() => Shell.killTree(session.child, { exited: () => session.done }))
}

function start(input: { owner: string; shell: string; command: string; cwd: string; env: NodeJS.ProcessEnv }) {
  installCleanup()
  const ps = process.platform === "win32" && Shell.ps(input.shell)
  const child = ps
    ? spawn(input.shell, ["-NoLogo", "-NoProfile", "-Command", input.command], {
        cwd: input.cwd,
        env: input.env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      })
    : spawn(input.command, [], {
        shell: input.shell,
        cwd: input.cwd,
        env: input.env,
        stdio: ["pipe", "pipe", "pipe"],
        // A process group of our own, so closing a session takes its children with it.
        detached: process.platform !== "win32",
      })

  counter += 1
  const session: Session = {
    id: `s${counter}`,
    owner: input.owner,
    command: input.command,
    cwd: input.cwd,
    child,
    buffer: "",
    dropped: false,
    startedAt: Date.now(),
    done: false,
  }

  // stdout and stderr are interleaved on purpose: that is the order the user of a
  // terminal would have seen them in, and prompts routinely go to stderr.
  let open = 2
  const closed = () => {
    open -= 1
    if (open === 0) session.done = true
  }
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) {
      closed()
      continue
    }
    stream.setEncoding("utf8")
    stream.on("data", (chunk: string) => append(session, chunk))
    stream.on("close", closed)
    stream.on("error", closed)
  }

  child.on("exit", (code, signal) => {
    session.exit = code
    session.signal = signal
  })
  child.on("error", (cause) => {
    append(session, `\n${cause instanceof Error ? cause.message : String(cause)}\n`)
    session.exit = session.exit ?? null
    session.done = true
  })
  // An EPIPE from writing to a process that just exited is a normal race here.
  child.stdin?.on("error", () => {})

  sessions.set(session.id, session)
  return session
}

/** Resolves on process exit, on the yield window elapsing, or on the turn being cancelled. */
function settle(session: Session, ms: number, abort: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (session.done || ms <= 0 || abort.aborted) return resolve()
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      session.child.off("close", onClose)
      abort.removeEventListener("abort", finish)
      resolve()
    }
    // `close` rather than `exit`: it fires after the pipes drain, so the final
    // output of a command that exits inside the window is not left behind.
    const onClose = () => finish()
    const timer = setTimeout(finish, ms)
    session.child.once("close", onClose)
    abort.addEventListener("abort", finish, { once: true })
  })
}

function preview(text: string) {
  const line = text.trim().split("\n").at(-1) ?? ""
  return line.length > PREVIEW ? line.slice(0, PREVIEW - 1) + "…" : line
}

function render(input: { session: Session; text: string; dropped: boolean; waited: number; closed: boolean }) {
  const { session } = input
  const parts: string[] = []
  if (input.dropped) parts.push("...earlier output dropped, the session printed more than the buffer holds...")
  parts.push(input.text.length ? input.text : "(no new output)")

  const meta: string[] = []
  if (input.closed) meta.push(`Session ${session.id} closed.`)
  else if (session.done)
    meta.push(
      `Session ${session.id} exited with code ${session.exit ?? "unknown"}${session.signal ? ` (signal ${session.signal})` : ""} and is gone.`,
    )
  else
    meta.push(
      `Session ${session.id} is still running after ${Math.round(input.waited)} ms. Call again with sessionID "${session.id}" to read more, write input, or close it.`,
    )
  return parts.join("\n") + "\n\n<unified_exec>\n" + meta.join("\n") + "\n</unified_exec>"
}

function budget(requested: number | undefined, fallback: number) {
  if (requested === undefined) return fallback
  if (!Number.isFinite(requested) || requested < 0) {
    throw new Error(`Invalid yieldMs value: ${requested}. It must be a positive number of milliseconds.`)
  }
  return Math.min(Math.trunc(requested), MAX_YIELD_MS)
}

export const UnifiedExecTool = Tool.define<
  typeof Parameters,
  Metadata,
  Config.Service | Plugin.Service | RuntimeFlags.Service
>(
  "unified_exec",
  Effect.gen(function* () {
    const config = yield* Config.Service
    const plugin = yield* Plugin.Service
    const flags = yield* RuntimeFlags.Service

    /*
     * Everything runs under the `bash` permission on purpose: a persistent shell
     * can do whatever a one-shot shell can, so a ruleset that denies a command
     * must deny it here too. The whole command string is matched as one pattern
     * rather than reparsed into subcommands, so a compound command is judged
     * whole — stricter than the bash tool, never looser.
     */
    const approve = Effect.fn("UnifiedExecTool.approve")(function* (
      ctx: Tool.Context<Metadata>,
      command: string,
      extra?: { sessionID?: string; input?: string },
    ) {
      yield* ctx.ask({
        permission: ShellID.ToolID,
        patterns: [command],
        always: [command],
        // `patterns` and `always` drive rule matching, so only the display copy
        // of the command is redacted.
        metadata: { command: redact(command), ...extra },
      })
    })

    const report = Effect.fn("UnifiedExecTool.report")(function* (input: {
      session: Session
      waited: number
      closed: boolean
      input?: string
    }) {
      const { session } = input
      const { text, dropped } = drain(session)
      if (input.closed) yield* terminate(session)
      // A finished session is handed over once, with its last output, then dropped.
      else if (session.done) sessions.delete(session.id)

      const output = render({ session, text, dropped, waited: input.waited, closed: input.closed })
      return {
        title: redact(session.command),
        metadata: {
          sessionID: session.id,
          command: redact(session.command),
          input: input.input === undefined ? undefined : redact(input.input),
          output: preview(text),
          running: !session.done && !input.closed,
          exit: session.exit,
          signal: session.signal,
          closed: input.closed,
          dropped,
          waited: input.waited,
          sessions: owned(session.owner).length,
        },
        output,
      }
    })
    const talk = Effect.fn("UnifiedExecTool.talk")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context<Metadata>,
      id: string,
    ) {
      const session = lookup(ctx.sessionID, id)
      if (!session) {
        throw new Error(
          `No session "${id}". It either exited and was already reported, or it was closed.\n\n${listing(ctx.sessionID)}`,
        )
      }
      yield* approve(ctx, session.command, { sessionID: session.id, input: params.input })

      if (params.input !== undefined) {
        if (session.done) {
          throw new Error(
            `Session ${session.id} has already exited, so there is nothing to write to. Start a new session with \`command\`.`,
          )
        }
        const stdin = session.child.stdin
        if (!stdin || stdin.destroyed) {
          throw new Error(`Session ${session.id} no longer has an open stdin, so it cannot be written to.`)
        }
        const text = params.input.endsWith("\n") ? params.input : params.input + "\n"
        yield* Effect.sync(() => stdin.write(text))
      }

      yield* ctx.metadata({ title: redact(session.command) })
      const started = Date.now()
      yield* Effect.promise(() => settle(session, budget(params.yieldMs, DEFAULT_TALK_MS), ctx.abort))
      return yield* report({
        session,
        waited: Date.now() - started,
        closed: params.close === true,
        input: params.input,
      })
    })

    const launch = Effect.fn("UnifiedExecTool.launch")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context<Metadata>,
      command: string,
    ) {
      const instance = yield* InstanceState.context
      const cwd = params.workdir
        ? path.isAbsolute(params.workdir)
          ? params.workdir
          : path.join(instance.directory, params.workdir)
        : instance.directory
      yield* assertExternalDirectoryEffect(ctx, params.workdir ? cwd : undefined, { kind: "directory" })
      yield* approve(ctx, command)

      sweep()
      if (owned(ctx.sessionID).length >= MAX_SESSIONS) {
        throw new Error(
          `Already holding the maximum of ${MAX_SESSIONS} sessions. Close one before starting another.\n\n${listing(ctx.sessionID)}`,
        )
      }

      const cfg = yield* config.get()
      const shell = Shell.acceptable(cfg.shell)
      const extra = yield* plugin.trigger(
        "shell.env",
        { cwd, sessionID: ctx.sessionID, callID: ctx.callID },
        { env: {} },
      )
      const session = start({ owner: ctx.sessionID, shell, command, cwd, env: Shell.childEnv(extra.env, flags.client) })

      yield* ctx.metadata({ title: redact(command) })
      const started = Date.now()
      yield* Effect.promise(() => settle(session, budget(params.yieldMs, DEFAULT_START_MS), ctx.abort))
      return yield* report({ session, waited: Date.now() - started, closed: params.close === true })
    })
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          const command = params.command?.trim()
          if (command && params.sessionID) {
            throw new Error(
              "Pass either `command` to start a session or `sessionID` to talk to one you already have, not both.",
            )
          }
          if (params.input !== undefined && !params.sessionID) {
            throw new Error("`input` writes to a running session, so it needs a `sessionID`.")
          }

          if (params.sessionID) return yield* talk(params, ctx, params.sessionID)
          if (command) return yield* launch(params, ctx, command)

          if (params.close) throw new Error("`close` needs the `sessionID` of the session to close.")
          sweep()
          const mine = owned(ctx.sessionID).length
          return {
            title: mine === 1 ? "1 session" : `${mine} sessions`,
            metadata: { output: "", running: false, sessions: mine },
            output: listing(ctx.sessionID),
          }
        }),
    }
  }),
)
