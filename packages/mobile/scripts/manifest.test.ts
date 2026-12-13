import { expect, test } from "bun:test"
import { configureAndroidManifest } from "./manifest"

const source = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name" android:theme="@style/AppTheme">
        <activity android:name=".SettingsActivity" android:theme="@style/Settings" />
        <activity android:name=".MainActivity" android:theme="@style/AppTheme.NoActionBarLaunch">
            <intent-filter><action android:name="android.intent.action.MAIN" /></intent-filter>
        </activity>
    </application>
</manifest>`

test("connects the generated application to the loopback policy and its main activity to the branded splash", () => {
  const result = configureAndroidManifest(source)
  expect(result).toMatch(/<application\b[^>]*android:networkSecurityConfig="@xml\/network_security_config"/)
  expect(result).toMatch(
    /<activity\b[^>]*android:name="\.MainActivity"[^>]*android:theme="@style\/TrapGaintLaunchTheme"/,
  )
  expect(result).toContain('android:theme="@style/AppTheme"')
  expect(result).toContain('<activity android:name=".SettingsActivity" android:theme="@style/Settings" />')
  expect(result).not.toContain("usesCleartextTraffic")
  expect(result).toContain('android:name="android.speech.action.RECOGNIZE_SPEECH"')
  expect(result).toContain('android:name="android.intent.action.TTS_SERVICE"')
  expect(result).not.toContain("android.permission.RECORD_AUDIO")
  expect(configureAndroidManifest(result)).toBe(result)
})

test("replaces both generated launcher backgrounds and registers one transparent home icon", () => {
  const result = configureAndroidManifest(
    source.replace(
      "<application ",
      '<application android:icon="@mipmap/ic_launcher" android:roundIcon="@mipmap/ic_launcher_round" ',
    ),
  )
  expect(result).toContain('android:icon="@drawable/trapgaint_launcher"')
  expect(result).toContain('android:roundIcon="@drawable/trapgaint_launcher"')
  expect(result).not.toContain("@mipmap/ic_launcher")
  expect(result).toContain('android:name=".MainActivity$LauncherIcon"')
  expect(result).toContain('android:name="android.appwidget.action.APPWIDGET_UPDATE"')
  expect(result).toContain('android:resource="@xml/trapgaint_launcher_widget"')
  expect(configureAndroidManifest(result)).toBe(result)
})

test("delegates alarms to Clock without permissions for scheduling or accessing files directly", () => {
  const result = configureAndroidManifest(source, "ai.trapgaint.mobile")
  const permission = '<uses-permission android:name="com.android.alarm.permission.SET_ALARM" />'
  expect(result).toContain(permission)
  expect(result.indexOf(permission)).toBeLessThan(result.indexOf("<application"))
  expect(result).not.toMatch(/EXACT_ALARM|EXTERNAL_STORAGE/)
  expect(configureAndroidManifest(result, "ai.trapgaint.mobile")).toBe(result)
})

test("only the production Android app can ask the user to install a signed update", () => {
  const permission = "android.permission.REQUEST_INSTALL_PACKAGES"
  const release = configureAndroidManifest(source, "ai.trapgaint.mobile")
  expect(release).toContain('<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />')
  expect(configureAndroidManifest(release, "ai.trapgaint.mobile")).toBe(release)
  expect(configureAndroidManifest(source, "ai.trapgaint.mobile.dev")).not.toContain(permission)
  expect(configureAndroidManifest(source, "ai.trapgaint.mobile.beta")).not.toContain(permission)
  expect(release.indexOf(permission)).toBeLessThan(release.indexOf("<application"))
})

test("extends existing Android package visibility with both speech services", () => {
  const result = configureAndroidManifest(
    source.replace("<application ", '<queries><package android:name="example.app" /></queries><application '),
  )
  expect(result.match(/<queries>/g)).toHaveLength(1)
  expect(result).toContain('android:name="example.app"')
  expect(configureAndroidManifest(result)).toBe(result)
})

test("adds reply speech to an existing dictation query, even if the action also appears outside queries", () => {
  const before = source
    .replace(
      "<application ",
      '<queries><intent><action android:name="android.speech.action.RECOGNIZE_SPEECH" /></intent></queries><application ',
    )
    .replace("android.intent.action.MAIN", "android.intent.action.TTS_SERVICE")
  const result = configureAndroidManifest(before)
  const queries = result.match(/<queries>([\s\S]*?)<\/queries>/)?.[1] ?? ""
  expect(queries.match(/android\.speech\.action\.RECOGNIZE_SPEECH/g)).toHaveLength(1)
  expect(queries.match(/android\.intent\.action\.TTS_SERVICE/g)).toHaveLength(1)
  expect(configureAndroidManifest(result)).toBe(result)
})

test("upgrades a previously patched activity without duplicating its attributes", () => {
  const result = configureAndroidManifest(
    source.replace(
      'android:name=".MainActivity"',
      'android:screenOrientation="fullSensor" android:resizeableActivity="true" android:name=".MainActivity"',
    ),
  )
  expect(result.match(/networkSecurityConfig=/g)).toHaveLength(1)
  expect(result.match(/screenOrientation=/g)).toHaveLength(1)
  expect(result.match(/resizeableActivity=/g)).toHaveLength(1)
  expect(result).toContain("@style/TrapGaintLaunchTheme")
})
