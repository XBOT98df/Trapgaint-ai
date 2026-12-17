import type { TrapgaintClient } from "./gen/sdk.gen.js"
import type {
  LocationRef,
  PromptInput,
  SessionDurableEvent,
  SessionInputAdmitted,
  SessionNextStepEnded,
  SessionNextTextEnded,
  SessionNextToolFailed,
  SessionNextToolSuccess,
  V2SessionCreateData,
} from "./gen/types.gen.js"

export type ThreadOptions = V2SessionCreateData["body"] & { signal?: AbortSignal }
// The session creation route takes its location from the JSON body. Query
// parameters and directory headers only scope other routes.
export const threadLocations = new WeakMap<TrapgaintClient, LocationRef>()
export type TurnOptions = {
  /** Reuse only for an exact retry of this input in this session. */
  id?: string
  delivery?: "steer" | "queue"
  /** Maximum silence between session events. Defaults to five minutes. Set to zero to wait indefinitely. */
  idleTimeoutMs?: number
  /** Stop waiting locally. Use thread.interrupt() to stop the session's active work. */
  signal?: AbortSignal
}
export type Turn = {
  sessionID: string
  inputID: string
  finalResponse: string
  items: Array<SessionNextTextEnded | SessionNextToolSuccess | SessionNextToolFailed>
  usage: SessionNextStepEnded["data"]["tokens"]
  cost: number
  finish: string
}

/** Create a durable session, or adopt an existing session when an id is supplied. */
export async function startThread(client: TrapgaintClient, options: ThreadOptions = {}) {
  options.signal?.throwIfAborted()
  const session = await client.v2.session.create(
    { ...options, location: options.location ?? threadLocations.get(client) },
    { signal: options.signal, throwOnError: true, responseStyle: "fields" },
  )
  return resumeThread(client, session.data.data.id)
}

/** Attach to a session without submitting a prompt or starting model execution. */
export function resumeThread(client: TrapgaintClient, sessionID: string) {
  if (!sessionID) throw new Error("A session ID is required")
  return new Thread(client, sessionID)
}

export class Thread {
  constructor(
    private readonly client: TrapgaintClient,
    readonly id: string,
  ) {}

  async interrupt() {
    await this.client.v2.session.interrupt({ sessionID: this.id }, { throwOnError: true })
  }

  async runStreamed(input: string | PromptInput, options: TurnOptions = {}) {
    options.signal?.throwIfAborted()
    const timeout = options.idleTimeoutMs ?? 300_000
    if (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > 2_147_483_647)
      throw new RangeError("idleTimeoutMs must be an integer between 0 and 2147483647")
    const admitted = await this.client.v2.session.prompt(
      {
        sessionID: this.id,
        id: options.id,
        delivery: options.delivery,
        prompt: typeof input === "string" ? { text: input } : input,
      },
      { signal: options.signal, throwOnError: true, responseStyle: "fields" },
    )
    return { inputID: admitted.data.data.id, events: this.follow(admitted.data.data, timeout, options.signal) }
  }

  async run(input: string | PromptInput, options: TurnOptions = {}): Promise<Turn> {
    const stream = await this.runStreamed(input, options)
    const items: Turn["items"] = []
    const usage = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
    let cost = 0
    let finish = ""
    let finalResponse = ""
    for await (const event of stream.events) {
      switch (event.type) {
        case "session.next.step.started":
          finalResponse = ""
          break
        case "session.next.text.ended":
          finalResponse += event.data.text
          items.push(event)
          break
        case "session.next.tool.success":
        case "session.next.tool.failed":
          items.push(event)
          break
        case "session.next.step.ended": {
          const tokens = event.data.tokens
          usage.input += tokens.input
          usage.output += tokens.output
          usage.reasoning += tokens.reasoning
          usage.cache.read += tokens.cache.read
          usage.cache.write += tokens.cache.write
          cost += event.data.cost
          finish = event.data.finish
          break
        }
        case "session.next.step.failed":
          throw new Error(event.data.error.message, { cause: event })
      }
    }
    return { sessionID: this.id, inputID: stream.inputID, items, usage, cost, finish, finalResponse }
  }

  private async *follow(
    input: SessionInputAdmitted,
    timeout: number,
    caller?: AbortSignal,
  ): AsyncGenerator<SessionDurableEvent> {
    caller?.throwIfAborted()
    const idle = new AbortController()
    const signal = caller ? AbortSignal.any([caller, idle.signal]) : idle.signal
    const cause = { sessionID: this.id, inputID: input.id }
    const expire = () => idle.abort(new Error("Timed out waiting for session events", { cause }))
    const deadline = () => (timeout ? setTimeout(expire, timeout) : undefined)
    let timer = deadline()
    try {
      // Admission and subscription are separate requests. The server replays from
      // the admission cursor even when the model completed before we subscribed.
      const source = await this.client.v2.session.events(
        { sessionID: this.id, after: input.admittedSeq },
        {
          signal,
          throwOnError: true,
          sseMaxRetryAttempts: 4,
        },
      )
      // Historical inputs can be synthesized at the sequence of the original prompt.
      let active = input.promotedSeq === input.admittedSeq
      let local = false
      for await (const event of source.stream) {
        if (event.data.sessionID !== this.id) continue
        if (event.type === "session.next.prompted" && event.data.messageID === input.id) active = true
        clearTimeout(timer)
        if (!active || event.type === "session.next.prompt.admitted") {
          timer = deadline()
          continue
        }
        if (event.type === "session.next.step.started") local = false
        // The runner continues for a local call, regardless of the provider's finish reason.
        if (event.type === "session.next.tool.called" && !event.data.provider.executed) local = true
        // Pause the deadline while the caller processes a delivered event.
        yield event
        if (event.type === "session.next.step.failed" || (event.type === "session.next.step.ended" && !local)) return
        timer = deadline()
      }
      signal.throwIfAborted()
      throw new Error("Session stream closed before the turn finished", { cause })
    } finally {
      clearTimeout(timer)
    }
  }
}
