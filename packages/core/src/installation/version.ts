declare global {
  const TRAPGAINT_VERSION: string
  const TRAPGAINT_CHANNEL: string
}

export const InstallationVersion = typeof TRAPGAINT_VERSION === "string" ? TRAPGAINT_VERSION : "local"
export const InstallationChannel = typeof TRAPGAINT_CHANNEL === "string" ? TRAPGAINT_CHANNEL : "local"
export const InstallationLocal = InstallationChannel === "local"
