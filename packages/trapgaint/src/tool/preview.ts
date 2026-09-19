/**
 * The preview suite: run the project's own dev server, open the page it serves,
 * and read or drive it.
 *
 * Thirteen tools over one page object. The split is by what they cost the user:
 * `tool-lifecycle` owns processes, `tool-inspect` only reads, `tool-interact`
 * changes what the page is showing. `preview_start` is the only one that can
 * create anything, so the read-only tools are inert until it has run — which is
 * why the registry gates the whole suite behind a single flag rather than
 * advertising seven tools that would have nothing to talk to.
 */

export {
  PreviewStartTool,
  PreviewStopTool,
  PreviewListTool,
  StartParameters,
  StopParameters,
  ListParameters,
} from "./preview/tool-lifecycle"

export {
  PreviewScreenshotTool,
  PreviewSnapshotTool,
  PreviewInspectTool,
  PreviewConsoleLogsTool,
  PreviewLogsTool,
  PreviewNetworkTool,
  ScreenshotParameters,
  SnapshotParameters,
  InspectParameters,
  ConsoleParameters,
  LogsParameters,
  NetworkParameters,
} from "./preview/tool-inspect"

export {
  PreviewResizeTool,
  PreviewClickTool,
  PreviewFillTool,
  PreviewEvalTool,
  ResizeParameters,
  ClickParameters,
  FillParameters,
  EvalParameters,
} from "./preview/tool-interact"

export { PreviewState } from "./preview/state"
export { Page, type Surface } from "./preview/page"
export { PreviewLaunch } from "./preview/launch-config"
