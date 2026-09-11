// CDP watcher for the running TrapGaint desktop renderer.
// Usage: bun artifacts/cdp-watch.ts <seconds> [reload]
const TARGET = "0DF043FA3BD9243324D95477F1872BF8"
const url = `ws://127.0.0.1:9222/devtools/page/${TARGET}`

const seconds = Number(process.argv[2] ?? 10)
const reload = process.argv[3] === "reload"

const ws = new WebSocket(url)
let id = 0

function send(method: string, params: Record<string, unknown> = {}) {
  ws.send(JSON.stringify({ id: ++id, method, params }))
}

function stamp() {
  return new Date().toISOString().slice(11, 23)
}

function preview(arg: any): string {
  if (!arg) return String(arg)
  if (arg.value !== undefined) return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value)
  if (arg.description) return arg.description
  if (arg.preview) return JSON.stringify(arg.preview).slice(0, 400)
  return arg.type ?? "?"
}

ws.addEventListener("message", (event) => {
  const data = JSON.parse(String(event.data))
  const { method, params } = data
  if (method === "Runtime.consoleAPICalled") {
    const args = (params.args ?? []).map(preview).join(" ")
    console.log(`${stamp()} [console.${params.type}] ${args.slice(0, 900)}`)
  } else if (method === "Runtime.exceptionThrown") {
    const d = params.exceptionDetails
    console.log(`${stamp()} [EXCEPTION] ${d.text} ${d.exception?.description ?? ""}`.slice(0, 1500))
  } else if (method === "Log.entryAdded") {
    const e = params.entry
    console.log(`${stamp()} [log.${e.level}] ${e.source} ${e.text}`.slice(0, 900))
  } else if (method === "Page.frameNavigated" && !params.frame.parentId) {
    console.log(`${stamp()} [navigated] ${params.frame.url}`)
  } else if (method === "Page.loadEventFired") {
    console.log(`${stamp()} [load]`)
  }
})

ws.addEventListener("open", () => {
  send("Runtime.enable")
  send("Log.enable")
  send("Page.enable")
  console.log(`${stamp()} watching for ${seconds}s${reload ? " (reloading)" : ""}`)
  if (reload) setTimeout(() => send("Page.reload", { ignoreCache: false }), 400)
  setTimeout(() => {
    ws.close()
    process.exit(0)
  }, seconds * 1000)
})
