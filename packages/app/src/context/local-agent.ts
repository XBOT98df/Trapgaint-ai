import type { Message, Part } from "@trapgaint-ai/sdk/v2/client"

export function hasCustomAgent(items: Array<{ native?: boolean }>) {
  return items.some((item) => item.native === false)
}

export function showWorkbenchAgentPicker(enabled: boolean, current: string) {
  // Keep a way out of Plan and other modes even after the picker is hidden in settings.
  return enabled || (current !== "" && current !== "build")
}

export function planModeTarget(options: string[], current: string, previous?: string) {
  if (current !== "plan") return options.includes("plan") ? "plan" : undefined
  if (previous && previous !== "plan" && options.includes(previous)) return previous
  return options.includes("build") ? "build" : options.find((name) => name !== "plan")
}

export function approvedPlanExit(input: {
  sessionID: string
  selection: { agent?: string; agentSelectedAt?: number }
  messages?: readonly Message[]
  parts: Record<string, readonly Part[] | undefined>
}) {
  if (input.selection.agent !== "plan") return false
  const user = input.messages?.findLast((message) => message.role === "user")
  if (!user || user.sessionID !== input.sessionID || user.agent !== "build") return false
  if (input.selection.agentSelectedAt !== undefined && user.time.created <= input.selection.agentSelectedAt)
    return false
  return (
    input.parts[user.id]?.some(
      (part) =>
        part.sessionID === input.sessionID &&
        part.messageID === user.id &&
        part.type === "text" &&
        part.synthetic === true &&
        part.metadata?.planExit === true,
    ) ?? false
  )
}

export function resolveAgent<T extends { name: string }>(items: T[], name?: string) {
  return items.find((item) => item.name === name) ?? items.find((item) => item.name === "build") ?? items[0]
}
