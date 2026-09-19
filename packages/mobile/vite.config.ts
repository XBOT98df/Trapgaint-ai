import { defineConfig } from "vite"
import appPlugin from "@trapgaint-ai/app/vite"

export default defineConfig({
  // Aliases "@" to packages/app/src, adds Tailwind and Solid, and inlines the theme preload
  // script, so the WebView renders the same UI as the desktop renderer from the same source.
  plugins: [appPlugin],
  // The fonts, icons and theme preload script the UI loads by absolute path.
  publicDir: "../app/public",
  build: {
    // capacitor.config.ts webDir. `cap sync` copies this into the APK's web assets.
    outDir: "dist",
    emptyOutDir: true,
    // An APK is a zip anyone can open, and a source map would put the original TypeScript inside
    // it.
    sourcemap: false,
  },
})
