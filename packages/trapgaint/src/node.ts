export { Config } from "@/config/config"
export { Server } from "./server/server"
export { bootstrap } from "./cli/bootstrap"
export { Database } from "@trapgaint-ai/core/database/database"
// Lets an embedder replace the preview backend before the first `preview_start`.
// The desktop app is the only caller: its previews render in a window it owns
// rather than in the headless Chromium the CLI launches for itself.
export { PreviewRemote } from "./tool/preview/remote-backend"
