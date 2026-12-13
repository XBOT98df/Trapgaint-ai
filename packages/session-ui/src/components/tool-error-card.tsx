import { type ComponentProps, createMemo, Show, splitProps } from "solid-js"
import { createStore } from "solid-js/store"
import { Card, CardDescription } from "@trapgaint-ai/ui/card"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { Tooltip } from "@trapgaint-ai/ui/tooltip"
import { useI18n } from "@trapgaint-ai/ui/context/i18n"

export interface ToolErrorCardProps extends Omit<ComponentProps<typeof Card>, "children" | "variant"> {
  tool: string
  error: string
  title?: string
  subtitle?: string
  href?: string
  onSubtitleClick?: (event: MouseEvent) => void
}

/** A failed call shows its error, always. It used to collapse like a successful
 *  one, which put the only account of what went wrong behind a caret — and the
 *  row above it says no more than "failed", so nothing on screen gave the reader
 *  a reason to open it. The header is the whole row now; there is nothing left to
 *  toggle. */
export function ToolErrorCard(props: ToolErrorCardProps) {
  const i18n = useI18n()
  const [state, setState] = createStore({ copied: false })
  const copied = () => state.copied
  const [split, rest] = splitProps(props, ["tool", "error", "title", "subtitle", "href", "onSubtitleClick"])
  const name = createMemo(() => {
    if (split.title) return split.title
    const map: Record<string, string> = {
      read: "ui.tool.read",
      list: "ui.tool.list",
      glob: "ui.tool.search",
      grep: "ui.tool.search",
      task: "ui.tool.task",
      webfetch: "ui.tool.webfetch",
      websearch: "ui.tool.websearch",
      bash: "ui.tool.shell",
      shell: "ui.tool.shell",
      patch: "ui.tool.patch",
      apply_patch: "ui.tool.patch",
      question: "ui.tool.questions",
    }
    const key = map[split.tool]
    if (!key) return split.tool
    if (!key.includes(".")) return key
    return i18n.t(key)
  })
  const cleaned = createMemo(() => split.error.replace(/^Error:\s*/, "").trim())
  const tail = createMemo(() => {
    const value = cleaned()
    const prefix = `${split.tool} `
    if (value.startsWith(prefix)) return value.slice(prefix.length)
    return value
  })

  const subtitle = createMemo(() => {
    if (split.subtitle) return split.subtitle
    const parts = tail().split(": ")
    if (parts.length <= 1) return i18n.t("ui.toolErrorCard.failed")
    const head = (parts[0] ?? "").trim()
    if (!head) return i18n.t("ui.toolErrorCard.failed")
    return head[0] ? head[0].toUpperCase() + head.slice(1) : i18n.t("ui.toolErrorCard.failed")
  })

  const body = createMemo(() => {
    const parts = tail().split(": ")
    if (parts.length <= 1) return cleaned()
    return parts.slice(1).join(": ").trim() || cleaned()
  })

  const copy = async () => {
    const text = cleaned()
    if (!text) return
    await navigator.clipboard.writeText(text)
    setState("copied", true)
    setTimeout(() => setState("copied", false), 2000)
  }

  return (
    <Card {...rest} data-kind="tool-error-card" variant="error">
      <div data-component="tool-trigger" data-tool-status="error">
        <div data-slot="basic-tool-tool-trigger-content">
          <div data-slot="basic-tool-tool-info">
            <div data-slot="basic-tool-tool-info-structured">
              <div data-slot="basic-tool-tool-info-main">
                <span data-slot="basic-tool-tool-title">{name()}</span>
                <Show
                  when={split.href && split.subtitle}
                  fallback={<span data-slot="basic-tool-tool-subtitle">{subtitle()}</span>}
                >
                  <a
                    data-slot="basic-tool-tool-subtitle"
                    class="clickable subagent-link"
                    href={split.href!}
                    onClick={(event) => {
                      event.stopPropagation()
                      split.onSubtitleClick?.(event)
                    }}
                  >
                    {subtitle()}
                  </a>
                </Show>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Show when={body()}>
        {(value) => (
          <div data-slot="tool-error-card-content">
            <div data-slot="tool-error-card-copy">
              <Tooltip
                value={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.toolErrorCard.copyError")}
                placement="top"
                gutter={4}
              >
                <IconButton
                  icon={copied() ? "check" : "copy"}
                  size="normal"
                  variant="ghost"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation()
                    void copy()
                  }}
                  aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.toolErrorCard.copyError")}
                />
              </Tooltip>
            </div>
            <CardDescription>{value()}</CardDescription>
          </div>
        )}
      </Show>
    </Card>
  )
}
