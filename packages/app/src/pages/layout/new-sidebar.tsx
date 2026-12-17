import { WorkbenchIcon } from "@/components/workbench-icon"
import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { ProgressCircle } from "@trapgaint-ai/ui/progress-circle"
import { Spinner } from "@trapgaint-ai/ui/spinner"
import { Typewriter } from "@trapgaint-ai/ui/typewriter"
import { createMemo, For, Show } from "solid-js"
import { useLocation, useNavigate, useParams } from "@solidjs/router"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useCommand } from "@/context/command"
import { useSettings } from "@/context/settings"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { createCompactionLabels } from "@/components/session/session-compaction-labels"
import { getCompactionUsage } from "@/components/session/session-compaction-metrics"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { pathKey } from "@/utils/path-key"
import { sessionTitle, withTimestampedFallback } from "@/utils/session-title"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { createSidebarHistory } from "./sidebar-history"

const SESSION_LIMIT = 12
const BRAND_NAME = "TrapGaint"

/* Claude Code's own sidebar palette, taken from the app's CDS tokens rather
   than eyeballed: the column sits a step *below* the page (gray-900 #0b0b0b
   under gray-880 #0f0f0f), its labels are the warm greys of the type ramp
   (secondary #a5a49a, muted #6d6b67) instead of cool white alpha, and every
   fill — hover, selection, hairline — is plain white at 10%. Nothing here
   colours a session row: its state is a shape now, not a hue, and the two
   status icons carry their own white-alpha gradients. */
const PALETTE = {
  "--cc-side-bg": "#0b0b0b",
  "--cc-hairline": "#ffffff1a",
  "--cc-fg": "#ffffff",
  "--cc-fg-2": "#f8fafc",
  "--cc-fg-3": "#94a3b8",
  "--cc-fill": "#ffffff1a",
}

/* One row grammar for the whole column: 30px tall, 12px label, 8px inset,
   7px radius — so nav and sessions read as one list. Below xl the column is a
   drawer on a phone, where 30px rows sit four to a thumb and the hover state that says
   which one is under the finger never arrives, so the rows grow and `active:` says it
   instead — a tap that changes nothing under the finger reads as a dead row, and picking
   a session is the one thing this list is for. */
const ROW =
  "flex items-center gap-2.5 min-h-[38px] xl:min-h-[30px] px-2 rounded-[7px] text-[12px] text-left transition-colors"
const ROW_IDLE =
  "text-[var(--cc-fg-2)] hover:bg-[var(--cc-fill)] hover:text-[var(--cc-fg)] active:bg-[var(--cc-fill)] active:text-[var(--cc-fg)]"
const ROW_ACTIVE = "bg-[var(--cc-fill)] text-[var(--cc-fg)] font-[500]"

/* One grammar for every icon control in the column, and two things it has to be below xl, where this
   is a drawer on a phone (pages/layout-new.tsx). Bigger: 24px is a pointer's target and a third of a
   thumb's, and these sit in a row of each other, so a miss lands on the neighbour. Louder: `active:`
   repeats each hover state because a touchscreen never fires `hover:`, and a tap that changes nothing
   under the finger reads as a dead button — and muted grey on the near-black column is faint enough
   on a phone to read as no button at all, so --cc-fg-3 stays a desktop detail. */
const ICON_BUTTON =
  "w-9 h-9 xl:w-6 xl:h-6 shrink-0 flex items-center justify-center rounded-[7px] cursor-pointer transition-colors text-[var(--cc-fg-2)] xl:text-[var(--cc-fg-3)] hover:bg-[var(--cc-fill)] hover:text-[var(--cc-fg)] active:bg-[var(--cc-fill)] active:text-[var(--cc-fg)]"

/* The same control where it hangs off a project name: a step smaller, because it shares a 26px line
   with the name it belongs to. */
const ICON_BUTTON_SM =
  "w-8 h-8 xl:w-5 xl:h-5 shrink-0 flex items-center justify-center rounded-[5px] cursor-pointer transition-colors text-[var(--cc-fg-2)] xl:text-[var(--cc-fg-3)] hover:bg-[var(--cc-fill)] hover:text-[var(--cc-fg)] active:bg-[var(--cc-fill)] active:text-[var(--cc-fg)]"

