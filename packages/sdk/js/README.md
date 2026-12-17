# TrapGaint JavaScript SDK

## Run a task

Connect to a TrapGaint server with the V2 session API and a configured model. Supply a project directory that exists on the server. A thread uses the client's directory by default. An explicit `location` on `startThread` takes precedence.

```ts
import { createTrapgaintClient, resumeThread, startThread } from "@trapgaint-ai/sdk/v2"

const client = createTrapgaintClient({
  baseUrl: "http://127.0.0.1:4096",
  directory: process.cwd(),
})
const thread = await startThread(client, { agent: "build" })
const turn = await thread.run("Read the README and summarize how to run the tests.", {
  signal: AbortSignal.timeout(120_000),
})
console.log(turn.finalResponse, turn.usage)

const existing = resumeThread(client, turn.sessionID)
const followUp = await existing.runStreamed("Which tests cover session recovery?")
console.log(followUp.inputID)
for await (const event of followUp.events) {
  if (event.type === "session.next.text.delta") process.stdout.write(event.data.delta)
  if (event.type === "session.next.step.failed") throw new Error(event.data.error.message)
}
```

To choose a model explicitly, pass `model: { providerID, id }` to `startThread`. Both IDs must match an available model in the server's project configuration. The server owns provider access and tool permissions.

## Follow a turn

- `run` returns the final step's text in `finalResponse`. The `items` array keeps completed text and tool outcomes across steps. Usage and cost sum the values reported by the server. A failed step throws an error with the original event in `cause`.
- `runStreamed` returns the admitted input ID and an async iterator. It replays events after admission and follows local tool calls through subsequent steps. Failure events are visible to the iterator.
- Both methods accept a string or a prompt with `text` and optional `files` or `agents`. The default delivery, `steer`, adds the request at the next safe turn boundary. Use `{ delivery: "queue" }` to wait until the session would otherwise be idle.
- Save the session ID and input ID. To recover an interrupted observation, attach with `resumeThread(client, sessionID)` and repeat the **same** prompt and delivery using `{ id: inputID }`. The server can replay a completed turn without dispatching it again. A different prompt or delivery needs a new ID. Attaching alone does not restart provider work.
- A signal or a break from the iterator stops local observation. Use `await thread.interrupt()` to stop active work for the whole session. After five minutes without a session event, the iterator stops waiting and reports both IDs in the timeout error's `cause`. Set `idleTimeoutMs` to a longer interval or zero to disable this limit, for example while waiting for human approval.

## Start a local server

`createTrapgaint()` from the V2 entry point returns a client and a server. By default it launches `trapgaint` from the executable search path. Pass `executable` to select a specific binary. When finished, call `server.close()` and await `server.exited` to observe shutdown.
