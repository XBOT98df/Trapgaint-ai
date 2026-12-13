import { Icon } from "@trapgaint-ai/ui/icon"
import { useLanguage } from "@/context/language"
import type { PreviewServer } from "@/pages/session/preview-server"
import { SessionPreviewTab } from "@/pages/session/session-preview-tab"
import { useSessionLayout } from "@/pages/session/session-layout"
import { SessionWindow, SessionWindowAction } from "@/pages/session/session-window"

export function PreviewWindow(props: { servers: () => PreviewServer[] }) {
  const language = useLanguage()
  const { view } = useSessionLayout()

  return (
    <SessionWindow
      name="preview"
      id="preview-panel"
      label={language.t("workbench.rail.browser")}
      actions={
        <SessionWindowAction label={language.t("ui.common.close")} onClick={() => view().preview.close()}>
          <Icon name="close-small" size="small" />
        </SessionWindowAction>
      }
    >
      <SessionPreviewTab servers={props.servers} />
    </SessionWindow>
  )
}