export function NewSidebar() {
  const params = useParams<{ id?: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const command = useCommand()
  const dialog = useDialog()
  const settings = useSettings()
  const language = useLanguage()
  const layout = useLayout()
  const server = useServer()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const tabs = useTabs()
  const pickDirectory = useDirectoryPicker()

  /* Highlighting is derived from where the app actually is, never latched on click.
     A click-set signal got all four of these wrong: Home was unlit on load even
     though "/" was the route, it stayed lit after navigating to a session (two rows
     lit at once), it went stale when the route changed by any other means — a link,
     the back command, a tab restore — and "Customize" stayed lit forever, because it
     opens a dialog and is not somewhere the app can be.

     Labels are accessors so they re-read on a language change. Only Home has a key
     today; "Customize" below still needs one adding to every locale. */
  const mainNav = [
    {
      label: () => language.t("home.title"),
      active: () => location.pathname === "/",
      // Hidden explicitly because this is the one row that can be tapped from the route it goes to,
      // where the layout's own route-change dismiss (pages/layout-new.tsx) has nothing to react to.
      onSelect: () => {
        layout.mobileSidebar.hide()
        navigate("/")
      },
      icon: <WorkbenchIcon name="home" size={16} />,
    },
    {
      label: () => "Import Project",
      active: () => false,
      onSelect: () => {
        layout.mobileSidebar.hide()
        importProject()
      },
      icon: <WorkbenchIcon name="folder" size={16} />,
    },
    {
      label: () => "Customize",
      active: () => false,
      onSelect: () => openSettings(),
      icon: <WorkbenchIcon name="personalization" size={16} />,
    },
  ]

  const history = createSidebarHistory(SESSION_LIMIT)

  // Only sessions created after this sidebar mounted type their name in, so opening the
  // app never retypes the existing list. mountedAt is captured once at component init;
  // session.time.created is compared against it each time a row renders.
  //
  // A new session arrives with a placeholder name ("New session") and the server sends
  // the real name a moment later. Solid's For recreates the row when the session object
  // changes identity (TanStack Query always produces new objects on update), so
  // shouldType is called fresh for each new title — but only animates it once per value.
  //
  // Declared above the sessions memo on purpose: createMemo runs its body eagerly, so a
  // helper defined below it would still be in its TDZ on that first pass.
  const mountedAt = Date.now()
  const typedTitles = new Map<string, string>()
  const shouldType = (session: Session, title: string) => {
    if (session.time.created < mountedAt) return false
    if (typedTitles.get(session.id) === title) return false
    typedTitles.set(session.id, title)
    return true
  }
  // Rows come and go — the list is capped, sessions get deleted — and each one used to
  // leave its title behind forever, so a long-lived window grew a Map it never read again.
  const forgetTypedTitles = (live: Iterable<Session>) => {
    if (typedTitles.size === 0) return
    const ids = new Set<string>()
    for (const session of live) ids.add(session.id)
    for (const id of typedTitles.keys()) if (!ids.has(id)) typedTitles.delete(id)
  }

  const sessions = createMemo(() => {
    const list = history.sessions()
    forgetTypedTitles(list)
    return list
  })
  const isActive = (session: Session) => params.id === session.id
  const isWorking = (session: Session) => serverSync().session.data.session_working(session.id)

  /* Models are catalogued per directory, not globally — `hooks/use-providers.ts` resolves a
     project's catalogue from that directory's own provider query and does not fall back to the
     global list when the directory is known. So a row's model has to be looked up against its
     own project's catalogue; against the global one the lookup misses, `getCompactionUsage`
     returns undefined, and the row draws nothing.

     `peek(dir, { bootstrap: false })` and not `child(dir)`: a passive read must not initialize
     a directory (see the note in context/global-sync/child-store.ts), and drawing a ring is no
     reason to bootstrap every project in the list. A directory nothing has opened yet has an
     empty catalogue, hence the global fallback — which is what the child store itself does
     once its own query has come back empty. */
  const catalogueFor = (session: Session) => {
    const own = serverSync().peek(session.directory, { bootstrap: false })[0].provider.all
    return own.size > 0 ? own : serverSync().data.provider.all
  }

  /* How close a row's session is to being summarised automatically. Read from the message
     store rather than `session.tokens`: that field is a lifetime billing total, summed with
     `+=` on every step (packages/core/src/session/projector.ts), so on a long session it is
     several times the window and says nothing about how full the window currently is. The
     occupancy lives on the last billed assistant message, which is per-session message data.

     The sidebar's own feed — the session list plus session.updated events — carries only the
     summary, so this reads the shared message store instead. That store holds whichever
     sessions have actually been loaded: the open one, and the others the window has visited.
     A row with nothing loaded returns undefined and renders no ring, which is the right
     answer either way — fetching twelve transcripts to draw twelve rings is not what this
     column is for. */
  const compaction = (session: Session) =>
    getCompactionUsage({
      messages: serverSync().session.data.message[session.id],
      providers: catalogueFor(session),
      compaction: serverSync().data.config.compaction,
    })

  /* Intl rather than `${n}%`: the sign goes before the number in Turkish and Persian, and
     several locales use a different digit set. The reading itself carries one decimal, which
     is more precision than a tooltip on a 12px ring needs. The second line names the budget,
     and says when the window behind it was borrowed — see session-compaction-labels.ts. */
  const compactionLabels = createCompactionLabels(language)

  // Project order is open order and is never resorted, so anything that needs "the
  // project the user is working in" has to read the touched project instead of the first.
  const lastProjectDirectory = () => {
    const last = server.projects.last() ?? ""
    return layout.projects.list().find((project) => pathKey(project.worktree) === pathKey(last))?.worktree
  }

  const newSession = () => {
    const directory =
      sessions().find(isActive)?.directory ?? lastProjectDirectory() ?? layout.projects.list()[0]?.worktree
    if (!directory) {
      openSystemChat()
      return
    }
    history.newDraft(directory)
  }

  const importProject = () => {
    const conn = server.current
    if (!conn) return
    layout.mobileSidebar.hide()
    pickDirectory({
      server: conn,
      title: language.t("command.project.open"),
      multiple: true,
      onSelect: (result) => {
        if (!result) return
        const dirs = Array.isArray(result) ? result : [result]
        for (const directory of dirs) {
          layout.projects.open(directory)
        }
        if (dirs[0]) {
          history.newDraft(dirs[0])
        }
      },
    })
  }

  // Completely removes the project from the app: closes tabs, removes from layout,
  // deletes all associated sessions on the server, and navigates home if active.
  const deletingProjects = new Set<string>()
  const deleteProject = async (directory: string) => {
    const key = pathKey(directory)
    if (deletingProjects.has(key)) return
    deletingProjects.add(key)

    const group = history.groups().get(key)
    const projects = layout.projects.list()
    const project = projects.find((p) => pathKey(p.worktree) === key)
    const allDirs = [directory, ...(project?.sandboxes ?? [])]
    const dirKeys = new Set(allDirs.map(pathKey))

    // 1. Immediately remove project from layout
    layout.projects.close(directory)

    // 2. Remove draft tabs for this directory/project
    for (let i = tabs.store.length - 1; i >= 0; i--) {
      const tab = tabs.store[i]
      if (
        tab &&
        tab.type === "draft" &&
        (dirKeys.has(pathKey(tab.directory)) || (tab.worktree && dirKeys.has(pathKey(tab.worktree))))
      ) {
        tabs.removeTab(i)
      }
    }

    // 3. Collect all session IDs belonging to this project
    const sessionIDSet = new Set<string>()
    for (const session of group?.sessions ?? []) {
      sessionIDSet.add(session.id)
    }
    for (const session of history.all()) {
      if (dirKeys.has(pathKey(session.directory))) {
        sessionIDSet.add(session.id)
      }
    }
    // Fetch any additional sessions for these directories directly from the server API
    const sdk = serverSDK()
    for (const dir of allDirs) {
      const res = await sdk.api.session.list({ directory: dir }).catch(() => undefined)
      if (res && Array.isArray(res.data)) {
        for (const item of res.data) {
          if (item.id) sessionIDSet.add(item.id)
        }
      }
    }

    const sessionIDs = [...sessionIDSet]

    // 4. Close session tabs for all deleted sessions
    if (sessionIDs.length > 0) {
      tabs.removeSessions({ server: server.key, directory: allDirs[0] ?? directory, sessionIDs })
    }

    // 5. Navigate to home if currently viewing one of the deleted sessions
    if (params.id && sessionIDs.includes(params.id)) {
      navigate("/")
    }

    // 6. Delete all sessions on the server
    if (sessionIDs.length > 0) {
      await Promise.allSettled(sessionIDs.map((sessionID) => sdk.api.session.remove({ sessionID })))
    }

    // 7. Refetch session queries to ensure UI is in sync
    history.index.refetch()
    history.events.refetch()
    deletingProjects.delete(key)
  }

  const openSystemChat = () => {
    const directory = ServerConnection.defaultDirectory(server.current) ?? SYSTEM_WORKSPACE
    layout.projects.open(directory)
    void tabs.newDraft({ server: server.key, directory })
  }

  const openSettings = () => {
    const module = settings.general.newLayoutDesigns()
      ? import("@/components/settings-v2")
      : import("@/components/dialog-settings")
    void module.then((x) => {
      void dialog.show(() => <x.DialogSettings />)
    })
  }

  return (
    <div
      data-component="sidebar"
      /* 258px docked at xl, and at most half the screen wherever this is a drawer over the page
         (pages/layout-new.tsx switches at the same 1280px). A drawer that takes two thirds of a
         390px phone leaves a sliver of session behind it — too little to recognise, and too little
         to aim a dismissing tap at. `min()` is what keeps the cap from touching anything roomier:
         above 516px of viewport the 258px column is already the smaller of the two. */
      class="w-[min(258px,50vw)] xl:w-[258px] h-full flex flex-col shrink-0 overflow-hidden bg-[var(--cc-side-bg)] border-r border-[var(--cc-hairline)]"
      style={{ ...PALETTE, padding: "12px 8px 10px" }}
    >
      {/* Four controls on a phone — close, back, forward, new chat — and three at xl, where the page
          is not covered and needs no way out.

          justify-end rather than justify-between against an empty spacer div, which is
          what used to hold the chevrons over to the right. The close button below xl carries
          me-auto for the same reason: display:none at xl would turn justify-between back into
          justify-start and walk the chevrons across the header. */}
      <div class="flex items-center justify-end mb-3">
        {/* Below xl the column is a drawer over the page, and the titlebar's menu button is behind
            it — so the way out has to be in here. */}
        <button
          type="button"
          class={`xl:hidden me-auto ${ICON_BUTTON}`}
          aria-label={language.t("common.close")}
          title={language.t("common.close")}
          onClick={() => layout.mobileSidebar.hide()}
        >
          <WorkbenchIcon name="close" size={14} />
        </button>
        <div class="flex items-center gap-1">
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("common.goBack")}
            title={language.t("common.goBack")}
            onClick={() => command.trigger("common.goBack")}
          >
            <WorkbenchIcon name="back" size={14} />
          </button>
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("common.goForward")}
            title={language.t("common.goForward")}
            onClick={() => command.trigger("common.goForward")}
          >
            <WorkbenchIcon name="right" size={14} />
          </button>
          {/* The one thing a phone comes to this drawer to do that is not navigation. It sits with the
              chevrons rather than in the sessions line below because the header is what a thumb can
              reach without scrolling, and it is the same action either one runs. */}
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("command.session.new")}
            title={language.t("command.session.new")}
            onClick={newSession}
          >
            <WorkbenchIcon name="add" size={16} />
          </button>
        </div>
      </div>

      <nav class="flex flex-col gap-px mb-2">
        <For each={mainNav}>
          {(item) => (
            <button
              type="button"
              class={`${ROW} text-[var(--cc-fg)] ${item.active() ? "bg-[var(--cc-fill)] font-[500]" : "hover:bg-[var(--cc-fill)] active:bg-[var(--cc-fill)]"}`}
              aria-current={item.active() ? "page" : undefined}
              onClick={item.onSelect}
            >
              <div class="w-4 h-4 flex items-center justify-center shrink-0">{item.icon}</div>
              {item.label()}
            </button>
          )}
        </For>
      </nav>

      {/* overscroll-contain stops a flick that runs out of sessions from carrying on into the page
          behind the drawer, which on Android is what turns into a pull-to-refresh or a rubber-band
          of the whole shell. */}
      <nav class="flex flex-col gap-px flex-1 overflow-y-auto overscroll-contain min-h-0 pb-3 no-scrollbar scroll-fade">
        <Show
          when={!history.index.isLoading}
          fallback={<Spinner class="size-[15px] mx-2 my-1.5 text-[var(--cc-fg-3)]" />}
        >
          <For each={history.keys()}>
            {(key) => {
              const entry = createMemo(() => history.groups().get(key))
              return (
                <Show when={entry()}>
                  {(group) => (
                    /* A project reads as Claude Code's group: an 11px muted name on a
                       26px line, its tools appearing only while the pointer is in the
                       group, then its sessions stacked tight underneath. */
                    <div class="group flex flex-col gap-px pb-3.5">
                      <div class="flex items-center gap-1 min-h-[26px] pl-2 pr-1">
                        <span
                          class="flex-1 min-w-0 text-[11px] text-[var(--cc-fg-3)] truncate"
                          title={group().directory}
                        >
                          {group().name}
                        </span>
                        {/* Appearing on hover is a pointer's idiom and, below xl, a way of never
                            appearing at all: a touchscreen has no hover to reveal them with, so on a
                            phone a project's own two controls are simply there. */}
                        <div class="flex items-center gap-0.5 shrink-0 transition-opacity xl:opacity-0 xl:group-hover:opacity-100 xl:group-focus-within:opacity-100">
                          <button
                            type="button"
                            class={ICON_BUTTON_SM}
                            aria-label={language.t("common.delete")}
                            title={language.t("common.delete")}
                            onClick={(e) => {
                              e.stopPropagation()
                              void deleteProject(group().directory)
                            }}
                          >
                            <div class="w-3.5 h-3.5">
                              <WorkbenchIcon name="trash" size={14} />
                            </div>
                          </button>
                          <button
                            type="button"
                            class={ICON_BUTTON_SM}
                            aria-label={language.t("command.session.new")}
                            title={language.t("command.session.new")}
                            onClick={() => history.newDraft(group().directory)}
                          >
                            <WorkbenchIcon name="add" size={14} />
                          </button>
                        </div>
                      </div>
                      <For each={group().sessions}>
                        {(session) => {
                          const title = sessionTitle(withTimestampedFallback(session)) ?? ""
                          const animate = shouldType(session, title)
                          const usage = createMemo(() => compaction(session))
                          return (
                            <button
                              type="button"
                              data-action="sidebar-session"
                              data-session-id={session.id}
                              class={`${ROW} ${isActive(session) ? ROW_ACTIVE : ROW_IDLE}`}
                              aria-current={isActive(session) ? "page" : undefined}
                              title={title}
                              onClick={() => history.open(session)}
                            >
                              {/* Status icon: a badge with a check in it once the session is
                                  done, an eight-spoke wheel that turns while it is working.
                                  Both are white-alpha gradients the file carries itself, so
                                  there is no palette token to keep in step, and both come in
                                  through <img> — inline, a dozen rows would each repeat the
                                  same gradient ids, and the working icon's own @keyframes
                                  would have to move into the app's stylesheet.

                                  14px rather than the old 8px dot: the artwork has an edge and
                                  a check to read. It also puts the title on the same left edge
                                  as the nav rows above, whose icons are 16px with no inset. */}
                              <img
                                src={isWorking(session) ? "/session-working.svg" : "/session-done.svg"}
                                alt=""
                                class="w-3.5 h-3.5 ml-0.5 shrink-0"
                              />
                              <Show when={animate} fallback={<span class="flex-1 min-w-0 truncate">{title}</span>}>
                                <Typewriter as="span" class="flex-1 min-w-0 truncate" text={title} />
                              </Show>
                              {/* Context meter: how much of the room this session has before the
                                  runtime summarises it by itself. Only rendered when there is a
                                  real reading — see `compaction` above — so the column never shows
                                  a row of empty rings that all look like a session with room to
                                  spare.

                                  12px against the row's 14px status icon, its own element rather
                                  than part of the label so the title keeps truncating into it.
                                  `title` on the wrapper deliberately shadows the row's own tooltip:
                                  hovering the ring should say what the ring means. A native title
                                  is all a row inside a <button> can carry, and a newline is all it
                                  can do for the second line — which is worth having anyway, because
                                  the percentage does not always divide by a window this session's
                                  own provider published. */}
                              <Show when={usage()}>
                                {(reading) => {
                                  const labels = createMemo(() => compactionLabels(reading()))
                                  return (
                                    <span
                                      class="shrink-0 flex items-center"
                                      title={`${labels().used}\n${labels().budget}`}
                                      aria-label={`${labels().used} ${labels().budget}`}
                                    >
                                      <ProgressCircle
                                        size={12}
                                        strokeWidth={2}
                                        percentage={reading().percent}
                                        style={{
                                          /* Both strokes come off the row's own text colour rather
                                             than the palette's surfaces, so the ring brightens with
                                             the row on hover and on the active row without a second
                                             rule. The track cannot be --cc-fill: that is exactly what
                                             paints the active row and the hover state, so a ring at a
                                             low reading would disappear into the row under the
                                             pointer — the one row being looked at. */
                                          "--progress-circle-background":
                                            "color-mix(in srgb, currentColor 30%, transparent)",
                                          "--progress-circle-progress": "currentColor",
                                        }}
                                      />
                                    </span>
                                  )
                                }}
                              </Show>
                            </button>
                          )
                        }}
                      </For>
                    </div>
                  )}
                </Show>
              )
            }}
          </For>
        </Show>
      </nav>

      <div class="mt-auto pt-2 flex items-center justify-between px-1.5 shrink-0">
        <div class="flex items-center gap-2">
          <img src="/Trapgaint.svg" alt="" class="w-6 h-6 rounded-full shadow-sm" />
          <span class="text-[12px] text-[var(--cc-fg-2)]">{BRAND_NAME}</span>
        </div>
        <div class="flex gap-1">
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("sidebar.settings")}
            title={language.t("sidebar.settings")}
            onClick={openSettings}
          >
            <WorkbenchIcon name="settings" size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}
