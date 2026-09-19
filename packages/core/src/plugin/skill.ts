/// <reference path="../markdown.d.ts" />

export * as SkillPlugin from "./skill"

import { define } from "./internal"
import { Effect } from "effect"
import { AbsolutePath } from "../schema"
import { SkillV2 } from "../skill"
import customizeTrapgaintContent from "./skill/customize-trapgaint.md" with { type: "text" }
import simplifyContent from "./skill/simplify.md" with { type: "text" }
import loopContent from "./skill/loop.md" with { type: "text" }
import skillifyContent from "./skill/skillify.md" with { type: "text" }

export const CustomizeTrapgaintContent = customizeTrapgaintContent

/** Built-in skills that ship with trapgaint, beyond `customize-trapgaint`. Each body
 *  is a `.md` file in `./skill/`; the name/description here are what the model sees
 *  when deciding whether to load the skill. Ported from the Claude Code bundled
 *  skills, adapted to trapgaint's tools (`task`, `schedule`, `question`). */
const BUILTIN_SKILLS: ReadonlyArray<{ name: string; description: string; content: string }> = [
  {
    name: "simplify",
    description:
      "Review the changed code (git diff, or recently edited files) for reuse, quality, and efficiency cleanups, then apply the fixes. Quality only — it does not hunt for correctness bugs. Use when the user asks to simplify, clean up, refactor, or tidy recent changes.",
    content: simplifyContent,
  },
  {
    name: "loop",
    description:
      "Run a prompt on a recurring interval by scheduling it (e.g. 'every 5 minutes', 'check the deploy every 20m'). Use when the user wants something to run repeatedly or poll on a schedule. Do NOT use for one-off tasks.",
    content: loopContent,
  },
  {
    name: "skillify",
    description:
      "Capture this session's repeatable process into a reusable SKILL.md, interviewing the user for the details. Use when the user wants to save, capture, or 'skillify' a workflow they just performed so it can be reused later.",
    content: skillifyContent,
  },
]

export const Plugin = define({
  id: "skill",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.skill.transform((draft) => {
      draft.source(
        SkillV2.EmbeddedSource.make({
          type: "embedded",
          skill: SkillV2.Info.make({
            name: "customize-trapgaint",
            description:
              "Use ONLY when the user is editing or creating trapgaint's own configuration: trapgaint.json, trapgaint.jsonc, files under .trapgaint/, or files under ~/.config/trapgaint/. Also use when creating or fixing trapgaint agents, subagents, commands, skills, plugins, MCP servers, or permission rules. Do not use for the user's own application code, or for any project that is not configuring trapgaint itself.",
            location: AbsolutePath.make("/builtin/customize-trapgaint.md"),
            content: CustomizeTrapgaintContent,
          }),
        }),
      )

      for (const skill of BUILTIN_SKILLS) {
        draft.source(
          SkillV2.EmbeddedSource.make({
            type: "embedded",
            skill: SkillV2.Info.make({
              name: skill.name,
              description: skill.description,
              location: AbsolutePath.make(`/builtin/${skill.name}.md`),
              content: skill.content,
            }),
          }),
        )
      }
    })
  }),
})
