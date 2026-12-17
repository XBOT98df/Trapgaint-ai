import type { Part, UserMessage } from "./client.js"

// The published SDK cannot import the private schema package. Keep its sortable
// 12 hex digits and 14 random characters so optimistic rows sort like server rows.
let sequence = 0n
const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
function ascending(prefix: "msg" | "prt") {
  const now = BigInt(Date.now()) << 12n
  sequence = (now > sequence ? now : sequence) + 1n
  const time = BigInt.asUintN(48, sequence).toString(16).padStart(12, "0")
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(14)), (byte) => alphabet[byte % 62]).join("")
  return prefix + "_" + time + suffix
}

type InputPart<T extends Part> = T extends Part ? Omit<T, "id" | "sessionID" | "messageID"> : never

export const message = {
  user(input: Omit<UserMessage, "role" | "time" | "id"> & { parts: readonly InputPart<Part>[] }): {
    info: UserMessage
    parts: Part[]
  } {
    const { parts, ...rest } = input
    const info: UserMessage = {
      ...rest,
      id: ascending("msg"),
      time: { created: Date.now() },
      role: "user",
    }
    return {
      info,
      parts: parts.map((part) => ({
        ...part,
        id: ascending("prt"),
        messageID: info.id,
        sessionID: info.sessionID,
      })),
    }
  },
}
