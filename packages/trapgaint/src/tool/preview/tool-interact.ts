import { Effect, Schema } from "effect"
import * as Tool from "../tool"
import { PreviewDom } from "./dom"
import { PreviewShared } from "./shared"
import RESIZE from "./preview-resize.txt"
import CLICK from "./preview-click.txt"
import FILL from "./preview-fill.txt"
import EVAL from "./preview-eval.txt"

/**
 * The preview tools that change something: the emulated viewport, or the page's
 * own state.
 *
 * Each asks under its own permission id, with `always: ["*"]` so one approval
 * covers the tool for the rest of the session. Driving input at a page is not the
 * same class of act as reading one — the app behind a preview is usually the
 * user's own, wired to their own data — but a ruleset that has approved clicking
 * once should not be asked again on the next click.
 */

const serverId = Schema.optional(Schema.String).annotate({
  description: "Server ID from preview_start. Omit it when the session has exactly one preview.",
})

type Metadata = PreviewShared.Metadata

const PRESETS = {
  mobile: { width: 375, height: 812 },
  tablet: { width: 768, height: 1024 },
} as const

/** Below this is not a layout; above it is not a screen. Both ends are typos, not intentions. */
const MIN_EDGE = 120
const MAX_EDGE = 4096

export const ResizeParameters = Schema.Struct({
  serverId,
  preset: Schema.optional(Schema.Literals(["mobile", "tablet", "desktop"])).annotate({
    description: "mobile is 375x812, tablet is 768x1024, desktop clears the size override.",
  }),
  width: Schema.optional(Schema.Number).annotate({ description: "Custom width in CSS pixels. Needs height too." }),
  height: Schema.optional(Schema.Number).annotate({ description: "Custom height in CSS pixels. Needs width too." }),
  colorScheme: Schema.optional(Schema.Literals(["light", "dark"])).annotate({
    description: "Emulate prefers-color-scheme. Separate from the size; preset desktop does not clear it.",
  }),
})

export const ClickParameters = Schema.Struct({
  serverId,
  selector: Schema.String.annotate({ description: "CSS selector for the element to click." }),
  doubleClick: Schema.optional(Schema.Boolean).annotate({
    description: "Send a double click instead of a single one.",
  }),
})

export const FillParameters = Schema.Struct({
  serverId,
  selector: Schema.String.annotate({ description: "CSS selector for the form control." }),
  value: Schema.String.annotate({
    description: 'Value to set. For a checkbox or radio, anything but "" or "false" checks it.',
  }),
})

export const EvalParameters = Schema.Struct({
  serverId,
  expression: Schema.String.annotate({
    description: "JavaScript to evaluate in the page. Wrap multi-step logic in an IIFE and return the value.",
  }),
})

/** `Effect.tryPromise` wraps a rejection; the thrown Error carries the model-facing message. */
const unwrap = (error: unknown) => (error as { error?: Error }).error ?? error

export const PreviewResizeTool = Tool.define<typeof ResizeParameters, Metadata, never>(
  "preview_resize",
  Effect.succeed({
    description: RESIZE,
    parameters: ResizeParameters,
    execute: (params: Schema.Schema.Type<typeof ResizeParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const width = params.width
        const height = params.height
        const custom = width !== undefined || height !== undefined
        if (custom && (width === undefined || height === undefined)) {
          throw new Error("A custom viewport needs both width and height. Pass a preset for a standard size instead.")
        }
        if (!params.preset && !custom && !params.colorScheme) {
          throw new Error(
            'Nothing to change. Pass a preset ("mobile", "tablet", "desktop"), both width and height, or a colorScheme.',
          )
        }
        for (const [name, value] of [
          ["width", width],
          ["height", height],
        ] as const) {
          if (value === undefined) continue
          if (!Number.isFinite(value) || value < MIN_EDGE || value > MAX_EDGE) {
            throw new Error(`${name} must be between ${MIN_EDGE} and ${MAX_EDGE} CSS pixels, but was ${value}.`)
          }
        }

        const target = params.preset ?? (custom ? `${width}x${height}` : `prefers-color-scheme: ${params.colorScheme}`)
        yield* ctx.ask({
          permission: "preview_resize",
          patterns: [target],
          always: ["*"],
          metadata: { serverId: preview.id, name: preview.name, target },
        })

        const changes: string[] = []
        if (params.preset === "desktop") {
          yield* Effect.tryPromise(() => preview.page.clearViewport()).pipe(Effect.mapError(unwrap), Effect.orDie)
          changes.push("Cleared the size override, so the page is back to the host window's own size")
        } else if (params.preset === "mobile" || params.preset === "tablet") {
          const preset = PRESETS[params.preset]
          const applied = yield* Effect.tryPromise(() => preview.page.resize(preset)).pipe(
            Effect.mapError(unwrap),
            Effect.orDie,
          )
          changes.push(`Viewport set to ${applied.width}x${applied.height} (${params.preset})`)
        } else if (width !== undefined && height !== undefined) {
          const applied = yield* Effect.tryPromise(() => preview.page.resize({ width, height })).pipe(
            Effect.mapError(unwrap),
            Effect.orDie,
          )
          changes.push(
            `Viewport set to ${applied.width}x${applied.height}${applied.mobile ? ", with device emulation because it is under 768 wide" : ""}`,
          )
        }
        if (params.colorScheme) {
          yield* Effect.tryPromise(() => preview.page.setColorScheme(params.colorScheme)).pipe(
            Effect.mapError(unwrap),
            Effect.orDie,
          )
          changes.push(`prefers-color-scheme now reports ${params.colorScheme}`)
        }

        const viewport = preview.page.viewport
        const notes = [
          viewport
            ? 'It survives reloads and navigation until you call this tool with preset "desktop", so reset it when you finish testing.'
            : undefined,
          viewport?.mobile ? "Reload the page so load-time device checks run again." : undefined,
        ].filter((note) => note !== undefined)
        return {
          title: `${preview.name} — ${viewport ? `${viewport.width}x${viewport.height}` : "host size"}`,
          metadata: {
            ...PreviewShared.common(preview),
            viewport: viewport ? `${viewport.width}x${viewport.height}` : "host",
            mobile: viewport?.mobile ?? false,
            colorScheme: preview.page.colorScheme ?? "host",
          },
          output: [`${changes.join(". ")}.`, ...notes].join(" "),
        }
      }),
  }),
)

