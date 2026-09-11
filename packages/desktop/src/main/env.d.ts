interface ImportMetaEnv {
  readonly TRAPGAINT_CHANNEL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module "virtual:trapgaint-server" {
  export namespace Server {
    export const listen: typeof import("../../../trapgaint/dist/types/src/node").Server.listen
    export type Listener = import("../../../trapgaint/dist/types/src/node").Server.Listener
  }
  export namespace Config {
    export const get: typeof import("../../../trapgaint/dist/types/src/node").Config.get
    export type Info = import("../../../trapgaint/dist/types/src/node").Config.Info
  }
  export namespace PreviewRemote {
    export const install: typeof import("../../../trapgaint/dist/types/src/node").PreviewRemote.install
  }
  export const bootstrap: typeof import("../../../trapgaint/dist/types/src/node").bootstrap
}
