/// <reference path="../markdown.d.ts" />

export * as SkillPlugin from "./skill"

import { define } from "./internal"
import { Effect } from "effect"
import { AbsolutePath } from "../schema"
import { SkillV2 } from "../skill"
import customizeTrapgaintContent from "./skill/customize-trapgaint.md" with { type: "text" }
import scraplingContent from "./skill/scrapling.md" with { type: "text" }

export const CustomizeTrapgaintContent = customizeTrapgaintContent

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
      draft.source(
        SkillV2.EmbeddedSource.make({
          type: "embedded",
          skill: SkillV2.Info.make({
            name: "scrapling",
            description:
              "Powerful web fetch and extraction with Scrapling. Use when webfetch fails, a page is blocked or needs JavaScript to render, a site has anti-bot protection (Cloudflare and similar), you need CSS/XPath extraction or a crawl, or you want to scrape search results. Covers the `scrapling extract get|fetch` CLI and the Python fetchers.",
            location: AbsolutePath.make("/builtin/scrapling.md"),
            content: scraplingContent,
          }),
        }),
      )
    })
  }),
})
