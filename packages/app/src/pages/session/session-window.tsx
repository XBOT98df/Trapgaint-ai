import { createContext, Show, useContext, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import "@vscode/codicons/dist/codicon.css"
import "./session-window.css"

export const windowIcons = {
  files: "files",
  canvas: "edit",
  preview: "globe",
  terminal: "terminal",
  review: "git-compare",
  tasks: "checklist",
  agent: "hubot",
}

export const SessionDock = createContext<{
  wide: () => boolean
  expanded: () => boolean
  toggle: () => void
}>()

export type SessionWindowProps = {
  name: keyof typeof windowIcons
  id?: string
  label: string
  title?: JSX.Element
  actions?: JSX.Element
  strip?: JSX.Element
  children: JSX.Element
}

export function SessionWindow(props: SessionWindowProps) {
  const dock = useContext(SessionDock)
  const language = useLanguage()
  return (
    <aside
      id={props.id}
      data-component="session-window"
      data-window={props.name}
      role="region"
      aria-label={props.label}
    >
      <div data-slot="session-window-head">
        <i class={"codicon codicon-" + windowIcons[props.name]} aria-hidden="true" />
        <div data-slot="session-window-title">{props.title ?? props.label}</div>
        <div data-slot="session-window-actions">
          <Show when={dock?.wide()}>
            <SessionWindowAction
              label={language.t(dock?.expanded() ? "workbench.rail.restore" : "workbench.rail.expand")}
              onClick={() => dock?.toggle()}
            >
              <i
                class={dock?.expanded() ? "codicon codicon-screen-normal" : "codicon codicon-screen-full"}
                aria-hidden="true"
              />
            </SessionWindowAction>
          </Show>
          {props.actions}
        </div>
      </div>
      {props.strip}
      <div data-slot="session-window-body">{props.children}</div>
    </aside>
  )
}

export function SessionWindowAction(props: { label: string; onClick: () => void; children: JSX.Element }) {
  return (
    <button
      type="button"
      data-slot="session-window-action"
      aria-label={props.label}
      title={props.label}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  )
}
