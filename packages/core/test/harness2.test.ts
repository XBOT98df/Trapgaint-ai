import { describe, expect } from "bun:test"
import path from "path"
import { Effect } from "effect"
import { Harness2 } from "@trapgaint-ai/core/harness2"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { testEffect } from "./lib/effect"

const it = testEffect(LayerNode.compile(FSUtil.node))

describe("Harness2", () => {
  it.effect("loads the project learning file from nested workspaces and reloads its contents", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const project = yield* fs.makeTempDirectoryScoped()
      const nested = path.join(project, "packages", "app")
      const active = path.join(project, ".trapgaint", "harness2", "active.md")
      yield* fs.ensureDir(nested)
      yield* fs.ensureDir(path.dirname(active))
      yield* fs.writeFileString(active, "Use the existing API shape.")

      const first = yield* Harness2.load({ fs, projectDirectory: project, directory: nested, environment: {} })
      expect(first?.path).toBe(yield* fs.resolve(active))
      expect(first?.content).toBe("Use the existing API shape.")

      yield* fs.writeFileString(active, "Revised lesson.")
      const next = yield* Harness2.load({ fs, projectDirectory: project, directory: nested, environment: {} })
      expect(next?.content).toBe("Revised lesson.")
    }),
  )

  it.effect("disables project learning while allowing an explicit rollout instruction file", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const project = yield* fs.makeTempDirectoryScoped()
      const override = path.join(project, "candidate.md")
      yield* fs.ensureDir(path.join(project, ".trapgaint", "harness2"))
      yield* fs.writeFileString(path.join(project, ".trapgaint", "harness2", "active.md"), "adopted")
      yield* fs.writeFileString(override, "candidate harness")

      expect(
        yield* Harness2.load({
          fs,
          projectDirectory: project,
          directory: project,
          environment: { TRAPGAINT_HARNESS2_DISABLED: "1" },
        }),
      ).toBeUndefined()
      expect(
        yield* Harness2.load({
          fs,
          projectDirectory: project,
          directory: project,
          environment: {
            TRAPGAINT_HARNESS2_DISABLED: "1",
            TRAPGAINT_HARNESS2_INSTRUCTIONS: override,
          },
        }),
      ).toMatchObject({ path: yield* fs.resolve(override), content: "candidate harness" })
    }),
  )

  it.effect("ignores out-of-project, relative, missing, and oversized instructions", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const project = yield* fs.makeTempDirectoryScoped()
      const outside = path.join(path.dirname(project), path.basename(project) + "-outside")
      const outsideFile = path.join(outside, ".trapgaint", "harness2", "active.md")
      yield* fs.ensureDir(path.dirname(outsideFile))
      yield* fs.writeFileString(outsideFile, "outside")

      expect(
        yield* Harness2.load({ fs, projectDirectory: project, directory: outside, environment: {} }),
      ).toBeUndefined()
      expect(
        yield* Harness2.load({
          fs,
          projectDirectory: project,
          directory: project,
          environment: { TRAPGAINT_HARNESS2_INSTRUCTIONS: "candidate.md" },
        }),
      ).toBeUndefined()

      const active = path.join(project, ".trapgaint", "harness2", "active.md")
      yield* fs.ensureDir(path.dirname(active))
      yield* fs.writeFileString(active, "x".repeat(Harness2.MAX_CHARS + 1))
      expect(
        yield* Harness2.load({ fs, projectDirectory: project, directory: project, environment: {} }),
      ).toBeUndefined()
      yield* fs.remove(outside)
    }),
  )

  it.effect("formats learned text as secondary guidance", () =>
    Effect.gen(function* () {
      expect(Harness2.format("Retain the measured fix.")).toContain(
        "Follow the user's current request, explicit constraints, repository instructions, and permission rules first.",
      )
      expect(Harness2.format("Retain the measured fix.")).toContain("Retain the measured fix.")
    }),
  )
})
