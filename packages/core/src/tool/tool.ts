export * as Tool from "./tool"

import { ToolDefinition, ToolFailure, ToolOutput, type ToolCall } from "@trapgaint-ai/llm"
import { Effect, JsonSchema, Schema } from "effect"
import type { AgentV2 } from "../agent"
import type { PermissionV2 } from "../permission"
import type { SessionMessage } from "../session/message"
import type { SessionSchema } from "../session/schema"

export interface Context {
  readonly sessionID: SessionSchema.ID
  readonly agent: AgentV2.ID
  readonly assistantMessageID: SessionMessage.ID
  readonly toolCallID: string
}

/**
 * What a description may read at materialization time. Cross-tool steering must be
 * derived from `advertised` rather than restated, so it cannot drift from the pool the
 * agent's policy allowed. Both arrays are frozen copies: a callback cannot reach the
 * state they were built from.
 */
export interface DescriptionContext {
  /**
   * Every name that survived the permission filter on this materialization, in advertised
   * order, including this tool's own. The pool is fixed before any description runs, so a
   * tool whose description then fails to compute is still named here while being dropped
   * from the request itself — steering derived from this cannot name a tool the agent's
   * policy withheld, but it can name one that a later description failure removed.
   */
  readonly advertised: ReadonlyArray<string>
  /**
   * Ruleset this materialization filtered the advertised pool with: the selected agent's policy.
   * It is not the full authorization input. `PermissionV2.evaluate` also applies the project's
   * saved "always allow" rules and defaults an unmatched action to `ask`, so an empty array here
   * does not mean unrestricted, and enumerating these rules under-reports everything the user
   * has saved since.
   */
  readonly permissions: PermissionV2.Ruleset
}

export type Description = string | ((context: DescriptionContext) => string)

export type SchemaType<A> = Schema.Codec<A, any, never, never>

declare const TypeId: unique symbol

export interface Definition<Input extends SchemaType<any>, Output extends SchemaType<any>> {
  readonly [TypeId]: {
    readonly _Input: Input
    readonly _Output: Output
  }
}

export type AnyTool = Definition<any, any>
export const Failure = ToolFailure
export type Failure = ToolFailure

export class RegistrationError extends Schema.TaggedErrorClass<RegistrationError>()("Tool.RegistrationError", {
  name: Schema.String,
  message: Schema.String,
}) {}

export type Content =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "file"; readonly data: string; readonly mime: string; readonly name?: string }

type Config<
  Input extends SchemaType<any>,
  Output extends SchemaType<any>,
  Structured extends SchemaType<any> = Output,
> = {
  readonly description: Description
  readonly input: Input
  readonly output: Output
  readonly structured?: Structured
  readonly toStructuredOutput?: (input: {
    readonly input: Schema.Schema.Type<Input>
    readonly output: Output["Encoded"]
  }) => Schema.Schema.Type<Structured>
  readonly execute: (
    input: Schema.Schema.Type<Input>,
    context: Context,
  ) => Effect.Effect<Schema.Schema.Type<Output>, ToolFailure>
  readonly toModelOutput?: (input: {
    readonly input: Schema.Schema.Type<Input>
    readonly output: Output["Encoded"]
  }) => ReadonlyArray<Content>
}

type Runtime = {
  readonly permission?: string
  readonly definition: (name: string, context?: DescriptionContext) => ToolDefinition
  readonly settle: (call: ToolCall, context: Context) => Effect.Effect<ToolOutput, ToolFailure>
}

const runtimes = new WeakMap<AnyTool, Runtime>()

export function make<
  Input extends SchemaType<any>,
  Output extends SchemaType<any>,
  Structured extends SchemaType<any> = Output,
