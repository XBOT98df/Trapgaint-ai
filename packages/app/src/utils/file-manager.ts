import type { NativeOS } from "@/context/platform"

export type FileManagerOS = "macos" | "windows" | "linux" | "unknown"

/** Android runs the native-shell tier but has no desktop file manager and no editor to hand a
 *  path to, so it resolves to "unknown" and takes the generic labels. The affordances
 *  themselves stay hidden because they also require platform.openPath / platform.revealPath,
 *  which an Android shell does not provide. */
export function fileManagerOS(platform: { platform: "web" | "desktop"; os?: NativeOS }): FileManagerOS {
  if (platform.platform !== "desktop") return "unknown"
  if (!platform.os || platform.os === "android") return "unknown"
  return platform.os
}

export function fileManagerApp(os: FileManagerOS): {
  label: "session.header.open.finder" | "session.header.open.fileExplorer" | "session.header.open.fileManager"
  actionLabel:
    | "session.header.reveal.finder"
    | "session.header.reveal.fileExplorer"
    | "session.header.reveal.containingFolder"
  icon: "finder" | "file-explorer"
} {
  if (os === "macos")
    return { label: "session.header.open.finder", actionLabel: "session.header.reveal.finder", icon: "finder" }
  if (os === "windows")
    return {
      label: "session.header.open.fileExplorer",
      actionLabel: "session.header.reveal.fileExplorer",
      icon: "file-explorer",
    }
  return {
    label: "session.header.open.fileManager",
    actionLabel: "session.header.reveal.containingFolder",
    icon: "finder",
  }
}
