/**
 * The localhost preview, as its own window to the right of the transcript.
 *
 * First of the four rail icons, in the same floating card as the terminal and changes
 * windows. The preview already opens with a toolbar of its own — address, server picker,
 * reload, open externally — so this window turns the shared head off and hands its close
 * button to that row instead, which keeps the card to a single bar.
 *
 * The addresses come from the session's own commands (see `preview-server`); this window
 * only decides where they are shown.
 */
import { Icon } from "@trapgaint-ai/ui/icon"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { useLanguage } from "@/context/language"
import type { PreviewServer } from "@/pages/session/preview-server"
import { SessionPreviewTab } from "@/pages/session/session-preview-tab"
import { useSessionLayout } from "@/pages/session/session-layout"
import { SessionWindow, SessionWindowAction } from "@/pages/session/session-window"

export function PreviewWindow(props: { servers: () => PreviewServer[]; onScreenshot?: (file: File) => void }) {
  const language = useLanguage()
  const { view } = useSessionLayout()

  return (
    <SessionWindow name="preview" id="preview-panel" label={language.t("session.tab.preview")} head={false}>
      <SessionPreviewTab
        servers={props.servers}
        onScreenshot={props.onScreenshot}
        actions={
          <TooltipV2 placement="bottom" value={language.t("ui.common.close")}>
            <SessionWindowAction label={language.t("ui.common.close")} onClick={() => view().preview.close()}>
              <Icon name="close-small" size="small" />
            </SessionWindowAction>
          </TooltipV2>
        }
      />
    </SessionWindow>
  )
}
