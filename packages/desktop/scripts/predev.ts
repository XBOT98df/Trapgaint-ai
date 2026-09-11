import { $ } from "bun"

await $`node node_modules/electron/install.js`

await $`bun ./scripts/copy-icons.ts ${process.env.TRAPGAINT_CHANNEL ?? "dev"}`

await $`cd ../trapgaint && bun script/build-node.ts`
