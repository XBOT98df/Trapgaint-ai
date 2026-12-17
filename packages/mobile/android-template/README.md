# Android project

`cap add android` generates `packages/mobile/android/`. That directory is not checked in; this one
holds what has to be added to it, and what the native side owes the WebView.

`scripts/prebuild.ts` installs all of it on every build, because `cap sync` writes none of it and a
regenerated project would otherwise come up without a runtime host:

| From here                       | Into the generated project                                                  |
| ------------------------------- | --------------------------------------------------------------------------- |
| `EmbeddedServerPlugin.java`     | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `AppUpdate.java`                | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `AppUpdatesPlugin.java`         | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `DeviceActions.java`            | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `DeviceActionsPlugin.java`      | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `test/DeviceActionsTest.java`   | `app/src/test/java/ai/trapgaint/mobile/runtime/`                            |
| `test/AppUpdateTest.java`       | `app/src/test/java/ai/trapgaint/mobile/runtime/`                            |
| `network_security_config.xml`   | `app/src/main/res/xml/`                                                     |
| `MainActivity.java`             | `app/src/main/java/<namespace>/` — registers the plugins and applies insets |
| `ExportDocumentPlugin.java`     | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `ReplySpeechPlugin.java`        | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `SystemDictationPlugin.java`    | `app/src/main/java/ai/trapgaint/mobile/runtime/`                            |
| `res/`                          | `app/src/main/res/` — launcher artwork and splash theme                     |
| `../android-runtime/<abi>/`     | `app/src/main/jniLibs/<abi>/libnode.so`                                     |
| `../android-runtime/<abi>/lib/` | `../android-assets/nodejs/lib/<abi>/` — an asset, not a native library      |
| —                               | `packaging { jniLibs { useLegacyPackaging = true } }` in `app/build.gradle` |
| —                               | `screenOrientation="fullSensor"` on the activity in `AndroidManifest.xml`   |

## Fullscreen and home screen

The Android activity hides the status and navigation bars when it gains focus. An edge swipe
reveals them temporarily. The WebView still reserves space for the camera cutout, the window
caption and the keyboard so the message field stays visible.

The launcher uses the transparent silver mark for both regular and round icons. Some launchers
add a solid background to app icons. On those phones, long-press TrapGaint, open **Widgets** and
drag **Transparent icon** to the home screen. This 1×1 widget opens the same activity and does
not poll for updates.

## Device actions

The foreground `DeviceActions` plugin opens Android's Clock app with a 24-hour time and an optional
label. The manifest declares `com.android.alarm.permission.SET_ALARM`. Success means Clock opened.
The Clock app handles saving the alarm.

PDF export accepts a plain text title and body, wraps the text into A4 pages, and lets the user
choose the destination with the system document picker. Cancellation returns `saved: false`.
The title and alarm label can each use 120 UTF-16 code units. PDF bodies can use 60,000 code
units and up to 100 pages. The existing JSON export plugin remains independent.

The Save action for embedded agent downloads copies the file to a destination the user chooses
in Android's document picker. Only visible, regular files inside the private `Projects` directory are
eligible. The source must match the reported byte count and be at most 32 MiB. The plugin keeps
the source open during selection and rejects links, moved files and changes in size. Cancelling
leaves the project file in place and returns `saved: false`.

## Android updates from GitHub Releases

The production app (`ai.trapgaint.mobile`) registers `AppUpdates` and declares
`REQUEST_INSTALL_PACKAGES`. `check()` reads the latest public release from
`XBOT98df/Trapgaint-updates`. It returns the tag, release flags and metadata for
`trapgaint-android-arm64.apk`. The request needs no GitHub credentials.

`download({ version, sha256, size })` fetches the fixed release asset over HTTPS and emits
`progress` events. It checks the size and digest, then checks the package name, newer version
name and code, and APK signers against the installed app. The verified file stays in the private
cache so a cancelled installation can be retried.

`install({ version })` checks the cached file again. On Android 8 or later it can open the system
setting to allow installs from TrapGaint. Returning with permission opens the Android installer
with read access to this APK through Capacitor’s FileProvider. Android asks for confirmation.
An `opened` result means the installer launched. A `permission` result means access is still off.

After `bun run sync` in `packages/mobile`, run `./gradlew :app:testReleaseUnitTest` from the
generated `android/` directory to test version, download and verification rules.

## Embedded server plugin

`src/embedded-server.ts` talks to a Capacitor plugin annotated
`@CapacitorPlugin(name = "EmbeddedServer")` with two methods:

- `start()` — start the embedded Node runtime if it is not already running, and resolve **only
  once the port is accepting connections** with `{ url, username, password }`. Called again while
  the runtime is live, it resolves with the same values instead of starting a second one.
- `stop()` — stop the runtime.

