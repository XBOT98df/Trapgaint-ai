/** Android's back gesture has to mean something in an app whose routing lives in a memory history:
 *  step back through it while there is somewhere to go, and leave the app from the home route,
 *  which is what every other Android app does.
 *
 *  Pure and importless so the rule can be tested without a device. */
export function backButtonAction(currentUrl: string): "back" | "exit" {
  const path = currentUrl.split("?")[0]?.split("#")[0] ?? "/"
  return path === "/" || path === "" || path === "/new-session" ? "exit" : "back"
}

/** What is on top of the page and would rather close than let the press through — the sidebar drawer
 *  today, any overlay that registers tomorrow. The UI reaches this through
 *  `platform.onSystemBack`, so nothing in packages/app has to know it is Android. */
const dismissers: Array<() => boolean> = []

/** Registers a handler that closes something, and returns the disposer that unregisters it. The
 *  handler returns true when it had something to close, false to let the press mean navigation. */
export function registerBackDismiss(handler: () => boolean): () => void {
  dismissers.push(handler)
  return () => {
    const at = dismissers.indexOf(handler)
    if (at !== -1) dismissers.splice(at, 1)
  }
}

/** Offers the press to the handlers, newest first — the last thing opened is the first thing a back
 *  press closes — and stops at the one that takes it. True means the press was consumed. */
export function dismissOnBack(): boolean {
  for (let at = dismissers.length - 1; at >= 0; at--) {
    if (dismissers[at]?.()) return true
  }
  return false
}
