import { sentryVitePlugin } from "@sentry/vite-plugin"
import { defineConfig } from "electron-vite"
import appPlugin from "@trapgaint-ai/app/vite"
import * as fs from "node:fs/promises"

import * as path from "node:path"
const TRAPGAINT_SERVER_DIST = path.resolve(import.meta.dirname, "../trapgaint/dist/node")

const channel = (() => {
  const raw = process.env.TRAPGAINT_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  if (process.env.TRAPGAINT_CHANNEL === "latest") return "prod"
  return "dev"
})()

const nodePtyPkg = `@lydell/node-pty-${process.platform}-${process.arch}`

const sentry =
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
    ? sentryVitePlugin({
        authToken: process.env.SENTRY_AUTH_TOKEN,
        org: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        telemetry: false,
        release: {
          name: process.env.SENTRY_RELEASE ?? process.env.VITE_SENTRY_RELEASE,
        },
        sourcemaps: {
          assets: "./out/renderer/**",
          filesToDeleteAfterUpload: "./out/renderer/**/*.map",
        },
      })
    : false

export default defineConfig({
  main: {
    define: {
      "import.meta.env.TRAPGAINT_CHANNEL": JSON.stringify(channel),
    },
    build: {
      sourcemap: false,
      minify: true,
      rollupOptions: {
        input: { index: "src/main/index.ts", sidecar: "src/main/sidecar.ts" },
        // Keep this identical to electron-vite's Node 20.11+ shim. Its regex insertion can
        // corrupt bundled TypeScript, while a Rollup banner places the shim safely.
        output: {
          banner: `
// -- CommonJS Shims --
import __cjs_mod__ from 'node:module';
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require = __cjs_mod__.createRequire(import.meta.url);
`,
        },
      },
      externalizeDeps: { include: [nodePtyPkg, "trapgaint-web-ui.gen.ts"] },
    },
    plugins: [
      {
        name: "trapgaint:node-pty-narrower",
        enforce: "pre",
        resolveId(s) {
          if (s === "@lydell/node-pty") return nodePtyPkg
        },
      },
      {
        name: "trapgaint:mock-bun-modules",
        enforce: "pre",
        resolveId(id) {
          if (id.startsWith("bun:")) return "\0" + id
        },
        load(id) {
          if (id === "\0bun:ffi") {
            return "export const dlopen = () => {}; export const ptr = () => {}; export const FFIType = {}; export const CString = {}; export const read = () => {};"
          }
          if (id === "\0bun:sqlite") {
            return "export class Database { query() { return { all: () => [], get: () => null } }; close() {} }"
          }
        },
      },
      {
        name: "trapgaint:virtual-server-module",
        enforce: "pre",
        resolveId(id) {
          if (id === "virtual:trapgaint-server") return { id: "./chunks/node.js", external: true }
        },
      },
      {
        name: "trapgaint:copy-server-assets",
        async writeBundle() {
          await fs.mkdir("./out/main/chunks", { recursive: true })
          for (const l of await fs.readdir(TRAPGAINT_SERVER_DIST)) {
            if (!l.endsWith(".wasm") && l !== "node.js") continue
            await fs.writeFile(`./out/main/chunks/${l}`, await fs.readFile(path.join(TRAPGAINT_SERVER_DIST, l)))
          }
        },
      },
    ],
  },
  preload: {
    build: {
      sourcemap: false,
      minify: true,
      rollupOptions: {
        input: { index: "src/preload/index.ts" },
        output: {
          format: "cjs",
          entryFileNames: "[name].js",
        },
      },
    },
  },
  renderer: {
    define: {
      "import.meta.env.VITE_TRAPGAINT_DESKTOP_ANDROID": JSON.stringify(process.env.TRAPGAINT_DESKTOP_ANDROID === "1"),
    },
    plugins: [appPlugin, sentry],
    publicDir: "../../../app/public",
    root: "src/renderer",
    build: {
      // "hidden" emits maps without a sourceMappingURL comment, and only when Sentry
      // is configured to upload then delete them (filesToDeleteAfterUpload above).
      // Shipping maps would put the full original TypeScript inside the installer.
      sourcemap: sentry !== false ? "hidden" : false,
      rollupOptions: {
        input: {
          main: "src/renderer/index.html",
        },
      },
    },
  },
})