`EmbeddedServerPlugin.java` here is that plugin. `MainActivity` has to call
`registerPlugin(EmbeddedServerPlugin.class)` **before** `super.onCreate`, which is where Capacitor
builds the bridge from the plugins registered so far; called after it, `start()` rejects with
`UNIMPLEMENTED` and the UI shows "Could not reach Local Server". The generated MainActivity that
`prebuild.ts` writes does this.

`android-assets/nodejs/main.js` produces those values: it generates the password, calls
`Server.listen({ port: 0, hostname: "127.0.0.1" })`, and writes `{ type, url, username, password }`
as JSON to the path in `TRAPGAINT_READY_FILE` (written to a temp file and renamed, so a partial
read is impossible). The same line goes to stdout with the password removed, for logcat. So
`start()` is: launch the runtime, wait for the ready file, parse it, resolve with it.

The UI re-validates that payload in `parseServerReady` before using it — loopback host and a
non-empty password are both required, because on Android every app on the device can reach
`127.0.0.1`, so the password is the only thing making the backend private.

The runtime's own output never reaches that promise: it goes to logcat under the tag
`TrapGaintServer`, and a failure carries an exit code or the backend's own message and never a
stack, because that string is what the UI puts on screen.

## Staging the backend into the APK

`scripts/prebuild.ts` builds `packages/trapgaint` and copies `node.js` plus the tree-sitter
`.wasm` files next to `android-assets/nodejs/main.js`, then adds `android-assets` to the generated
project as an asset source set — deliberately **not** `webDir`, so the WebView cannot fetch the
backend over `http://localhost`:

```groovy
android {
  sourceSets {
    main {
      assets.srcDirs += ["../../android-assets"]
    }
  }
}
```

The whole backend then arrives in the APK under one path, `assets/nodejs/`, instead of loose files
in the assets root next to Capacitor's own. A Node runtime cannot execute from inside the APK, so the
plugin copies `assets/nodejs` into `filesDir/nodejs` and runs `main.js` from there. The copy is
keyed on the installed APK's own `lastModified()`, which changes on every install — including a
debug rebuild that keeps the same `versionCode`, where a version stamp would leave the old backend
in place.

`prebuild.ts` also stages `jsonc-parser` into `android-assets/nodejs/node_modules/`, because
`packages/trapgaint/script/build-node.ts` leaves that one package external and `node.js` imports it
at the top level. Desktop never notices — electron-vite bundles its sidecar — but the embedded
runtime resolves the import the way Node does, and without the package the backend throws before the
server ever listens.

## The Node runtime

One file is the whole coupling to any particular Node build: a **Node program for the device's ABI**
at `packages/mobile/android-runtime/<abi>/libnode.so`, which `prebuild.ts` copies into the project's
`jniLibs`. `scripts/stage-runtime.ts` puts it there from whatever was downloaded, and refuses a file
the phone could not exec:

```bash
bun run --filter @trapgaint-ai/mobile runtime ~/Downloads/nodejs_22.14.0_aarch64.deb
```

It accepts a `.deb`, a tarball, a zip, an already extracted directory, a bare binary, or a URL. It
reads the ELF header rather than trusting the file name, so the two mistakes that otherwise surface
as `Exec format error` on the device are caught on the desktop instead:

- **A JNI shared library.** nodejs-mobile's `libnode.so` is one: no entry point, and a native shim
  compiled against the NDK is what calls into it. This design execs the runtime as a child process,
  so it needs a `node` built for `aarch64`/`bionic` — a Termux `nodejs` package is one.
- **A build for another architecture.** `arm64-v8a` for a modern phone. The plugin's own failure
  message names the ABI the device reported.

Why `jniLibs`, and why the name matters:

- `nativeLibraryDir` is the one directory an app may execute a packaged binary from, so the plugin
  runs the runtime with `ProcessBuilder`. No JNI bindings, no Gradle dependency, and nothing tied to
  one Node distribution.
- Only files matching `lib*.so` are treated as native libraries and extracted, and
  `useLegacyPackaging = true` is what makes the extraction happen at all. Without it the binary stays
  compressed inside the APK, where nothing can exec it.
- Any other binary the backend shells out to — ripgrep, a pty helper — has to live in the same
  directory for the same reason, which is why the plugin puts `nativeLibraryDir` on the child's
  `PATH` and `LD_LIBRARY_PATH`.

### What the runtime itself links against

A distribution's `node` is dynamically linked against libraries Android does not ship
(`libc++_shared.so`, ICU, OpenSSL), and those cannot travel in `jniLibs`: extraction only covers
`lib*.so`, and their real names are versioned — `libicuuc.so.76`. `bun run runtime` stages them at
`android-runtime/<abi>/lib/`, `prebuild.ts` ships that directory as an asset, and the plugin prepends
the staged copy to the runtime's `LD_LIBRARY_PATH`. Anything in `DT_NEEDED` that is neither staged nor
part of the platform is listed and exits non-zero, because the alternative is a `dlopen` failure at
launch with no indication of which file is missing.

