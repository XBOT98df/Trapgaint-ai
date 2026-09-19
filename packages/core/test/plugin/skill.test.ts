import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { SkillPlugin } from "@trapgaint-ai/core/plugin/skill"
import { SkillV2 } from "@trapgaint-ai/core/skill"
import { testEffect } from "../lib/effect"
import { host } from "./host"

const it = testEffect(AppNodeBuilder.build(SkillV2.node))

describe("SkillPlugin.Plugin", () => {
  it.effect("registers the built-in customize-trapgaint skill", () =>
    Effect.gen(function* () {
      const skill = yield* SkillV2.Service
      yield* SkillPlugin.Plugin.effect(host({ skill: { ...skill, reload: skill.reload } }))

      expect(yield* skill.list()).toContainEqual(
        expect.objectContaining({
          name: "customize-trapgaint",
          description: expect.stringContaining("trapgaint's own configuration"),
        }),
      )
    }),
  )

  it.effect("registers the ported built-in skills with non-empty bodies", () =>
    Effect.gen(function* () {
      const skill = yield* SkillV2.Service
      yield* SkillPlugin.Plugin.effect(host({ skill: { ...skill, reload: skill.reload } }))

      const skills = yield* skill.list()
      for (const name of ["simplify", "loop", "skillify"]) {
        const found = skills.find((item) => item.name === name)
        expect(found, `skill ${name} should be registered`).toBeDefined()
        expect(found?.description ?? "").not.toBe("")
        expect((found?.content ?? "").length).toBeGreaterThan(0)
        expect(found?.location).toBe(`/builtin/${name}.md`)
      }
    }),
  )
})
