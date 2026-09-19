import { $ } from "bun"
import path from "path"
import { fileURLToPath } from "url"
import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dir = path.resolve(__dirname, "..")

process.chdir(dir)

const generated = await import("./generate.ts")
import { Script } from "@trapgaint-ai/script"

const plugin = createSolidTransformPlugin()

const mockBunPlugin = {
  name: "mock-bun",
  setup(builder: any) {
    builder.onResolve({ filter: /^bun:/ }, (args: any) => {
      return { path: args.path, namespace: "mock-bun" }
    })
    builder.onLoad({ filter: /.*/, namespace: "mock-bun" }, (args: any) => {
      if (args.path === "bun:ffi") {
        return { contents: "export const dlopen = () => {}; export const ptr = () => {}; export const FFIType = {}; export const CString = {}; export const read = () => {};", loader: "js" }
      }
      if (args.path === "bun:sqlite") {
        return { contents: "export class Database { query() { return { all: () => [], get: () => null, values: () => [], safeIntegers: () => {} } }; close() {}; run() {} }", loader: "js" }
      }
      return { contents: "", loader: "js" }
    })
  }
}

console.log("building trapgaint node server")

await $`mkdir -p dist/node`

const result = await Bun.build({
  conditions: ["node"],
  tsconfig: "./tsconfig.json",
  plugins: [plugin, mockBunPlugin],
  external: ["node-gyp", "electron", "jsonc-parser"],
  format: "esm",
  // Distributed desktop bundles must not include source maps or readable source-path banners.
  // Minification reduces accidental disclosure; it is not a confidentiality boundary.
  minify: true,
  sourcemap: "none",
  splitting: false,
  target: "node",
  outdir: "dist/node",
  entrypoints: ["./src/node.ts"],
  define: {
    TRAPGAINT_VERSION: `'${Script.version}'`,
    TRAPGAINT_MODELS_DEV: generated.modelsData,
    TRAPGAINT_CHANNEL: `'${Script.channel}'`,
  },
})

if (!result.success) {
  console.error("Build failed:")
  for (const log of result.logs) {
    console.error(log)
  }
  process.exit(1)
}