A distribution ships those libraries in their own packages, so `runtime` takes several artifacts at
once — the program comes from whichever one has it, the libraries from all of them:

```bash
bun run --filter @trapgaint-ai/mobile runtime nodejs_aarch64.deb libicu_aarch64.deb libc++_aarch64.deb
```

They have to go in one command: each run rewrites `android-runtime/<abi>/`, because a new binary left
beside an old distribution's libraries is the kind of mismatch that only fails once it is in an APK.

The plugin also points `SSL_CERT_DIR` at the platform trust store
(`/apex/com.android.conscrypt/cacerts`, or `/system/etc/security/cacerts` before Android 14). A node
built against the system OpenSSL looks for its CA store at a path its own distribution owns, which
does not exist on a phone, and every provider request would fail to verify.

A build with no runtime still assembles. `start()` then rejects with `UNAVAILABLE` — permanent in
`src/server-ready.ts`, so the UI states it instead of retrying forever — and the message names the
path the file is missing from.

## Cleartext, for loopback only

`prebuild.ts` stages `network_security_config.xml` and sets the corresponding application
attribute in the generated manifest:

```xml
<application android:networkSecurityConfig="@xml/network_security_config" ...>
```

`capacitor.config.ts` sets `androidScheme: "http"` so the UI origin is `http://localhost` and its
calls to `http://127.0.0.1:<port>` are same-scheme. Without that, the WebView would treat them as
mixed content, and the only switch that clears it — `allowMixedContent` — applies to every request
the WebView makes, not just the loopback one. The config file keeps cleartext permitted for
`localhost` and `127.0.0.1` and forbidden everywhere else.

## What the backend still needs on this platform

The bundle is portable JavaScript, but not all of what it loads is:

- **`node-pty`** (`@lydell/node-pty-*`) — a native module with no Android build in the registry.
  Terminal sessions stay unavailable until it is cross-compiled for `arm64-v8a`.
- **ripgrep** — `packages/core/src/ripgrep/binary.ts` downloads a per-platform binary and has no
  Android target, so a `bionic` build has to be added there and shipped in `jniLibs`.
- **`@parcel/watcher`** — native; without it, file watching degrades.

Everything else — the HTTP API, sessions, providers, the database, tree-sitter — runs from
`node.js` and the `.wasm` files as they are.

Environment the runtime is given, all of it inside private app storage:

| Variable                       | Value                                                               |
| ------------------------------ | ------------------------------------------------------------------- |
| `TRAPGAINT_STATE_HOME`, `HOME` | `context.getFilesDir()` — the database and all state live here      |
| `TRAPGAINT_READY_FILE`         | a path under `context.getCacheDir()`, deleted before each `start()` |
| `TMPDIR`                       | `context.getCacheDir()`                                             |
| `PATH`, `LD_LIBRARY_PATH`      | `nativeLibraryDir` first — Android hands a child process no `PATH`  |

## Commands

```bash
bun run --filter @trapgaint-ai/mobile sync
```

`sync` builds the UI, stages the backend, and runs `cap sync android`. `open:android` opens the
project in Android Studio. Both need the Android SDK and a network-installed `node_modules`.

`runtime` is `scripts/stage-runtime.ts` — the one step that has to be done once before any of the
others produce a working app, because the Node build for Android is a platform binary this repository
does not carry.

`android` is `scripts/android.ts`, not a bare `cap run android`. `cap run` shells out to
`native-run`, which reports anything wrong with the toolchain around it as `native-run failed with
error` and an empty body, so the script checks first and exports what it can find:

- **The JDK.** `JAVA_HOME` if it has a `bin/javac`, otherwise Android Studio's bundled one
  (`/Applications/Android Studio.app/Contents/jbr/Contents/Home` on macOS). macOS `/usr/bin/java`
  is a stub that only prints "Unable to locate a Java Runtime", and Gradle fails on it.
- **The SDK.** `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `sdk.dir` from `android/local.properties`
  (per machine, not checked in), then the platform's default location. `platform-tools`,
  `emulator` and `cmdline-tools/latest/bin` go on the `PATH` of the build.

Two things it can only report, because installing them is a download:

- **The SDK platform matching `compileSdkVersion`** in `android/variables.gradle`. A different
  platform being present does not help; Gradle wants that one.
- **A target** — a device with USB debugging on, or a created AVD. An empty list here is the usual
  reason a launch fails; the script picks an attached device over an emulator and passes it to
  `cap run --target`, so a second, unrelated device is never launched on.