export const PreviewClickTool = Tool.define<typeof ClickParameters, Metadata, never>(
  "preview_click",
  Effect.succeed({
    description: CLICK,
    parameters: ClickParameters,
    execute: (params: Schema.Schema.Type<typeof ClickParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        yield* ctx.ask({
          permission: "preview_click",
          patterns: [params.selector],
          always: ["*"],
          metadata: { serverId: preview.id, name: preview.name, selector: params.selector },
        })
        const at = yield* Effect.tryPromise(() =>
          PreviewDom.click(preview.page, params.selector, params.doubleClick ?? false),
        ).pipe(Effect.mapError(unwrap), Effect.orDie)
        const errors = preview.page.logs({ level: "error", limit: 5 })
        return {
          title: params.selector,
          metadata: { ...PreviewShared.common(preview), selector: params.selector, errors: errors.length },
          output: [
            `${params.doubleClick ? "Double-clicked" : "Clicked"} ${params.selector} at (${Math.round(at.x)}, ${Math.round(at.y)}).`,
            "Take a preview_snapshot to see what changed.",
          ].join(" "),
        }
      }),
  }),
)

export const PreviewFillTool = Tool.define<typeof FillParameters, Metadata, never>(
  "preview_fill",
  Effect.succeed({
    description: FILL,
    parameters: FillParameters,
    execute: (params: Schema.Schema.Type<typeof FillParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        yield* ctx.ask({
          permission: "preview_fill",
          patterns: [params.selector],
          always: ["*"],
          metadata: { serverId: preview.id, name: preview.name, selector: params.selector },
        })
        const tag = yield* Effect.tryPromise(() => PreviewDom.fill(preview.page, params.selector, params.value)).pipe(
          Effect.mapError(unwrap),
          Effect.orDie,
        )
        const shown = params.value.length > 200 ? `${params.value.slice(0, 199)}…` : params.value
        return {
          title: params.selector,
          metadata: { ...PreviewShared.common(preview), selector: params.selector, element: tag },
          output: `Filled ${params.selector} (<${tag}>) with ${JSON.stringify(shown)} and fired input and change.`,
        }
      }),
  }),
)

export const PreviewEvalTool = Tool.define<typeof EvalParameters, Metadata, never>(
  "preview_eval",
  Effect.succeed({
    description: EVAL,
    parameters: EvalParameters,
    execute: (params: Schema.Schema.Type<typeof EvalParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        // The expression is the pattern, so a ruleset can allow reading page state
        // without also allowing arbitrary script — the same reason `bash` matches on
        // the command rather than on the tool.
        yield* ctx.ask({
          permission: "preview_eval",
          patterns: [params.expression],
          always: ["*"],
          metadata: { serverId: preview.id, name: preview.name, expression: params.expression },
        })
        const value = yield* Effect.tryPromise(() => preview.page.evaluate(params.expression)).pipe(
          Effect.mapError(unwrap),
          Effect.orDie,
        )
        return {
          title: `${preview.name} — eval`,
          metadata: { ...PreviewShared.common(preview), type: value === null ? "null" : typeof value },
          output: render(value),
        }
      }),
  }),
)

/** JSON where it is JSON, the string itself where it is a string, and never a bare `[object Object]`. */
function render(value: unknown) {
  if (value === undefined) return "undefined (the expression returned nothing — return the value you want back)"
  if (typeof value === "string") return value
  const json = JSON.stringify(value, null, 2)
  return json ?? String(value)
}
