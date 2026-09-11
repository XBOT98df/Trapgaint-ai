export * as File from "./file"

import { Revert } from "@trapgaint-ai/schema/revert"

export const Diff = Revert.FileDiff
export type Diff = typeof Diff.Type
