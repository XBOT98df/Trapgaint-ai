/** Configure the generated application, bridge activity and Android service visibility. */
export function configureAndroidManifest(manifest: string, namespace?: string) {
  const application = manifest.match(/<application\b[^>]*>/)?.[0]
  const main = manifest.match(/<activity\b(?=[^>]*\bandroid:name\s*=\s*["']\.MainActivity["'])[^>]*>/)?.[0]
  if (!application || !main) throw new Error("Missing application or .MainActivity in the Android manifest")

  const queries = manifest.match(/(<queries\b[^>]*?)(?:\s*\/>|>([\s\S]*?)<\/queries>)/)
  const intents = ["android.speech.action.RECOGNIZE_SPEECH", "android.intent.action.TTS_SERVICE"]
    .filter((action) => !queries?.[2]?.includes(action))
    .map((action) => `        <intent><action android:name="${action}" /></intent>`)
  const updated = [`${queries?.[1] ?? "<queries"}>${queries?.[2]?.trimEnd() ?? ""}`, ...intents, "    </queries>"].join(
    "\n",
  )
  const visibility = !intents.length
    ? manifest
    : queries
      ? manifest.replace(queries[0], () => updated)
      : manifest.replace(application, () => `${updated}\n    ${application}`)
  const widget = /<receiver\b[^>]*android:name\s*=\s*["']\.MainActivity\$LauncherIcon["']/.test(visibility)
    ? ""
    : `
        <receiver android:name=".MainActivity$LauncherIcon"
            android:label="@string/trapgaint_widget_name" android:exported="false">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/trapgaint_launcher_widget" />
        </receiver>`
  const permission = /<uses-permission\b[^>]*android:name\s*=\s*["']android\.permission\.REQUEST_INSTALL_PACKAGES["']/
  const alarm = /<uses-permission\b[^>]*android:name\s*=\s*["']com\.android\.alarm\.permission\.SET_ALARM["']/.test(
    visibility,
  )
    ? ""
    : '<uses-permission android:name="com.android.alarm.permission.SET_ALARM" />\n    '
  const install =
    namespace === "ai.trapgaint.mobile" && !permission.test(visibility)
      ? '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    '
      : ""
  return visibility
    .replace(application, () => {
      const tag = attributes(application, {
        icon: "@drawable/trapgaint_launcher",
        roundIcon: "@drawable/trapgaint_launcher",
        networkSecurityConfig: "@xml/network_security_config",
      })
      return alarm + install + tag + widget
    })
    .replace(main, () =>
      attributes(main, {
        screenOrientation: "fullSensor",
        resizeableActivity: "true",
        windowSoftInputMode: "adjustResize",
        theme: "@style/TrapGaintLaunchTheme",
      }),
    )
}

function attributes(element: string, values: Record<string, string>) {
  const indent = element.match(/\n([ \t]+)android:/)?.[1] ?? "    "
  return Object.entries(values).reduce((tag, [name, value]) => {
    const existing = new RegExp(`\\bandroid:${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`)
    const attribute = `android:${name}="${value}"`
    return existing.test(tag) ? tag.replace(existing, attribute) : tag.replace(/(\/?>)$/, `\n${indent}${attribute}$1`)
  }, element)
}
