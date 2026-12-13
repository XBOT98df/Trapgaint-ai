import type { ElectronAPI } from "../preload/types"

interface ImportMetaEnv {
  readonly VITE_TRAPGAINT_DESKTOP_ANDROID?: boolean
}

declare global {
  interface Window {
    api: ElectronAPI
    __TRAPGAINT__?: {
      deepLinks?: string[]
    }
  }
}
