/**
 * The card the right-hand windows live in.
 *
 * Each of the titlebar rail icons opens one of these: a floating panel in the same
 * frame as the subagent window, with a head that carries its name and its own close
 * button (which is why the rail steps aside while one is open).
 *
 * The frame is deliberately thin — head, optional strip, body — so a window is just
 * its contents plus the two or three buttons it needs.
 */
import { Show, type JSX } from "solid-js"
import "./session-window.css"

export type SessionWindowProps = {
  /** Which window this is, for the few CSS rules that differ. */
  name: string
  /** Kept for the handful of places that still look a window up by id. */
  id?: string
  /** Names the region for assistive tech, and the head when no `title` is given. */
  label: string
  title?: JSX.Element
  actions?: JSX.Element
  /** Sits between head and body — the terminal's tab strip. */
  strip?: JSX.Element
  /**
   * Windows whose contents already start with a toolbar — the preview's address line —
   * turn the head off and put their own buttons in that row instead, so the card has one
   * bar rather than two.
   */
  head?: boolean
  children: JSX.Element
  "data-maximized"?: boolean | string
}

export function SessionWindow(props: SessionWindowProps) {
  return (
    <aside
      id={props.id}
      data-component="session-window"
      data-window={props.name}
      data-maximized={props["data-maximized"]}
      role="region"
      aria-label={props.label}
    >
      <Show when={props.head !== false}>
        <div data-slot="session-window-head">
          <span data-slot="session-window-title">{props.title ?? props.label}</span>
          <div data-slot="session-window-actions">{props.actions}</div>
        </div>
      </Show>
      {props.strip}
      <div data-slot="session-window-body">{props.children}</div>
    </aside>
  )
}

/** The head's buttons: square, quiet, and the same in every window. */
export function SessionWindowAction(props: { label: string; onClick: () => void; children: JSX.Element }) {
  return (
    <button type="button" data-slot="session-window-action" aria-label={props.label} onClick={() => props.onClick()}>
      {props.children}
    </button>
  )
}
