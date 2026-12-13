import { ServerConnection } from "@/context/server"

/** Credentials for a server the app started itself — the Electron utilityProcess sidecar, or
 *  the Node runtime a mobile shell embeds. Both bind loopback HTTP and both authenticate with
 *  Basic auth, so nothing above this line can tell them apart, which is what keeps the
 *  behaviour identical across shells. */
export type LocalServerCredentials = {
  url: string
  username?: string | null
  password?: string | null
  defaultDirectory?: string
}

/** Build the connection every native shell hands to AppInterface for its own embedded server.
 *  Kept in one place so a new shell cannot drift from the desktop handshake. */
export function localSidecarConnection(
  credentials: LocalServerCredentials,
  displayName: string,
): ServerConnection.Sidecar {
  return {
    displayName,
    type: "sidecar",
    variant: "base",
    defaultDirectory: credentials.defaultDirectory,
    http: {
      url: credentials.url,
      username: credentials.username ?? undefined,
      password: credentials.password ?? undefined,
    },
  }
}
