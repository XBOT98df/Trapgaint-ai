import type { CapacitorConfig } from "@capacitor/cli"

/** The channel picks the application id so a dev build can sit next to a release one, the same
 *  way electron-builder.config.ts does for the desktop app. */
const channel = (() => {
  const raw = process.env.TRAPGAINT_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  if (raw === "latest") return "prod"
  return "dev"
})()

const appId = {
  dev: "ai.trapgaint.mobile.dev",
  beta: "ai.trapgaint.mobile.beta",
  prod: "ai.trapgaint.mobile",
}[channel]

const appName = {
  dev: "TrapGaint Dev",
  beta: "TrapGaint Beta",
  prod: "TrapGaint",
}[channel]

const config: CapacitorConfig = {
  appId,
  appName,
  webDir: "dist",
  server: {
    // The UI runs from http://localhost so that talking to the embedded server on
    // http://127.0.0.1:<port> is a same-scheme request. Under Capacitor's "https" default it
    // would be mixed content, which only clears with allowMixedContent: true — and that switch
    // applies to every request the WebView makes, not just the loopback one, so this is the
    // narrower choice. Chromium still treats http://localhost as a secure context, so the
    // clipboard and notification APIs the UI uses keep working.
    //
    // Two things have to agree with this: packages/server/src/cors.ts allows this exact origin,
    // and the Android project's res/xml/network_security_config.xml must permit cleartext for
    // localhost and 127.0.0.1 only (android-template/network_security_config.xml in this package
    // is the file to copy in).
    androidScheme: "http",
    hostname: "localhost",
  },
}

export default config
