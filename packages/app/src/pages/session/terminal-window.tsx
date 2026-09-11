/**
 * The terminal, as its own window to the right of the transcript.
 *
 * It was the first of the four rail icons to get one, and the frame it set — the
 * subagent panel's card, rounded and lifted with a gutter around it — now lives in
 * `session-window` for the others to share.
 *
 * The PTYs themselves stay in `context/terminal`: creating them, focusing them,
 * and re-attaching after a reload all happen there, so this file is only the
 * window around whichever one is active.
 */
import { For, Show, createEffect, createMemo, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { Icon } from "@trapgaint-ai/ui/icon"
import { KeybindV2 } from "@trapgaint-ai/ui/v2/keybind-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { Terminal } from "@/components/terminal"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useTerminal, type LocalPTY } from "@/context/terminal"
import { focusTerminalById } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { SessionWindow, SessionWindowAction } from "@/pages/session/session-window"
import { terminalTabLabel } from "@/pages/session/terminal-label"
import "./terminal-window.css"

export function TerminalWindow() {
  const language = useLanguage()
  const command = useCommand()
  const terminal = useTerminal()
  const { view } = useSessionLayout()

  const all = terminal.all
  const close = () => view().terminal.close()
  const [store, setStore] = createStore({
    /** The window opens with a terminal in it, but only ever creates that one. */
    autoCreated: false,
    recovered: {} as Record<string, boolean>,
  })

  onCleanup(() => terminal.cancelFocus())

  /* An empty window is a dead end, so opening one starts a shell. */
  createEffect(() => {
    if (!terminal.ready() || all().length !== 0 || store.autoCreated) return
    terminal.new()
    setStore("autoCreated", true)
  })

  /* Closing the last tab closes the window with it, rather than leaving a card
     with nothing in it. */
  createEffect(
    on(
      () => all().length,
      (count, previous) => {
        if (previous === undefined || previous <= 0 || count !== 0) return
        close()
      },
    ),
  )

  createEffect(
    on(
      () => [terminal.active(), terminal.focusRequested(terminal.active())] as const,
      ([id, requested]) => {
        if (!id || !requested) return
        focusTerminalById(id)
      },
    ),
  )

  const label = (pty: LocalPTY) =>
    terminalTabLabel({
      title: pty.title,
      titleNumber: pty.titleNumber,
      t: language.t as (key: string, vars?: Record<string, string | number | boolean>) => string,
    })

  const active = createMemo(() => all().find((pty) => pty.id === terminal.active()))
  /* With one shell open its name is the window's name; with several the strip
     below carries the names, so the head goes back to the generic title. */
  const title = createMemo(() => {
    const current = active()
    if (all().length === 1 && current) return label(current)
    return language.t("terminal.title")
  })
  const newKeybind = createMemo(() => command.keybindParts("terminal.new"))
  const closeKeybind = createMemo(() => command.keybindParts("terminal.toggle"))

  /* A PTY the server no longer has is replaced by a fresh one under the same
     name, which is what makes the window survive a reload. */
  const recoveryKey = (pty: LocalPTY) => String(pty.titleNumber || pty.title || pty.id)
  const recover = (key: string, id: string, clone: (id: string) => Promise<void>) => {
    if (store.recovered[key]) return
    setStore("recovered", key, true)
    void clone(id)
  }
  const connected = (key: string, id: string, trim: (id: string) => void) => {
    setStore("recovered", key, false)
    trim(id)
  }

  return (
    <SessionWindow
      name="terminal"
      id="terminal-panel"
      label={language.t("terminal.title")}
      title={title()}
      actions={
        <>
          <TooltipV2
            placement="bottom"
            value={
              <>
                {language.t("command.terminal.new")}
                <Show when={newKeybind().length > 0}>
                  <KeybindV2 keys={newKeybind()} variant="neutral" />
                </Show>
              </>
            }
          >
            <SessionWindowAction
              label={language.t("command.terminal.new")}
              onClick={() => terminal.new({ focus: true })}
            >
              <Icon name="plus-small" size="small" />
            </SessionWindowAction>
          </TooltipV2>
          <TooltipV2
            placement="bottom"
            value={
              <>
                {language.t("ui.common.close")}
                <Show when={closeKeybind().length > 0}>
                  <KeybindV2 keys={closeKeybind()} variant="neutral" />
                </Show>
              </>
            }
          >
            <SessionWindowAction label={language.t("ui.common.close")} onClick={close}>
              <Icon name="close-small" size="small" />
            </SessionWindowAction>
          </TooltipV2>
        </>
      }
      strip={
        <Show when={all().length > 1}>
          <div data-slot="terminal-window-tabs" role="tablist" aria-label={language.t("terminal.title")}>
            <For each={all()}>
              {(pty) => (
                <div
                  data-slot="terminal-window-tab"
                  data-active={pty.id === terminal.active()}
                  role="tab"
                  aria-selected={pty.id === terminal.active()}
                  onClick={() => {
                    terminal.open(pty.id)
                    terminal.requestFocus(pty.id)
                  }}
                >
                  <span data-slot="terminal-window-tab-label">{label(pty)}</span>
                  <button
                    type="button"
                    data-slot="terminal-window-tab-close"
                    aria-label={language.t("terminal.close")}
                    onClick={(event) => {
                      event.stopPropagation()
                      void terminal.close(pty.id)
                    }}
                  >
                    <Icon name="close-small" size="small" />
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>
      }
    >
      <Show
        when={terminal.ready()}
        fallback={<div data-slot="terminal-window-loading">{language.t("terminal.loading")}</div>}
      >
        <Show when={terminal.active()} keyed>
          {(id) => {
            const ops = terminal.bind()
            return (
              <Show when={all().find((pty) => pty.id === id)}>
                {(pty) => (
                  <div id={`terminal-wrapper-${id}`} data-slot="terminal-window-surface">
                    <Terminal
                      pty={pty()}
                      autoFocus={terminal.focusRequested(id)}
                      onAutoFocus={() => terminal.consumeFocus(id)}
                      class="!px-[14px]"
                      onConnect={() => connected(recoveryKey(pty()), id, ops.trim)}
                      onCleanup={ops.update}
                      onConnectError={() => recover(recoveryKey(pty()), id, ops.clone)}
                    />
                  </div>
                )}
              </Show>
            )
          }}
        </Show>
      </Show>
    </SessionWindow>
  )
}
