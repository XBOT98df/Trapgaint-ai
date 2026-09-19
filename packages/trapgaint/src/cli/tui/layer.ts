import { run as runTui, type TuiInput } from "@trapgaint-ai/tui"
import { Global } from "@trapgaint-ai/core/global"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { Effect } from "effect"

export function run(input: TuiInput) {
  return runTui(input).pipe(Effect.provide(AppNodeBuilder.build(Global.node)))
}
