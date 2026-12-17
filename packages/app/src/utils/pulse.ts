// A desktop sign-in must never forward a user to a project-defined provider URL.
export function pulseOrigin(value: string) {
  if (!URL.canParse(value)) return
  const url = new URL(value)
  if (url.username || url.password) return
  if (url.origin === "https://trapgaint.bond" || /^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(url.origin))
    return url.origin
}

export function pulseLogin(value: string) {
  const origin = pulseOrigin(value)
  if (!origin) return
  const url = new URL(value)
  const code = url.searchParams.get("device") ?? ""
  if (url.pathname !== "/login" || !/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return
  const login = new URL("/login", origin)
  login.searchParams.set("device", code)
  if (url.searchParams.get("flow") === "signup") login.searchParams.set("flow", "signup")
  return { url: login.href, code: code.slice(0, 4) + "–" + code.slice(4) }
}

export function pulseCredit(micros: number) {
  return micros > 0 && micros < 10000 ? "<$0.01" : "$" + (micros / 1e6).toFixed(2)
}
