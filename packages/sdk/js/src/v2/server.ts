import type { Config } from "./gen/types.gen.js"
import { startServer, startTui, type ServeOptions, type TerminalOptions } from "../process.js"

export type ServerOptions = ServeOptions<Config>
export type TuiOptions = TerminalOptions<Config>

export function createTrapgaintServer(options?: ServerOptions) {
  return startServer(options)
}

export function createTrapgaintTui(options?: TuiOptions) {
  return startTui(options)
}
