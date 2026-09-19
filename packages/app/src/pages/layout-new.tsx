import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  type ParentProps,
} from "solid-js"
import { createStore } from "solid-js/store"
import { useLocation } from "@solidjs/router"
import { createMediaQuery } from "@solid-primitives/media"
import { NewSidebar } from "./layout/new-sidebar"
import { DebugBar } from "@/components/debug-bar"
import { TabsInfoPopup } from "@/components/help-button"
import { ShellLoading } from "@/components/shell-loading"
import { Titlebar, type TitlebarUpdate } from "@/components/titlebar"
import { useLayout } from "@/context/layout"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useCommand } from "@/context/command"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import { dismissToast, setV2Toast, showToast, ToastRegion } from "@/utils/toast"

export default function NewLayout(props: ParentProps) {
  const platform = usePlatform()
  const layout = useLayout()
  const location = useLocation()
  const settings = useSettings()
  const language = useLanguage()
  const command = useCommand()
  const dialog = useDialog()
  const theme = useTheme()
  const isDark = createMemo(() => theme.mode() === "dark")
  const [state, setState] = createStore({ debugTools: true })

  createEffect(() => setV2Toast(true))
  createEffect(() => {
    const mode = isDark() ? "dark" : "light"
    document.documentElement.setAttribute("data-color-scheme", mode)
    document.body.removeAttribute("data-color-scheme")
    if (platform.platform !== "desktop") return
    void platform.setTitlebar?.({ mode, scheme: theme.colorScheme() })
  })

  /** A 258px column leaves a phone about a hundred pixels of session, so below xl the sidebar slides
   *  over the page instead of standing beside it — the same component, only somewhere else. The
   *  titlebar's menu button (components/titlebar.tsx, xl:hidden) has always toggled
   *  layout.mobileSidebar; nothing in this layout was listening to it, which is why it did nothing. */
  const wide = createMediaQuery("(min-width: 1280px)")
  const isDesktop = createMemo(() => platform.platform === "desktop" || wide())
  const [desktopClosed, setDesktopClosed] = createSignal(
    localStorage.getItem("trapgaint-desktop-sidebar-closed") === "true",
  )
  const isDesktopDocked = createMemo(() => isDesktop() && !desktopClosed())
  const opened = createMemo(() => !isDesktop() && layout.mobileSidebar.opened())

  const toggleSidebar = () => {
    if (isDesktop()) {
      setDesktopClosed((prev) => {
        const next = !prev
        localStorage.setItem("trapgaint-desktop-sidebar-closed", String(next))
        return next
      })
    } else {
      layout.mobileSidebar.toggle()
    }
  }

  const openSettings = () => {
    const module = settings.general.newLayoutDesigns()
      ? import("@/components/settings-v2")
      : import("@/components/dialog-settings")
    void module.then((x) => {
      void dialog.show(() => <x.DialogSettings />)
    })
  }

  command.register("layout-new", () => [
    {
      id: "sidebar.toggle",
      title: language.t("command.sidebar.toggle"),
      category: language.t("command.category.view"),
      keybind: "mod+b",
      onSelect: toggleSidebar,
    },
    {
      id: "settings.open",
      title: language.t("command.settings.open"),
      category: language.t("command.category.app"),
      keybind: "mod+,",
      onSelect: openSettings,
    },
  ])

  createEffect(() => {
    const side = isDesktopDocked() ? "258px" : "0px"
    document.documentElement.style.setProperty("--main-left", side)
    document.body.style.setProperty("--main-left", side)
    onCleanup(() => {
      document.documentElement.style.removeProperty("--main-left")
      document.body.style.removeProperty("--main-left")
    })
  })

  // Navigating dismisses it, so choosing a session leaves the session on screen rather than the
  // drawer on top of it. This runs on mount too: mobileSidebar.opened is part of the persisted
  // layout store, and a drawer left open is not what the app should come back to.
  createEffect(
    on(
      () => location.pathname,
      () => layout.mobileSidebar.hide(),
    ),
  )

  // Android's back gesture closes the drawer before it is allowed to mean navigation, which is what
  // every other app on the platform does. No other shell implements onSystemBack, so this is a no-op
  // on desktop and on the web.
  onCleanup(
    platform.onSystemBack?.(() => {
      if (!opened()) return false
      layout.mobileSidebar.hide()
      return true
    }) ?? (() => {}),
  )

  // Closed, the drawer stays in the DOM for its transition, so it is held out of the tab order and
  // out of what a screen reader walks until it is actually on screen.
  let drawer: HTMLDivElement | undefined
  createEffect(() => {
    if (!drawer) return
    if (isDesktopDocked() || opened()) drawer.removeAttribute("inert")
    else drawer.setAttribute("inert", "")
  })

  /* Drag to dismiss. A drawer that closes only by button, scrim tap or the system back gesture is a
     web page's drawer; the first thing a thumb tries on a phone is pushing it back off the edge it
     came from. So it follows the finger, and it commits on distance or on speed — a short flick
     closes it as well as a long push does.

     `touch-action: pan-y` on the drawer is what makes this cheap: the browser keeps the sessions
     list scrolling and hands the horizontal axis over without anything having to be cancelled —
     which a delegated touchmove listener could not do in any case, since Solid binds those to the
     document, where Chrome treats them as passive.

     The opening half of the gesture is deliberately not here: below Android 10's gesture
     navigation, a swipe in from the left edge is the system's own back, and an app that wants that
     for itself has to hand the platform exclusion rects to stop fighting it. */
  const [drag, setDrag] = createSignal<{ offset: number; progress: number }>()
  let gesture:
    | { id: number; x: number; y: number; time: number; sign: number; width: number; axis: "?" | "x" }
    | undefined

  const dragStart = (event: TouchEvent) => {
    const touch = event.touches.length === 1 ? event.touches[0] : undefined
    if (!touch || !drawer || wide() || !opened()) return
    gesture = {
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      time: event.timeStamp,
      // Closing means pushing the drawer off the edge it came from, and in RTL that is the other one.
      sign: getComputedStyle(drawer).direction === "rtl" ? 1 : -1,
      width: drawer.offsetWidth || 1,
      axis: "?",
    }
  }

  const dragMove = (event: TouchEvent) => {
    const active = gesture
    if (!active) return
    const touch = event.touches.length === 1 ? event.touches[0] : undefined
    if (!touch || touch.identifier !== active.id) return
    // Toward the closed edge is positive, whichever edge that turns out to be.
    const along = (touch.clientX - active.x) * active.sign
    const across = touch.clientY - active.y
    if (active.axis === "?") {
      if (Math.abs(along) < 6 && Math.abs(across) < 6) return
      // A gesture that starts vertically belongs to the list, and it keeps it: dropping it here
      // leaves the browser's own scroll running instead of competing with it.
      if (Math.abs(across) >= Math.abs(along)) {
        gesture = undefined
        return
      }
      // Measure from where the drag was recognised, so the slack spent deciding counts as neither
      // distance travelled nor time stood still.
      active.axis = "x"
      active.x = touch.clientX
      active.time = event.timeStamp
      return
    }
    const distance = Math.min(active.width, Math.max(0, along))
    setDrag({ offset: distance * active.sign, progress: distance / active.width })
  }

  const dragEnd = (event: TouchEvent) => {
    const active = gesture
    const moved = drag()
    // One flush for both, so the drawer transitions from where the finger left it straight to
    // wherever it is going, rather than through the open position on the way.
    batch(() => {
      gesture = undefined
      setDrag(undefined)
      if (!active || active.axis !== "x" || !moved) return
      // px/ms, and only ever toward the closed edge, since that is the only direction tracked.
      const velocity = Math.abs(moved.offset) / Math.max(1, event.timeStamp - active.time)
      if (moved.progress > 0.4 || velocity > 0.35) layout.mobileSidebar.hide()
    })
  }

  const drawerStyle = createMemo(() => {
    const moved = drag()
    return {
      "touch-action": wide() ? undefined : "pan-y",
      transform: moved ? `translateX(${moved.offset}px)` : undefined,
      transition: moved ? "none" : undefined,
    }
  })

  const scrimStyle = createMemo(() => {
    const moved = drag()
    return {
      background: "#00000080",
      opacity: moved ? `${1 - moved.progress}` : undefined,
      transition: moved ? "none" : undefined,
    }
  })

  const updateVersion = () => {
    return "1.0.8-demo"
  }
  const installUpdate = () => void platform.updater?.install()
  const update: TitlebarUpdate = {
    version: updateVersion,
    installing: () => platform.updater?.state().status === "installing",
    install: installUpdate,
  }

  return (
    <div
      // h-full + flex-1 rather than a height of its own: #root is `flex flex-col h-dvh` in all three
      // shells, so both resolve to exactly the screen. The 100vh that used to be here was taller than
      // that — by the safe-area padding below, and by the whole keyboard once one was open, which
      // pushed a phone's composer off the bottom of the screen.
      class="relative flex-1 min-h-0 min-w-0 h-full flex select-none [&_input]:select-text [&_textarea]:select-text [&_[contenteditable]]:select-text"
      style={{
        // A shell that has already padded #root for the system bars sets these to 0
        // (packages/mobile/src/styles.css); everywhere else they fall back to the insets themselves,
        // which is what this app's own web shell relies on — index.html sets viewport-fit=cover and
        // pads nothing.
        "padding-top": "var(--shell-inset-top, env(safe-area-inset-top, 0px))",
        "padding-bottom": "var(--shell-inset-bottom, env(safe-area-inset-bottom, 0px))",
        // Claude Code's page grey. The sidebar sits a step below it (#0b0b0b),
        // which is what makes the transcript read as the lit surface — pure
        // black here inverted that relationship.
        background: isDark() ? "#0f0f0f" : "#ffffff",
        "color-scheme": isDark() ? "dark" : "light",
        ...(isDark()
          ? {
              "--v2-background-bg-base": "#0f0f0f",
              "--v2-background-bg-deep": "#0b0b0b",
              "--v2-background-bg-layer-01": "#161616",
              "--v2-background-bg-layer-02": "#242424",
              "--v2-background-bg-layer-03": "#2e2e2e",
              "--v2-background-bg-layer-04": "#3a3a3a",
              "--v2-background-bg-inverse": "#fafafa",
              "--v2-background-bg-contrast": "#3a3a3a",
              "--v2-background-bg-button-neutral": "#ffffff0f",
              "--v2-text-text-base": "#fafafa",
              "--v2-text-text-muted": "#aeaeae",
              "--v2-text-text-faint": "#808080",
              "--v2-text-text-inverse": "#161616",
              "--v2-text-text-contrast": "#ffffff",
              "--v2-text-text-accent": "#a2bcff",
              "--v2-text-text-accent-hover": "#c3d4fd",
              "--v2-icon-icon-base": "#dbdbdb",
              "--v2-icon-icon-muted": "#808080",
              "--v2-icon-icon-inverse": "#161616",
              "--v2-icon-icon-contrast": "#fafafa",
              "--v2-icon-icon-accent": "#a2bcff",
              "--v2-icon-icon-accent-hover": "#c3d4fd",
              "--v2-border-border-muted": "#ffffff14",
              "--v2-border-border-base": "#ffffff1a",
              "--v2-border-border-strong": "#ffffff33",
              "--v2-border-border-inverse": "#fafafa",
              "--v2-border-border-focus": "#7698fd",
              "--v2-overlay-simple-overlay-hover": "#ffffff0f",
              "--v2-overlay-simple-overlay-pressed": "#ffffff1a",
              "--v2-overlay-simple-overlay-contrast-hover": "#0000003d",
              "--v2-overlay-simple-overlay-contrast-pressed": "#00000066",
              "--v2-overlay-simple-overlay-scrim": "#00000099",
            }
          : {
              "--v2-background-bg-base": "#ffffff",
              "--v2-background-bg-deep": "#fbfbfb",
              "--v2-background-bg-layer-01": "#f4f4f5",
              "--v2-background-bg-layer-02": "#e4e4e7",
              "--v2-background-bg-layer-03": "#d4d4d8",
              "--v2-background-bg-layer-04": "#a1a1aa",
              "--v2-background-bg-inverse": "#18181b",
              "--v2-background-bg-contrast": "#ffffff",
              "--v2-background-bg-button-neutral": "#0000000a",
              "--v2-text-text-base": "#111827",
              "--v2-text-text-muted": "#4b5563",
              "--v2-text-text-faint": "#9ca3af",
              "--v2-text-text-inverse": "#ffffff",
              "--v2-text-text-contrast": "#000000",
              "--v2-text-text-accent": "#2563eb",
              "--v2-text-text-accent-hover": "#1d4ed8",
              "--v2-icon-icon-base": "#4b5563",
              "--v2-icon-icon-muted": "#9ca3af",
              "--v2-icon-icon-inverse": "#ffffff",
              "--v2-icon-icon-contrast": "#111827",
              "--v2-icon-icon-accent": "#2563eb",
              "--v2-icon-icon-accent-hover": "#1d4ed8",
              "--v2-border-border-muted": "#0000000d",
              "--v2-border-border-base": "#00000014",
              "--v2-border-border-strong": "#00000024",
              "--v2-border-border-inverse": "#111827",
              "--v2-border-border-focus": "#2563eb",
              "--v2-overlay-simple-overlay-hover": "#0000000a",
              "--v2-overlay-simple-overlay-pressed": "#00000014",
              "--v2-overlay-simple-overlay-contrast-hover": "#ffffff29",
              "--v2-overlay-simple-overlay-contrast-pressed": "#ffffff47",
              "--v2-overlay-simple-overlay-scrim": "#00000040",
            }),
      }}
    >
      {/* Positioning lives inside the safe-area padding, so the drawer and its scrim stop at the
          system bars rather than sliding under them: an absolute child resolves against the padding
          box of its nearest positioned ancestor, and a fixed one would ignore this element entirely. */}
      <div class="relative flex-1 min-h-0 min-w-0 flex flex-row">
        <div
          data-slot="sidebar-wrapper"
          ref={(el) => {
            drawer = el
          }}
          aria-hidden={isDesktop() ? desktopClosed() : !opened()}
          classList={{
            "h-full shrink-0": true,
            "absolute inset-y-0 start-0 z-50 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none":
              !isDesktop(),
            hidden: isDesktop() && desktopClosed(),
            "translate-x-0": !isDesktop() && opened(),
            "ltr:-translate-x-full rtl:translate-x-full": !isDesktop() && !opened(),
          }}
          style={drawerStyle()}
          onTouchStart={dragStart}
          onTouchMove={dragMove}
          onTouchEnd={dragEnd}
          onTouchCancel={dragEnd}
        >
          <NewSidebar onToggle={toggleSidebar} />
        </div>
        {/* Tapping the page is the other half of the toggle, and the one a phone reaches for first.
            It stays mounted while closed so the fade runs both ways, and pointer-events-none is what
            keeps a transparent scrim from eating taps on the session behind it.

            The colour is inline for the same reason the two greys above are: this layout paints its
            own always-dark palette, and the theme's scrim token turns into a white veil in the light
            one (--v2-alpha-light-30, packages/ui/src/v2/styles/theme.css). Its opacity comes from
            the drag as well, so the page behind it is already showing through by the time the finger
            has decided. */}
        <Show when={!isDesktop()}>
          <div
            class="absolute inset-0 z-40 transition-opacity duration-200"
            style={scrimStyle()}
            classList={{ "opacity-100": opened(), "opacity-0 pointer-events-none": !opened() }}
            onClick={() => layout.mobileSidebar.hide()}
          />
        </Show>
        <main
          class="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col items-stretch contain-strict"
          style={{ background: isDark() ? "#0f0f0f" : "#ffffff" }}
        >
          <Titlebar
            sidebarDocked={isDesktopDocked()}
            onSidebarToggle={toggleSidebar}
            debugTools={
              import.meta.env.DEV
                ? { visible: state.debugTools, toggle: () => setState("debugTools", (value) => !value) }
                : undefined
            }
          />

          {/* Fallback rather than nothing, which is what this boundary used to render. Everything
              below it — the routed page, its header, its composer, the rail — is removed from the DOM
              for as long as anything inside suspends, and <main> paints its own near-black, so an
              empty boundary is a black screen with a titlebar on top of it and no way to tell that
              from a crash. Suspensions reaching this far are meant to be rare (a lazily imported
              route chunk); the ones that had no business reaching it are boundaried where they
              happen, in pages/session.tsx. ShellLoading waits before it draws, so the microtask-long
              ones still pass unseen. */}
          <Suspense fallback={<ShellLoading />}>{props.children}</Suspense>
        </main>
        {/* import.meta.env.DEV && state.debugTools && <DebugBar inline /> */}
        <TabsInfoPopup />
        <ToastRegion v2 />
      </div>
    </div>
  )
}

function UpdateAvailableToast(props: {
  version: string
  install: () => void
  language: ReturnType<typeof useLanguage>
}) {
  let toastId: number | undefined

  onMount(() => {
    toastId = showToast({
      persistent: true,
      icon: "download",
      title: props.language.t("toast.update.title"),
      description: props.language.t("toast.update.description", { version: props.version }),
      actions: [
        {
          label: props.language.t("toast.update.action.installRestart"),
          onClick: props.install,
        },
        {
          label: props.language.t("toast.update.action.notYet"),
          onClick: "dismiss",
        },
      ],
    })
  })

  onCleanup(() => {
    if (toastId === undefined) return
    dismissToast(toastId)
  })

  return null
}
