# Release TrapGaint for macOS, Windows and Android

The source is published in `XBOT98df/Trapgaint-ai`. The separate public `XBOT98df/Trapgaint-updates` repository contains only a pinned README commit, version tags, installers and update metadata. The release workflow builds Apple silicon macOS and Windows x64 packages. Android uses a locally signed arm64 APK so the signing key stays off GitHub.

## Prepare the version

1. Set the same new `X.Y.Z` in `packages/desktop/package.json` and `packages/mobile/package.json`. Increase `androidVersionCode` beyond the previous signed release. The first public release for all three platforms is 1.1.2, code 11. Older public releases through 1.1.0 have desktop assets only.
2. Refresh the lockfile with `bun install --lockfile-only`. Commit the source, assets, release tooling and lockfile to the public repository. Build from the corresponding clean `dev` commit. Keep the APK under the ignored `outputs/` directory.
3. Use the existing Android production key. The validator pins the public certificate fingerprint from the 1.0.7 APK. A replacement key will prevent updates to existing installs.

## Build Android locally

Use JDK 21 and Android SDK 35 with `ANDROID_HOME` and `JAVA_HOME` set. Run these commands from the repository root in a clean release checkout. If you already have a generated Android project, confirm it uses `ai.trapgaint.mobile`.

```bash
set -e
bun install --frozen-lockfile
export TRAPGAINT_CHANNEL=prod
export TRAPGAINT_VERSION="$(python3 script/verify-release.py version)"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/build-tools/35.0.0:$PATH"
(
  cd packages/mobile
  bun run runtime ./*_aarch64.deb
  if [ ! -d android ]; then
    bun run build
    bunx cap add android
  fi
  bun run sync
  cd android
  ./gradlew :app:assembleRelease :app:lintRelease
)
mkdir -p outputs
zipalign -P 16 -f 4 packages/mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk outputs/aligned.apk
apksigner sign --ks "$ANDROID_RELEASE_KEYSTORE" --v4-signing-enabled false \
  --out "outputs/TrapGaint-$TRAPGAINT_VERSION-android-arm64.apk" outputs/aligned.apk
```

Set `ANDROID_RELEASE_KEYSTORE` to the production keystore path before signing. Enter the password at the local prompt. Keep the keystore and password outside the checkout. Install the signed APK over the previous release on a test device and verify app data survives.

## Verify and publish

Use a signed-in GitHub CLI with access to the public source repository and its Actions workflows. The `TRAPGAINT_UPDATES_TOKEN` Actions secret needs Contents write access to the public updates repository.

The CLI package publisher updates a Homebrew tap only when `TRAPGAINT_HOMEBREW_TAP` is set to its `owner/repo`. Provide `GITHUB_TOKEN` with write access to that repository; without the setting, the tap update is skipped.

- `script/release --check` checks the APK, both versions and the GitHub repositories. It performs read-only GitHub requests and makes no uploads. Supply a different APK path as the last argument if needed.
- **`script/release` publishes a real release.** Run it only when ready to ship and after pushing the release commit to the public `dev` branch. It compares local HEAD with remote `dev`, stages just the signed APK as a prerelease named `android-v<version>-<commit>` and verifies GitHub's SHA-256 digest. The prerelease stays out of Latest. Repeating the command reuses a matching staged file.
- Actions verifies the staged production APK, compares its version code with the previous installer, builds both desktop packages and checks all nine assets. The public draft becomes Latest only after all upload digests match. The Android asset name must remain `trapgaint-android-arm64.apk`. Keep `latest.yml`, `latest-mac.yml` and the desktop artifact names unchanged.
- If a public draft already exists, inspect it before retrying. The workflow refuses to overwrite a release. To fix a published version, ship a higher version and Android version code.

Devices with Android 1.0.7 or earlier need one manual installation of an updater-enabled APK. Subsequent releases are discoverable inside the app.
