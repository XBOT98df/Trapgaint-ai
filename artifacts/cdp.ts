// Minimal CDP client for inspecting the running TrapGaint desktop renderer.
// Usage: bun artifacts/cdp.ts '<javascript expression>'
const TARGET = "0DF043FA3BD9243324D95477F1872BF8"
const url = `ws://127.0.0.1:9222/devtools/page/${TARGET}`

const expression = process.argv[2]
if (!expression) {
  console.error("usage: bun artifacts/cdp.ts '<expression>'")
  process.exit(1)
}

const ws = new WebSocket(url)
let id = 0
const pending = new Map<number, (value: any) => void>()

function send(method: string, params: Record<string, unknown> = {}) {
  const message = { id: ++id, method, params }
  return new Promise<any>((resolve) => {
    pending.set(message.id, resolve)
    ws.send(JSON.stringify(message))
  })
}

ws.addEventListener("message", (event) => {
  const data = JSON.parse(String(event.data))
  if (data.id && pending.has(data.id)) {
    pending.get(data.id)!(data)
    pending.delete(data.id)
  }
})

ws.addEventListener("error", (event) => {
  console.error("ws error", event)
  process.exit(1)
})

ws.addEventListener("open", async () => {
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    allowUnsafeEvalBlockedByCSP: true,
  })
  const value = result.result?.result
  if (result.result?.exceptionDetails) {
    console.error("EXCEPTION:", JSON.stringify(result.result.exceptionDetails, null, 2).slice(0, 4000))
  } else if (typeof value?.value === "string") {
    console.log(value.value)
  } else {
    console.log(JSON.stringify(value?.value ?? value, null, 1))
  }
  ws.close()
  process.exit(0)
})
