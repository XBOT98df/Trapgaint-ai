/** Several layers can move the timeline scroller — the virtualizer's own end pin, its
 *  append follow, the auto-scroll hook, and the browser's scroll anchoring — and from the
 *  outside they all look the same. This intercepts the scroller's own write paths and names
 *  the caller of each one, so a single reproduction says which layer moved the view.
 *
 *  Off unless the reader turns it on:
 *    localStorage.setItem("trapgaint:scroll-debug", "1")   // then reload
 */
const FLAG = "trapgaint:scroll-debug"

export function scrollDebugEnabled() {
  try {
    return localStorage.getItem(FLAG) === "1"
  } catch {
    // Storage can be denied outright; a diagnostic is never worth breaking the timeline over.
    return false
  }
}

const caller = () => {
  const lines = (new Error().stack ?? "").split("\n").slice(3, 8)
  return lines.map((line) => line.trim().replace(/^at\s+/, "")).join(" <- ")
}

export function installScrollDebug(element: HTMLElement) {
  const proto = Object.getPrototypeOf(element) as HTMLElement
  const descriptor = Object.getOwnPropertyDescriptor(proto, "scrollTop")
  if (!descriptor?.get || !descriptor.set) return () => {}

  const report = (label: string, to: number) => {
    const from = descriptor.get!.call(element) as number
    const max = element.scrollHeight - element.clientHeight
    // eslint-disable-next-line no-console
    console.log(
      `[scroll] ${label} ${Math.round(from)} -> ${Math.round(to)} (max ${Math.round(max)}${
        Math.abs(to - max) < 2 ? ", AT END" : ""
      })\n         ${caller()}`,
    )
  }

  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => descriptor.get!.call(element),
    set: (value: number) => {
      report("scrollTop=", value)
      descriptor.set!.call(element, value)
    },
  })

  const scrollTo = element.scrollTo.bind(element)
  element.scrollTo = ((...args: unknown[]) => {
    // Both overloads: `scrollTo(options)` and `scrollTo(x, y)`.
    const first = args[0]
    const top =
      typeof first === "object" && first !== null ? ((first as ScrollToOptions).top ?? NaN) : Number(args[1] ?? NaN)
    report("scrollTo", top)
    return (scrollTo as (...rest: unknown[]) => void)(...args)
  }) as HTMLElement["scrollTo"]

  return () => {
    delete (element as Partial<HTMLElement>).scrollTop
    delete (element as Partial<HTMLElement>).scrollTo
  }
}
