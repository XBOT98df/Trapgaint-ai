export type PersonalizationSettings = {
  enabled: boolean
  nickname: string
  occupation: string
  about: string
  instructions: string
  style: "default" | "friendly" | "pragmatic" | "professional"
  detail: "default" | "concise" | "detailed"
}

export const defaultPersonalization: PersonalizationSettings = {
  enabled: false,
  nickname: "",
  occupation: "",
  about: "",
  instructions: "",
  style: "default",
  detail: "default",
}

export function personalizationContext(preferences: Partial<PersonalizationSettings> | undefined) {
  if (!preferences?.enabled) return ""
  const styles = {
    default: "",
    friendly: "Use a warm, friendly tone.",
    pragmatic: "Be direct, practical, and focused on actionable steps.",
    professional: "Use a clear, professional tone.",
  }
  const details = {
    default: "",
    concise: "Keep responses concise unless more explanation is needed.",
    detailed: "Provide thorough explanations and useful examples when appropriate.",
  }
  const lines = [
    preferences.nickname?.trim() ? `Preferred name: ${preferences.nickname.trim()}` : "",
    preferences.occupation?.trim() ? `Occupation: ${preferences.occupation.trim()}` : "",
    preferences.about?.trim() ? `About the user: ${preferences.about.trim()}` : "",
    styles[preferences.style ?? "default"],
    details[preferences.detail ?? "default"],
    preferences.instructions?.trim() ?? "",
  ].filter(Boolean)
  if (!lines.length) return ""
  return [
    "[Saved personalization preferences]",
    "Use these preferences when relevant. The user's current request takes precedence over these saved preferences.",
    ...lines,
    "[/Saved personalization preferences]",
  ].join("\n")
}
