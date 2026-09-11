import { PermissionV1 } from "@trapgaint-ai/core/v1/permission"
import type { Agent } from "./agent"

/**
 * Build the `permission` ruleset for a subagent's session when it's spawned
 * via the task tool. Combines:
 *
 * 1. The parent session's deny rules and external_directory rules.
 *    Parent agent restrictions only govern that agent; the subagent's own
 *    permissions determine its capabilities.
 * 2. Default `todowrite` and `task` denies, which the subagent's own ruleset
 *    can narrow but not lift.
 *
 * `Permission.evaluate` resolves with `findLast`, so the order below is
 * weakest-first: the blanket denies, then the subagent's own rules for those
 * two permissions, then the parent's denies as a hard ceiling.
 */
export function deriveSubagentSessionPermission(input: {
  parentSessionPermission: PermissionV1.Ruleset
  subagent: Agent.Info
}): PermissionV1.Ruleset {
  // Re-asserting the subagent's own rules after the blanket deny is what keeps a
  // narrow grant working. Dropping the blanket deny whenever the ruleset merely
  // mentioned the permission was too coarse: `task: { explore: "allow" }` — a
  // grant for one agent type — left every other type falling through to the
  // `ask` default and put the tool back in the subagent's hands.
  const scoped = (permission: "task" | "todowrite") =>
    input.subagent.permission.filter((rule) => rule.permission === permission)
  return [
    { permission: "todowrite" as const, pattern: "*" as const, action: "deny" as const },
    { permission: "task" as const, pattern: "*" as const, action: "deny" as const },
    ...scoped("todowrite"),
    ...scoped("task"),
    ...input.parentSessionPermission.filter(
      (rule) => rule.permission === "external_directory" || rule.action === "deny",
    ),
  ]
}
