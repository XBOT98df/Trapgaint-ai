export function hasCustomAgent(items: Array<{ native?: boolean }>) {
  return items.some((item) => item.native === false)
}

export function showWorkbenchAgentPicker(enabled: boolean, current: string) {
  // Keep a way out of Plan and other modes even after the picker is hidden in settings.
  return enabled || (current !== "" && current !== "build")
}

export function resolveAgent<T extends { name: string }>(items: T[], name?: string) {
  return items.find((item) => item.name === name) ?? items.find((item) => item.name === "build") ?? items[0]
}
