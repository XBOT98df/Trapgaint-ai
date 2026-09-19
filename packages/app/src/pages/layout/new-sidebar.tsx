import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { ProgressCircle } from "@trapgaint-ai/ui/progress-circle"
import { Spinner } from "@trapgaint-ai/ui/spinner"
import { Typewriter } from "@trapgaint-ai/ui/typewriter"
import { WordmarkV2 } from "@trapgaint-ai/ui/v2/wordmark-v2"
import { useQuery } from "@tanstack/solid-query"
import { createMemo, For, Show } from "solid-js"
import { useLocation, useNavigate, useParams } from "@solidjs/router"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useCommand } from "@/context/command"
import { useSettings } from "@/context/settings"
import { usePlatform } from "@/context/platform"
import {
  homeSessionEventsQuery,
  homeSessionIndexQuery,
  retainHomeSessions,
} from "@/context/global-sync/home-session-index"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { createCompactionLabels } from "@/components/session/session-compaction-labels"
import { getCompactionUsage } from "@/components/session/session-compaction-metrics"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { SidebarToggleIcon } from "@/components/sidebar-toggle-icon"
import { pathKey } from "@/utils/path-key"
import { sessionTitle, withTimestampedFallback } from "@/utils/session-title"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import { compareSessionTime, displayName } from "./helpers"

const SESSION_LIMIT = 12
const BRAND_NAME = "TrapGaint"

const DARK_PALETTE = {
  "--cc-side-bg": "#0b0b0b",
  "--cc-hairline": "#ffffff1a",
  "--cc-fg": "#ffffff",
  "--cc-fg-2": "#f8fafc",
  "--cc-fg-3": "#94a3b8",
  "--cc-fill": "#ffffff1a",
}

const LIGHT_PALETTE = {
  "--cc-side-bg": "#fbfbfb",
  "--cc-hairline": "#00000014",
  "--cc-fg": "#111827",
  "--cc-fg-2": "#374151",
  "--cc-fg-3": "#6b7280",
  "--cc-fill": "#0000000d",
}
const PALETTE = DARK_PALETTE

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

