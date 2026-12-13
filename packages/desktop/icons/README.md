# Desktop app icon

[app-icon.svg](./app-icon.svg) is the editable artwork for the dev, beta and production apps. Render its full 1024 × 1024 canvas as a transparent PNG. The drawing includes the tile, inset and shadow.

- **macOS** — Export an Apple iconset with 16, 32, 128, 256 and 512 px entries at 1× and 2×. Premultiply the RGB channels by alpha for the 16 px and 32 px 1× inputs to preserve translucent edges in the legacy ARGB entries. Run `iconutil -c icns AppIcon.iconset -o icon.icns`. Extract the result with `iconutil -c iconset icon.icns` and copy `icon_128x128@2x.png` to `dock.png` for Electron.
- **Windows** — Save the 16, 24, 32, 48, 64, 128 and 256 px versions in a multiresolution `icon.ico` for the app and installer.
- **Linux** — Export `32x32.png`, `64x64.png`, `128x128.png`, `256x256.png` and `512x512.png` for the launcher. Use the 512 px version for the Electron window's `icon.png` and the 256 px version for `128x128@2x.png`.

Place the exports in `icons/dev`, `icons/beta` and `icons/prod` under `packages/desktop`. From that package, `bun ./scripts/copy-icons.ts dev` stages the dev artwork in `resources/icons`. The normal dev and build scripts stage the selected channel automatically.