>(config: Config<Input, Output, Structured>): Definition<Input, Structured> {
  const tool = Object.freeze({}) as Definition<Input, Structured>
  const definitions = new Map<string, ToolDefinition>()
  runtimes.set(tool, {
    definition: (name, context) => {
      const description =
        typeof config.description === "string"
          ? config.description
          : // Callers outside a materialization know no pool, so the tool only ever sees itself.
            // Both arrays are copied and everything handed over is frozen. `permissions` is the
            // selected agent's live policy array, which `PermissionV2.evaluate` resolves with
            // `findLast`, and `advertised` decides what every later tool in the same
            // materialization sees, so a callback that appends a rule or sorts the pool to render
            // it tidily has to fail rather than rewrite either.
            config.description(
              Object.freeze({
                advertised: Object.freeze(context ? Array.from(context.advertised) : [name]),
                permissions: Object.freeze((context?.permissions ?? []).map((rule) => Object.freeze({ ...rule }))),
              }),
            )
      const cached = definitions.get(name)
      // Cache per name, but only while the description it was built from still holds. A
      // string description therefore hands back the same instance forever: providers cache
      // the prompt prefix carrying the serialized tool list, so the common case has to stay
      // byte-identical between requests. A function description is re-evaluated on every
      // materialization instead, so a definition built for one advertised pool or ruleset can
      // never leak into a materialization with a different one.
      if (cached && cached.description === description) return cached
      const definition = new ToolDefinition({
        name,
        description,
        inputSchema: toJsonSchema(config.input),
        outputSchema: toJsonSchema(config.structured ?? config.output),
      })
      definitions.set(name, definition)
      return definition
    },
    settle: (call, context) =>
      Schema.decodeUnknownEffect(config.input)(call.input).pipe(
        Effect.mapError((error) => new ToolFailure({ message: `Invalid tool input: ${error.message}` })),
        Effect.flatMap((input) =>
          config.execute(input, context).pipe(
            Effect.flatMap((output) =>
              Schema.encodeEffect(config.output)(output).pipe(
                Effect.flatMap((output) => {
                  if (!config.structured || !config.toStructuredOutput)
                    return Effect.succeed({ output, structured: output })
                  return Schema.encodeEffect(config.structured)(config.toStructuredOutput({ input, output })).pipe(
                    Effect.map((structured) => ({ output, structured })),
                  )
                }),
                Effect.mapError(
                  (error) =>
                    new ToolFailure({
                      message: `Tool returned an invalid value for its output schema: ${error.message}`,
                    }),
                ),
              ),
            ),
            Effect.map(({ output, structured }) => ({
              structured,
              content:
                config.toModelOutput?.({ input, output }).map((part) =>
                  part.type === "text"
                    ? { type: "text" as const, text: part.text }
                    : {
                        type: "file" as const,
                        uri: `data:${part.mime};base64,${part.data}`,
                        mime: part.mime,
                        name: part.name,
                      },
                ) ?? (typeof output === "string" ? [{ type: "text" as const, text: output }] : []),
            })),
          ),
        ),
      ),
  })
  return tool
}

export const validateName = (name: string) =>
  /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)
    ? Effect.void
    : Effect.fail(new RegistrationError({ name, message: `Invalid tool name: ${name}` }))

export const withPermission = <Input extends SchemaType<any>, Output extends SchemaType<any>>(
  tool: Definition<Input, Output>,
  permission: string,
) => {
  const decorated = Object.freeze({}) as Definition<Input, Output>
  runtimes.set(decorated, { ...runtimeOf(tool), permission })
  return decorated
}

export const permission = (tool: AnyTool, name: string) => runtimeOf(tool).permission ?? name
/**
 * Throws when a callback description throws or returns a value `ToolDefinition` rejects.
 * `ToolRegistry.materialize` contains that per tool; any other caller must do the same.
 */
export const definition = (name: string, tool: AnyTool, context?: DescriptionContext) =>
  runtimeOf(tool).definition(name, context)
export const settle = (tool: AnyTool, call: ToolCall, context: Context) => runtimeOf(tool).settle(call, context)

function runtimeOf(tool: AnyTool) {
  const runtime = runtimes.get(tool)
  if (!runtime) throw new TypeError("Invalid Core Tool value")
  return runtime
}

function toJsonSchema(schema: Schema.Top): JsonSchema.JsonSchema {
  const document = Schema.toJsonSchemaDocument(schema)
  if (Object.keys(document.definitions).length === 0) return document.schema
  return { ...document.schema, $defs: document.definitions }
}