export function NewSidebar(props?: { onToggle?: () => void }) {
  const params = useParams<{ id?: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const command = useCommand()
  const dialog = useDialog()
  const settings = useSettings()
  const platform = usePlatform()
  const language = useLanguage()
  const layout = useLayout()
  const server = useServer()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const tabs = useTabs()
  const pickDirectory = useDirectoryPicker()
  const theme = useTheme()
  const isDark = createMemo(() => theme.mode() === "dark")
  const palette = createMemo(() => (isDark() ? DARK_PALETTE : LIGHT_PALETTE))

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
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          x="0px"
          y="0px"
          width="100%"
          height="100%"
          viewBox="0 0 24 24"
        >
          <linearGradient id="XCiPhL5JBCJk8Sn7Ta5Cva_9jTPXSwR2tn6_gr1" x1="4.216" x2="19.783" y1="4.892" y2="20.459" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="1"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".8"></stop></linearGradient><path fill="url(#XCiPhL5JBCJk8Sn7Ta5Cva_9jTPXSwR2tn6_gr1)" d="M21.228,6.418l-6.839-3.8c-1.496-0.831-3.282-0.832-4.778,0l-6.839,3.8 c-0.725,0.403-0.985,1.316-0.583,2.04c0.185,0.332,0.478,0.561,0.81,0.679V18c0,1.657,1.343,3,3,3h12c1.657,0,3-1.343,3-3V9.133 c0.332-0.118,0.627-0.342,0.812-0.674C22.213,7.733,21.952,6.82,21.228,6.418z"></path><linearGradient id="XCiPhL5JBCJk8Sn7Ta5Cvb_9jTPXSwR2tn6_gr2" x1="4.216" x2="19.783" y1="4.892" y2="20.459" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="1"></stop><stop offset=".493" stop-color="currentColor" stop-opacity=".3"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".8"></stop></linearGradient><path fill="url(#XCiPhL5JBCJk8Sn7Ta5Cvb_9jTPXSwR2tn6_gr2)" d="M11.999,2.494 c0.744,0,1.487,0.194,2.147,0.561l6.839,3.8c0.482,0.268,0.656,0.878,0.389,1.36c-0.146,0.261-0.376,0.387-0.543,0.447 L20.499,8.78v0.353V18c0,1.379-1.122,2.5-2.5,2.5h-12c-1.379,0-2.5-1.121-2.5-2.5V9.137V8.784L3.167,8.666 c-0.165-0.059-0.392-0.185-0.54-0.451c-0.268-0.482-0.093-1.092,0.389-1.36l6.839-3.8C10.513,2.688,11.255,2.494,11.999,2.494 M11.999,1.994c-0.82,0-1.64,0.208-2.388,0.624l-6.839,3.8c-0.725,0.403-0.985,1.316-0.583,2.04 c0.185,0.332,0.478,0.561,0.81,0.679V18c0,1.657,1.343,3,3,3h12c1.657,0,3-1.343,3-3V9.133c0.332-0.118,0.627-0.342,0.812-0.674 c0.402-0.725,0.141-1.638-0.583-2.04l-6.839-3.8C13.641,2.202,12.82,1.994,11.999,1.994L11.999,1.994z"></path><g><linearGradient id="XCiPhL5JBCJk8Sn7Ta5Cvc_9jTPXSwR2tn6_gr3" x1="8.482" x2="15.517" y1="10.482" y2="17.517" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="1"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".85"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".9"></stop></linearGradient><path fill="url(#XCiPhL5JBCJk8Sn7Ta5Cvc_9jTPXSwR2tn6_gr3)" d="M16,14c0-0.38,0.171-0.719,0.44-0.946 c0.239-0.203,0.344-0.525,0.234-0.819c-0.194-0.513-0.469-0.986-0.81-1.402c-0.192-0.233-0.514-0.323-0.796-0.215 c-0.339,0.13-0.729,0.113-1.068-0.082c-0.34-0.196-0.55-0.528-0.605-0.888c-0.045-0.294-0.278-0.529-0.572-0.578 C12.556,9.024,12.281,9,12,9s-0.556,0.024-0.823,0.07c-0.294,0.049-0.527,0.284-0.572,0.578C10.55,10.008,10.34,10.34,10,10.536 c-0.339,0.195-0.729,0.212-1.067,0.082c-0.282-0.109-0.605-0.019-0.796,0.214c-0.342,0.417-0.617,0.89-0.811,1.403 c-0.11,0.293-0.005,0.616,0.234,0.819C7.829,13.281,8,13.62,8,14s-0.171,0.719-0.44,0.946c-0.239,0.203-0.344,0.526-0.234,0.819 c0.194,0.513,0.469,0.986,0.81,1.402C8.328,17.4,8.65,17.49,8.932,17.382c0.338-0.13,0.729-0.114,1.067,0.082 c0.34,0.196,0.55,0.528,0.605,0.887c0.045,0.294,0.278,0.529,0.571,0.579C11.444,18.976,11.719,19,12,19s0.556-0.024,0.823-0.07 c0.293-0.05,0.526-0.285,0.571-0.579C13.45,17.992,13.66,17.66,14,17.464c0.339-0.196,0.729-0.212,1.067-0.082 c0.282,0.109,0.604,0.019,0.796-0.215c0.342-0.417,0.617-0.889,0.81-1.402c0.111-0.294,0.006-0.616-0.234-0.819 C16.171,14.719,16,14.38,16,14z M12,16c-1.105,0-2-0.895-2-2c0-1.105,0.895-2,2-2s2,0.895,2,2C14,15.105,13.105,16,12,16z"></path></g>
        </svg>
      ),
    },
    {
      label: () => "Import Project",
      active: () => false,
      onSelect: () => {
        layout.mobileSidebar.hide()
        importProject()
      },
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          x="0px"
          y="0px"
          width="100%"
          height="100%"
          viewBox="0 0 24 24"
        >
          <linearGradient id="uM9GNKKeYxkDkUWyj9slva_iHTa5C9wd0Fi_gr1" x1="2.358" x2="19.849" y1="2.813" y2="20.303" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="1"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".8"></stop></linearGradient><path fill="url(#uM9GNKKeYxkDkUWyj9slva_iHTa5C9wd0Fi_gr1)" d="M22,8.504V8c0-1.657-1.343-3-3-3h-8l-0.544-1.632C10.184,2.551,9.419,2,8.558,2H4 C2.895,2,2,2.895,2,4v4.504c-0.714,0.538-1.126,1.444-0.965,2.407l1.097,6.582C2.373,18.94,3.624,20,5.091,20h13.818 c1.467,0,2.718-1.06,2.959-2.507l1.097-6.582C23.126,9.948,22.714,9.042,22,8.504z"></path><linearGradient id="uM9GNKKeYxkDkUWyj9slvb_iHTa5C9wd0Fi_gr2" x1="2.358" x2="19.849" y1="2.813" y2="20.303" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="1"></stop><stop offset=".493" stop-color="currentColor" stop-opacity=".3"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".8"></stop></linearGradient><path fill="url(#uM9GNKKeYxkDkUWyj9slvb_iHTa5C9wd0Fi_gr2)" d="M8.558,2.5 c0.647,0,1.219,0.412,1.423,1.026l0.544,1.632L10.64,5.5H11h8c1.379,0,2.5,1.121,2.5,2.5v0.504v0.249l0.199,0.15 c0.6,0.452,0.896,1.19,0.773,1.926l-1.097,6.582c-0.202,1.21-1.239,2.089-2.466,2.089H5.091c-1.227,0-2.264-0.879-2.466-2.089 l-1.097-6.582c-0.123-0.736,0.174-1.474,0.773-1.926L2.5,8.753V8.504V4c0-0.827,0.673-1.5,1.5-1.5H8.558 M8.558,2H4 C2.895,2,2,2.895,2,4v4.504c-0.714,0.538-1.126,1.444-0.965,2.407l1.097,6.582C2.373,18.94,3.624,20,5.091,20h13.818 c1.467,0,2.718-1.06,2.959-2.507l1.097-6.582C23.126,9.948,22.714,9.042,22,8.504V8c0-1.657-1.343-3-3-3h-8l-0.544-1.632 C10.184,2.551,9.419,2,8.558,2L8.558,2z"></path><linearGradient id="uM9GNKKeYxkDkUWyj9slvc_iHTa5C9wd0Fi_gr3" x1="4.771" x2="17.437" y1=".401" y2="13.067" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="1"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".85"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".9"></stop></linearGradient><path fill="url(#uM9GNKKeYxkDkUWyj9slvc_iHTa5C9wd0Fi_gr3)" d="M3.501,8h16.999	C21.068,8,21.584,8.19,22,8.504V8c0-1.657-1.343-3-3-3h-8l-0.544-1.632C10.184,2.551,9.419,2,8.558,2H4C2.895,2,2,2.895,2,4v4.504	C2.416,8.19,2.932,8,3.501,8z"></path>
        </svg>
      ),
    },
    {
      label: () => "Customize",
      active: () => false,
      onSelect: () => openCustomize(),
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          x="0px"
          y="0px"
          width="100%"
          height="100%"
          viewBox="0 0 24 24"
        >
          <linearGradient id="customizeIconGrad1" x1="5.742" x2="16.354" y1="7.646" y2="18.258" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#customizeIconGrad1)" d="M21.797,7.777c-0.172-0.718-1.079-0.959-1.601-0.437c-1.255,1.255-2.653,2.653-2.928,2.928 c-1.036,1.036-2.757,0.973-3.709-0.192c-0.828-1.012-0.651-2.52,0.274-3.445l2.826-2.826c0.522-0.522,0.282-1.43-0.436-1.602 c-1.046-0.251-2.177-0.281-3.349-0.027C9.963,2.808,7.643,5.192,7.122,8.125c-0.234,1.318-0.121,2.587,0.259,3.734l-4.392,4.379 c-1.318,1.318-1.318,3.455,0,4.773c1.318,1.318,3.455,1.318,4.773,0l4.398-4.385c1.142,0.375,2.404,0.484,3.714,0.251 c2.934-0.521,5.318-2.84,5.949-5.752C22.078,9.953,22.047,8.823,21.797,7.777z"></path><linearGradient id="customizeIconGrad2" x1="5.742" x2="16.354" y1="7.646" y2="18.258" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#customizeIconGrad2)" d="M14.5,2.5L14.5,2.5 c0.541,0,1.081,0.064,1.607,0.19c0.221,0.053,0.294,0.233,0.315,0.308c0.047,0.165,0.003,0.335-0.116,0.455l-2.826,2.826 c-1.133,1.133-1.268,2.94-0.307,4.115c0.576,0.704,1.424,1.107,2.328,1.107c0.801,0,1.555-0.312,2.121-0.879l0.565-0.565 l2.363-2.363c0.111-0.111,0.236-0.134,0.322-0.134c0.179,0,0.384,0.103,0.439,0.334c0.245,1.022,0.253,2.074,0.025,3.127 c-0.591,2.725-2.821,4.882-5.548,5.366c-0.427,0.076-0.859,0.114-1.284,0.114c-0.747,0-1.483-0.117-2.187-0.348l-0.292-0.096 l-0.217,0.217l-4.399,4.385C6.865,21.201,6.143,21.5,5.375,21.5c-0.768,0-1.49-0.299-2.033-0.842 C2.799,20.115,2.5,19.393,2.5,18.625c0-0.768,0.299-1.49,0.842-2.032l4.392-4.379l0.219-0.218l-0.097-0.293 C7.484,10.58,7.403,9.406,7.615,8.213c0.484-2.727,2.64-4.957,5.366-5.548C13.485,2.556,13.996,2.5,14.5,2.5 M14.5,2 c-0.53,0-1.073,0.057-1.626,0.176C9.963,2.808,7.643,5.192,7.122,8.125c-0.234,1.318-0.121,2.587,0.259,3.734l-4.392,4.379 c-1.318,1.318-1.318,3.455,0,4.773C3.648,21.67,4.511,22,5.375,22c0.864,0,1.727-0.33,2.387-0.989l4.398-4.385 C12.897,16.868,13.685,17,14.503,17c0.449,0,0.907-0.039,1.371-0.122c2.934-0.521,5.318-2.84,5.949-5.752 c0.254-1.172,0.224-2.303-0.027-3.349c-0.109-0.454-0.512-0.718-0.925-0.718c-0.24,0-0.484,0.089-0.676,0.281 c-1.255,1.255-2.653,2.653-2.928,2.928C16.78,10.756,16.14,11,15.5,11c-0.719,0-1.437-0.308-1.941-0.924 c-0.828-1.012-0.651-2.52,0.274-3.445l2.826-2.826c0.522-0.522,0.282-1.43-0.436-1.602C15.67,2.071,15.094,2,14.5,2L14.5,2z"></path><linearGradient id="customizeIconGrad3" x1="4.439" x2="6.561" y1="17.439" y2="19.561" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop></linearGradient><circle cx="5.5" cy="18.5" r="1.5" fill="url(#customizeIconGrad3)"></circle>
        </svg>
      ),
    },
  ]

  const ArchiveIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="100%" height="100%" viewBox="0 0 24 24">
      <linearGradient id="0QIfX6-6UyL3APjaNQfama_tbU4CnmK7Nbe_gr1" x1="4.478" x2="19.522" y1="3.108" y2="18.152" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#0QIfX6-6UyL3APjaNQfama_tbU4CnmK7Nbe_gr1)" d="M19,3H5C4.404,3,3.94,3.518,4.006,4.11L5.55,18l0.037,0.331C5.755,19.851,7.039,21,8.568,21 h6.864c1.529,0,2.813-1.149,2.982-2.669L18.45,18l1.543-13.89C20.06,3.518,19.596,3,19,3z"></path><linearGradient id="0QIfX6-6UyL3APjaNQfamb_tbU4CnmK7Nbe_gr2" x1="4.478" x2="19.522" y1="3.108" y2="18.152" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#0QIfX6-6UyL3APjaNQfamb_tbU4CnmK7Nbe_gr2)" d="M19,3.5c0.144,0,0.276,0.059,0.373,0.167 s0.14,0.245,0.124,0.389l-1.543,13.89l-0.037,0.331c-0.141,1.268-1.209,2.224-2.485,2.224H8.568c-1.276,0-2.344-0.956-2.485-2.224 l-0.037-0.331L4.503,4.055C4.487,3.912,4.531,3.774,4.628,3.667S4.856,3.5,5,3.5H19 M19,3H5C4.404,3,3.94,3.518,4.006,4.11L5.55,18 l0.037,0.331C5.755,19.851,7.039,21,8.568,21h6.864c1.529,0,2.813-1.149,2.982-2.669L18.45,18l1.543-13.89 C20.06,3.518,19.596,3,19,3L19,3z"></path><linearGradient id="0QIfX6-6UyL3APjaNQfamc_tbU4CnmK7Nbe_gr3" x1="9.079" x2="14.874" y1="9.921" y2="15.716" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop></linearGradient><path fill="url(#0QIfX6-6UyL3APjaNQfamc_tbU4CnmK7Nbe_gr3)" d="M8.547,15.095l-1.019-2.039	c-0.315-0.631-0.192-1.392,0.307-1.891l2.562-2.562c0.312-0.312,0.832-0.261,1.077,0.107l1.059,1.589	C12.825,10.737,13.316,11,13.842,11h1.85c0.559,0,0.892,0.623,0.582,1.088l-1.094,1.641C15.063,13.906,15,14.113,15,14.326V15.3	c0,0.386-0.313,0.7-0.7,0.7h-4.288C9.392,16,8.825,15.649,8.547,15.095z"></path><linearGradient id="0QIfX6-6UyL3APjaNQfamd_tbU4CnmK7Nbe_gr4" x1="13.457" x2="16.398" y1="5.781" y2="8.721" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop></linearGradient><path fill="url(#0QIfX6-6UyL3APjaNQfamd_tbU4CnmK7Nbe_gr4)" d="M12.883,7.325l0.697,1.046	C13.843,8.764,14.284,9,14.756,9h1.036c0.381,0,0.707-0.272,0.776-0.646l0.207-1.125C16.892,6.589,16.401,6,15.751,6h-2.159	C12.912,6,12.506,6.759,12.883,7.325z"></path>
    </svg>
  )

  const homeSessions = () => serverSync().homeSessions
  const sessionEvents = useQuery(() => homeSessionEventsQuery(homeSessions()))
  const sessionIndex = useQuery(() =>
    homeSessionIndexQuery(homeSessions(), (input, options) => serverSDK().client.v2.session.list(input, options)),
  )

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
    const list = retainHomeSessions(
      homeSessions().sessions(sessionIndex.data, sessionEvents.data),
      SESSION_LIMIT,
      Date.now(),
    ).sort(compareSessionTime)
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

  // Every opened project gets a group even when it has no sessions yet, otherwise
  // there would be no "+" to create its first one. Sessions belonging to a project
  // the user has not opened fall back to a group keyed by their own directory.
  //
  // Grouping is by directory, never by session.projectID: sibling folders inside one
  // repo share a project record, so an ID match would pile every folder's sessions
  // onto whichever of them happens to own that record.
  //
  // Archiving closes the project, but its sessions still exist on the server, so an
  // archived directory has to be filtered out by hand or the group would immediately
  // reappear as a session-derived one.
  const archived = createMemo(() => new Set(server.projects.recentlyClosed().map(pathKey)))
  const projectGroups = createMemo(() => {
    const projects = layout.projects.list()
    const byDirectory = new Map(
      projects.flatMap((project) => [
        [pathKey(project.worktree), project.worktree] as const,
        ...(project.sandboxes ?? []).map((sandbox) => [pathKey(sandbox), project.worktree] as const),
      ]),
    )
    const groups = new Map(
      projects.map((project) => [
        pathKey(project.worktree),
        { directory: project.worktree, name: displayName(project), sessions: [] as Session[] },
      ]),
    )
    sessions().forEach((session) => {
      const directory = byDirectory.get(pathKey(session.directory)) ?? session.directory
      const key = pathKey(directory)
      const existing = groups.get(key)
      if (!existing && archived().has(key)) return
      const group = existing ?? {
        directory,
        name: displayName({ worktree: directory }),
        sessions: [] as Session[],
      }
      if (group.sessions.length < SESSION_LIMIT) group.sessions.push(session)
      groups.set(key, group)
    })
    return [...groups.values()]
  })
  /* `projectGroups()` rebuilds its group objects on every recompute, and a session that is
     merely streaming updates recomputes it constantly. Solid's `For` keys by reference, so
     iterating those objects tore down and re-created every group — and with them every row,
     restarting each row's title typewriter. That is the sidebar flicker. Iterate the keys
     instead (primitives, so unchanged ones keep their nodes) and read each group through
     its own memo, which leaves the row list to diff on session identity as it should. */
  const projectGroupKeys = createMemo(() => projectGroups().map((group) => pathKey(group.directory)))
  const projectGroupByKey = createMemo(
    () => new Map(projectGroups().map((group) => [pathKey(group.directory), group] as const)),
  )

  const openSession = (session: Session) => {
    // Sessions can belong to a project the user has not opened yet, so adopt the
    // directory before the tab navigates into it.
    layout.projects.open(session.directory)
    server.projects.touch(session.directory)
    tabs.select(tabs.addSessionTab({ server: server.key, sessionId: session.id }))
  }

  // Project order is open order and is never resorted, so anything that needs "the
  // project the user is working in" has to read the touched project instead of the first.
  const lastProjectDirectory = () => {
    const last = server.projects.last() ?? ""
    return layout.projects.list().find((project) => pathKey(project.worktree) === pathKey(last))?.worktree
  }

  const newSession = () => {
    const directory =
      sessions().find(isActive)?.directory ?? lastProjectDirectory() ?? layout.projects.list()[0]?.worktree
    // With nothing open there is no project to start in, and returning here made the button dead on a
    // fresh install — the state a phone is in. The system workspace roots the draft at the filesystem
    // root instead, so the chat starts there and the agent can range over the machine until a project
    // is picked.
    if (!directory) {
      openSystemChat()
      return
    }
    layout.projects.open(directory)
    server.projects.touch(directory)
    void tabs.newDraft({ server: server.key, directory })
  }

  const newProjectSession = (directory: string) => {
    layout.projects.open(directory)
    // Records the pick so the home route and the header "+" both land in this project.
    server.projects.touch(directory)
    void tabs.newDraft({ server: server.key, directory })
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
          newProjectSession(dirs[0])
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

    const group = projectGroupByKey().get(key)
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
    for (const session of homeSessions().sessions(sessionIndex.data, sessionEvents.data)) {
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
    sessionIndex.refetch()
    sessionEvents.refetch()
    deletingProjects.delete(key)
  }

  // The unscoped chat: deliberately not tied to a project, it roots the draft at the
  // filesystem root so the agent can range over the whole machine. Reached only from
  // `newSession` now, as the fallback for a window with nothing open.
  const openSystemChat = () => {
    layout.projects.open(SYSTEM_WORKSPACE)
    void tabs.newDraft({ server: server.key, directory: SYSTEM_WORKSPACE })
  }

  const openCustomize = () => {
    void import("@/components/settings-v2").then((x) => {
      void dialog.show(() => <x.DialogSettings defaultValue="customization" />)
    })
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
      style={{ ...palette(), padding: "12px 8px 10px" }}
    >
      {/* Four controls on a phone — close, back, forward, new chat — and three at xl, where the page
          is not covered and needs no way out.
      {/* justify-end rather than justify-between against an empty spacer div, which is
          what used to hold the chevrons over to the right. */}
      <div class="flex items-center justify-end mb-3">
        <div class="flex items-center gap-1">
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("common.goBack")}
            title={language.t("common.goBack")}
            onClick={() => command.trigger("common.goBack")}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
              <linearGradient
                id="ZWK-hP2cO0OLODltPp_rza_Hikdi0Wl69Nt_gr1"
                x1="5.892"
                x2="20.303"
                y1="4.115"
                y2="18.525"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
              </linearGradient>
              <path
                fill="url(#ZWK-hP2cO0OLODltPp_rza_Hikdi0Wl69Nt_gr1)"
                d="M12,6H8V3.706c0-0.615-0.742-0.924-1.178-0.491L2.717,7.289c-0.395,0.391-0.395,1.03,0,1.421 l4.104,4.075C7.258,13.218,8,12.908,8,12.294V10h4c4.006,0,4.872,2.255,4.984,3.657C16.987,13.774,17,13.88,17,14 c0,1.753-1.786,3.951-2.415,4.586c-0.78,0.781-0.78,2.046,0,2.827C14.976,21.804,15.487,22,16,22c0.512,0,1.022-0.195,1.413-0.585 C17.78,21.049,21,17.726,21,14C21,10.31,18.643,6,12,6z"
              ></path>
              <linearGradient
                id="ZWK-hP2cO0OLODltPp_rzb_Hikdi0Wl69Nt_gr2"
                x1="2.421"
                x2="21"
                y1="12.507"
                y2="12.507"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                <stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop>
                <stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop>
              </linearGradient>
              <path
                fill="url(#ZWK-hP2cO0OLODltPp_rzb_Hikdi0Wl69Nt_gr2)"
                d="M7.303,3.513 c0.076,0,0.197,0.052,0.197,0.193V6v0.5H8h4c6.274,0,8.5,4.04,8.5,7.5c0,3.528-3.088,6.71-3.44,7.061 C16.776,21.344,16.4,21.5,16,21.5c-0.401,0-0.778-0.156-1.061-0.44c-0.584-0.584-0.584-1.535,0.002-2.122 c0.712-0.72,2.56-3.01,2.56-4.938c0-0.08-0.004-0.154-0.009-0.228l-0.008-0.155C17.384,12.379,16.651,9.5,12,9.5H8H7.5V10v2.294 c0,0.141-0.121,0.193-0.197,0.193c-0.049,0-0.091-0.019-0.13-0.056L3.069,8.355C2.974,8.261,2.921,8.134,2.921,8 S2.974,7.739,3.07,7.644L7.173,3.57C7.212,3.532,7.255,3.513,7.303,3.513L7.303,3.513 M7.303,3.013 c-0.169,0-0.341,0.062-0.482,0.202L2.717,7.289c-0.395,0.391-0.395,1.03,0,1.421l4.104,4.075c0.141,0.139,0.313,0.202,0.482,0.202 C7.659,12.987,8,12.711,8,12.294V10h4c4.006,0,4.872,2.255,4.984,3.657C16.987,13.774,17,13.88,17,14 c0,1.753-1.786,3.951-2.415,4.586c-0.78,0.781-0.78,2.046,0,2.827C14.976,21.804,15.487,22,16,22c0.512,0,1.022-0.195,1.413-0.585 C17.78,21.049,21,17.726,21,14c0-3.69-2.357-8-9-8H8V3.706C8,3.289,7.659,3.013,7.303,3.013L7.303,3.013z"
              ></path>
            </svg>
          </button>
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("common.goForward")}
            title={language.t("common.goForward")}
            onClick={() => command.trigger("common.goForward")}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
              <linearGradient id="oFVD-HUWm7uIWtbiQX8rda_OqnjhZMpz0Dy_gr1" x1="6.049" x2="14.788" y1="7.466" y2="16.205" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#oFVD-HUWm7uIWtbiQX8rda_OqnjhZMpz0Dy_gr1)" d="M21.283,8.289l-4.104-4.075C16.742,3.782,16,4.091,16,4.706V7H9c-3.314,0-6,2.686-6,6v5 c0,1.215,1.083,2.176,2.336,1.973C6.319,19.813,7,18.889,7,17.893V13c0-1.105,0.895-2,2-2h7v2.294c0,0.615,0.742,0.924,1.178,0.491 l4.104-4.075C21.678,9.319,21.678,8.681,21.283,8.289z"></path><linearGradient id="oFVD-HUWm7uIWtbiQX8rdb_OqnjhZMpz0Dy_gr2" x1="3" x2="21.579" y1="12.007" y2="12.007" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#oFVD-HUWm7uIWtbiQX8rdb_OqnjhZMpz0Dy_gr2)" d="M16.697,4.513 c0.049,0,0.091,0.019,0.13,0.056l4.105,4.075C21.026,8.739,21.079,8.866,21.079,9s-0.053,0.261-0.149,0.356l-4.104,4.074 c-0.039,0.038-0.081,0.057-0.13,0.057c-0.076,0-0.197-0.052-0.197-0.193V11v-0.5H16H9c-1.378,0-2.5,1.122-2.5,2.5v4.893 c0,0.789-0.535,1.471-1.244,1.586C5.169,19.493,5.084,19.5,5,19.5c-0.827,0-1.5-0.673-1.5-1.5v-5c0-3.033,2.467-5.5,5.5-5.5h7h0.5 V7V4.706C16.5,4.566,16.621,4.513,16.697,4.513 M16.697,4.013C16.341,4.013,16,4.289,16,4.706V7H9c-3.314,0-6,2.686-6,6v5 c0,1.104,0.896,2,2,2c0.11,0,0.222-0.009,0.336-0.027C6.319,19.813,7,18.889,7,17.893V13c0-1.105,0.895-2,2-2h7v2.294 c0,0.417,0.341,0.693,0.697,0.693c0.169,0,0.341-0.062,0.482-0.202l4.104-4.075c0.395-0.391,0.395-1.03,0-1.421l-4.104-4.075 C17.038,4.075,16.866,4.013,16.697,4.013L16.697,4.013z"></path>
            </svg>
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
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
            >
              <linearGradient id="6MaaktW5J3bAQChNQfReWa_1OvPrBUWbMke_gr1" x1="7.086" x2="16.914" y1="7.086" y2="16.914" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#6MaaktW5J3bAQChNQfReWa_1OvPrBUWbMke_gr1)" d="M19,10c-0.278,0-2.447,0-5,0c0-2.553,0-4.722,0-5c0-1.105-0.895-2-2-2s-2,0.895-2,2 c0,0.278,0,2.447,0,5c-2.553,0-4.722,0-5,0c-1.105,0-2,0.895-2,2c0,1.105,0.895,2,2,2c0.081,0,2.329,0,5,0c0,2.553,0,4.722,0,5 c0,1.105,0.895,2,2,2s2-0.895,2-2c0-0.278,0-2.447,0-5c2.671,0,4.919,0,5,0c1.105,0,2-0.895,2-2C21,10.895,20.105,10,19,10z"></path><linearGradient id="6MaaktW5J3bAQChNQfReWb_1OvPrBUWbMke_gr2" x1="3" x2="21" y1="12" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#6MaaktW5J3bAQChNQfReWb_1OvPrBUWbMke_gr2)" d="M12,3.5c0.827,0,1.5,0.673,1.5,1.5v5v0.5 H14h5c0.827,0,1.5,0.673,1.5,1.5s-0.673,1.5-1.5,1.5h-5h-0.5V14v5c0,0.827-0.673,1.5-1.5,1.5s-1.5-0.673-1.5-1.5v-5v-0.5H10H5 c-0.827,0-1.5-0.673-1.5-1.5s0.673-1.5,1.5-1.5h5h0.5V10V5C10.5,4.173,11.173,3.5,12,3.5 M12,3c-1.105,0-2,0.895-2,2 c0,0.278,0,2.447,0,5c-2.553,0-4.722,0-5,0c-1.105,0-2,0.895-2,2c0,1.105,0.895,2,2,2c0.081,0,2.329,0,5,0c0,2.553,0,4.722,0,5 c0,1.105,0.895,2,2,2s2-0.895,2-2c0-0.278,0-2.447,0-5c2.671,0,4.919,0,5,0c1.105,0,2-0.895,2-2c0-1.105-0.895-2-2-2 c-0.278,0-2.447,0-5,0c0-2.553,0-4.722,0-5C14,3.895,13.105,3,12,3L12,3z"></path>
            </svg>
          </button>
          <button
            type="button"
            class={`${ICON_BUTTON} [app-region:no-drag]`}
            style={{ "-webkit-app-region": "no-drag" }}
            aria-label={language.t("sidebar.menu.toggle")}
            aria-expanded={true}
            title={language.t("sidebar.menu.toggle")}
            onClick={() => (props?.onToggle ? props.onToggle() : layout.mobileSidebar.toggle())}
          >
            <SidebarToggleIcon size={14} />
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
          when={!sessionIndex.isLoading}
          fallback={<Spinner class="size-[15px] mx-2 my-1.5 text-[var(--cc-fg-3)]" />}
        >
          <For each={projectGroupKeys()}>
            {(key) => {
              const entry = createMemo(() => projectGroupByKey().get(key))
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
                              <ArchiveIcon />
                            </div>
                          </button>
                          <button
                            type="button"
                            class={ICON_BUTTON_SM}
                            aria-label={language.t("command.session.new")}
                            title={language.t("command.session.new")}
                            onClick={() => newProjectSession(group().directory)}
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                            >
                              <linearGradient id="6MaaktW5J3bAQChNQfReWa_1OvPrBUWbMke_gr1" x1="7.086" x2="16.914" y1="7.086" y2="16.914" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#6MaaktW5J3bAQChNQfReWa_1OvPrBUWbMke_gr1)" d="M19,10c-0.278,0-2.447,0-5,0c0-2.553,0-4.722,0-5c0-1.105-0.895-2-2-2s-2,0.895-2,2 c0,0.278,0,2.447,0,5c-2.553,0-4.722,0-5,0c-1.105,0-2,0.895-2,2c0,1.105,0.895,2,2,2c0.081,0,2.329,0,5,0c0,2.553,0,4.722,0,5 c0,1.105,0.895,2,2,2s2-0.895,2-2c0-0.278,0-2.447,0-5c2.671,0,4.919,0,5,0c1.105,0,2-0.895,2-2C21,10.895,20.105,10,19,10z"></path><linearGradient id="6MaaktW5J3bAQChNQfReWb_1OvPrBUWbMke_gr2" x1="3" x2="21" y1="12" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#6MaaktW5J3bAQChNQfReWb_1OvPrBUWbMke_gr2)" d="M12,3.5c0.827,0,1.5,0.673,1.5,1.5v5v0.5 H14h5c0.827,0,1.5,0.673,1.5,1.5s-0.673,1.5-1.5,1.5h-5h-0.5V14v5c0,0.827-0.673,1.5-1.5,1.5s-1.5-0.673-1.5-1.5v-5v-0.5H10H5 c-0.827,0-1.5-0.673-1.5-1.5s0.673-1.5,1.5-1.5h5h0.5V10V5C10.5,4.173,11.173,3.5,12,3.5 M12,3c-1.105,0-2,0.895-2,2 c0,0.278,0,2.447,0,5c-2.553,0-4.722,0-5,0c-1.105,0-2,0.895-2,2c0,1.105,0.895,2,2,2c0.081,0,2.329,0,5,0c0,2.553,0,4.722,0,5 c0,1.105,0.895,2,2,2s2-0.895,2-2c0-0.278,0-2.447,0-5c2.671,0,4.919,0,5,0c1.105,0,2-0.895,2-2c0-1.105-0.895-2-2-2 c-0.278,0-2.447,0-5,0c0-2.553,0-4.722,0-5C14,3.895,13.105,3,12,3L12,3z"></path>
                            </svg>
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
                              onClick={() => openSession(session)}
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
                                src={
                                  isDark()
                                    ? (isWorking(session) ? "/session-working.svg" : "/session-done.svg")
                                    : (isWorking(session) ? "/session-working-light.svg" : "/session-done-light.svg")
                                }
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
          <div class="w-6 h-6 rounded-md bg-[var(--cc-fill)] flex items-center justify-center p-1 text-[var(--cc-fg)] overflow-hidden shrink-0">
            <WordmarkV2 class="w-4 h-4 object-contain" />
          </div>
          <span class="text-[12px] text-[var(--cc-fg-2)]">{BRAND_NAME}</span>
        </div>
        <div class="flex gap-1 items-center">
          <Show when={platform.updater?.state()?.status === "ready" || platform.updater?.state()?.status === "installing"}>
            <button
              type="button"
              onClick={() => void platform.updater?.install()}
              class="group flex items-center h-6 bg-[#3b1212] text-[#ff8a8a] hover:bg-[#4d1818] transition-all duration-300 rounded-full border border-[#521c1c] mr-1 overflow-hidden px-1.5"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
                <Show
                  when={platform.updater?.state()?.status !== "installing"}
                  fallback={<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />}
                >
                  <path d="M12 5v14M19 12l-7 7-7-7" />
                </Show>
              </svg>
              <span class="text-[11px] font-medium whitespace-nowrap max-w-0 opacity-0 transition-all duration-300 group-hover:max-w-[50px] group-hover:opacity-100 group-hover:ml-1">
                {platform.updater?.state()?.status === "installing" ? "Installing" : "Update"}
              </span>
            </button>
          </Show>
          <button
            type="button"
            class={ICON_BUTTON}
            aria-label={language.t("sidebar.settings")}
            title={language.t("sidebar.settings")}
            onClick={openSettings}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
            >
              <linearGradient id="I82Xbiucyzjvuk-W0-cTma_TzmFKlMJTXIL_gr1" x1="4.964" x2="19.036" y1="4.964" y2="19.036" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#I82Xbiucyzjvuk-W0-cTma_TzmFKlMJTXIL_gr1)" d="M16,18.928c0.678-0.391,1.459-0.424,2.135-0.164c0.564,0.217,1.209,0.037,1.592-0.43 c0.683-0.833,1.234-1.778,1.621-2.805c0.221-0.587,0.012-1.232-0.467-1.638C20.342,13.437,20,12.761,20,12 c0-0.761,0.342-1.437,0.88-1.893c0.479-0.406,0.689-1.05,0.467-1.638c-0.387-1.026-0.937-1.972-1.621-2.805 c-0.383-0.467-1.028-0.647-1.592-0.43C17.459,5.496,16.678,5.463,16,5.072c-0.68-0.393-1.1-1.056-1.21-1.775 c-0.09-0.588-0.556-1.058-1.143-1.158C13.111,2.048,12.561,2,12,2s-1.111,0.048-1.647,0.139C9.766,2.239,9.301,2.709,9.21,3.297 C9.1,4.016,8.68,4.679,8,5.072C7.322,5.463,6.541,5.496,5.865,5.235c-0.564-0.217-1.209-0.037-1.592,0.43 C3.59,6.498,3.04,7.443,2.653,8.47C2.431,9.057,2.641,9.702,3.12,10.107C3.658,10.563,4,11.239,4,12 c0,0.761-0.342,1.437-0.88,1.893c-0.479,0.406-0.689,1.05-0.467,1.638c0.387,1.026,0.937,1.972,1.621,2.805 c0.383,0.467,1.028,0.647,1.592,0.43C6.541,18.504,7.322,18.537,8,18.928c0.68,0.393,1.1,1.056,1.21,1.775 c0.09,0.588,0.556,1.058,1.143,1.158C10.889,21.952,11.439,22,12,22s1.111-0.048,1.647-0.139c0.587-0.099,1.053-0.569,1.143-1.158 C14.9,19.984,15.32,19.321,16,18.928z"></path><linearGradient id="I82Xbiucyzjvuk-W0-cTmb_TzmFKlMJTXIL_gr2" x1="4.964" x2="19.036" y1="4.964" y2="19.036" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient><path fill="url(#I82Xbiucyzjvuk-W0-cTmb_TzmFKlMJTXIL_gr2)" d="M12,2.5c0.52,0,1.046,0.044,1.563,0.132 C13.937,2.695,14.238,3,14.296,3.373c0.138,0.901,0.669,1.678,1.454,2.132c0.452,0.261,0.965,0.399,1.484,0.399 c0.37,0,0.734-0.068,1.081-0.202c0.1-0.039,0.205-0.058,0.313-0.058c0.272,0,0.538,0.126,0.712,0.338 c0.657,0.801,1.175,1.697,1.539,2.664c0.14,0.371,0.013,0.795-0.323,1.08C19.885,10.294,19.5,11.123,19.5,12 s0.385,1.706,1.057,2.274c0.336,0.285,0.463,0.708,0.323,1.08c-0.365,0.967-0.883,1.863-1.539,2.664 c-0.174,0.212-0.44,0.338-0.712,0.338c-0.108,0-0.214-0.02-0.313-0.058c-0.347-0.134-0.711-0.202-1.081-0.202 c-0.519,0-1.032,0.138-1.484,0.399c-0.786,0.454-1.316,1.231-1.454,2.132c-0.057,0.373-0.358,0.677-0.732,0.741 C13.046,21.456,12.52,21.5,12,21.5s-1.046-0.044-1.563-0.132C10.063,21.305,9.762,21,9.704,20.627 c-0.138-0.901-0.669-1.678-1.454-2.132c-0.452-0.261-0.965-0.399-1.484-0.399c-0.37,0-0.734,0.068-1.081,0.202 c-0.1,0.039-0.205,0.058-0.313,0.058c-0.272,0-0.538-0.126-0.712-0.338c-0.657-0.801-1.175-1.697-1.539-2.664 c-0.14-0.371-0.013-0.795,0.323-1.08C4.115,13.706,4.5,12.877,4.5,12s-0.385-1.706-1.057-2.274 c-0.336-0.285-0.463-0.708-0.323-1.08C3.485,7.679,4.003,6.783,4.66,5.982C4.834,5.77,5.1,5.644,5.372,5.644 c0.108,0,0.214,0.02,0.313,0.058c0.347,0.134,0.711,0.202,1.081,0.202c0.519,0,1.032-0.138,1.484-0.399 c0.786-0.454,1.316-1.231,1.454-2.132C9.762,3,10.063,2.695,10.437,2.632C10.954,2.544,11.48,2.5,12,2.5 M12,2 c-0.561,0-1.111,0.048-1.647,0.139C9.766,2.239,9.301,2.709,9.21,3.297C9.1,4.016,8.68,4.679,8,5.072 C7.61,5.297,7.185,5.404,6.766,5.404c-0.309,0-0.614-0.058-0.901-0.168c-0.16-0.062-0.328-0.092-0.493-0.092 c-0.416,0-0.824,0.187-1.098,0.521C3.59,6.498,3.04,7.443,2.653,8.47C2.431,9.057,2.641,9.702,3.12,10.107 C3.658,10.563,4,11.239,4,12s-0.342,1.437-0.88,1.893c-0.479,0.406-0.689,1.05-0.467,1.638c0.387,1.026,0.937,1.972,1.621,2.805 c0.274,0.334,0.682,0.521,1.098,0.521c0.166,0,0.333-0.03,0.493-0.092c0.287-0.111,0.592-0.168,0.901-0.168 c0.419,0,0.844,0.107,1.234,0.332c0.68,0.393,1.1,1.056,1.21,1.775c0.09,0.588,0.556,1.058,1.143,1.158 C10.889,21.952,11.439,22,12,22s1.111-0.048,1.647-0.139c0.587-0.099,1.053-0.569,1.143-1.158c0.11-0.719,0.53-1.382,1.21-1.775 c0.39-0.225,0.815-0.332,1.234-0.332c0.309,0,0.614,0.058,0.901,0.168c0.16,0.062,0.328,0.092,0.493,0.092 c0.416,0,0.824-0.187,1.098-0.521c0.683-0.833,1.234-1.778,1.621-2.805c0.221-0.587,0.012-1.232-0.467-1.638 C20.342,13.437,20,12.761,20,12s0.342-1.437,0.88-1.893c0.479-0.406,0.689-1.05,0.467-1.638c-0.387-1.026-0.937-1.972-1.621-2.805 c-0.274-0.334-0.682-0.521-1.098-0.521c-0.166,0-0.333,0.03-0.493,0.092c-0.287,0.111-0.592,0.168-0.901,0.168 c-0.419,0-0.844-0.107-1.234-0.332c-0.68-0.393-1.1-1.056-1.21-1.775c-0.09-0.588-0.556-1.058-1.143-1.158 C13.111,2.048,12.561,2,12,2L12,2z"></path><linearGradient id="I82Xbiucyzjvuk-W0-cTmc_TzmFKlMJTXIL_gr3" x1="7.061" x2="10.101" y1="8.459" y2="11.5" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop></linearGradient><path fill="url(#I82Xbiucyzjvuk-W0-cTmc_TzmFKlMJTXIL_gr3)" d="M9.055,12.546C9.022,12.368,9,12.187,9,12 c0-1.304,0.837-2.403,2-2.816V6.09C8.163,6.567,6,9.028,6,12c0,0.736,0.139,1.438,0.381,2.089L9.055,12.546z"></path><linearGradient id="I82Xbiucyzjvuk-W0-cTmd_TzmFKlMJTXIL_gr4" x1="12.265" x2="18.574" y1="6.825" y2="13.134" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop></linearGradient><path fill="url(#I82Xbiucyzjvuk-W0-cTmd_TzmFKlMJTXIL_gr4)" d="M13,9.184c1.163,0.413,2,1.512,2,2.816 c0,0.187-0.022,0.368-0.055,0.546l2.674,1.544C17.861,13.438,18,12.736,18,12c0-2.972-2.163-5.433-5-5.91V9.184z"></path><linearGradient id="I82Xbiucyzjvuk-W0-cTme_TzmFKlMJTXIL_gr5" x1="9.679" x2="14.321" y1="13.522" y2="18.164" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop><stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop></linearGradient><path fill="url(#I82Xbiucyzjvuk-W0-cTme_TzmFKlMJTXIL_gr5)" d="M13.937,14.273 C13.413,14.72,12.743,15,12,15s-1.413-0.28-1.937-0.727l-2.686,1.551C8.477,17.153,10.14,18,12,18c1.86,0,3.523-0.847,4.623-2.176 L13.937,14.273z"></path>
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}
