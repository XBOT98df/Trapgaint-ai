import { createUniqueId, type ComponentProps } from "solid-js"
import { Logo } from "@trapgaint-ai/ui/logo"

export type AppLogoStyle = "chatgpt" | "classic" | "minimal" | "cyber"

const LOGO_STORAGE_KEY = "trapgaint-logo-style"

export function getAppLogoStyle(): AppLogoStyle {
  if (typeof localStorage === "undefined") return "classic"
  const stored = localStorage.getItem(LOGO_STORAGE_KEY)
  if (stored === "chatgpt" || stored === "classic" || stored === "minimal" || stored === "cyber") {
    return stored
  }
  return "classic"
}

export function setAppLogoStyle(style: AppLogoStyle) {
  if (typeof localStorage === "undefined") return
  localStorage.setItem(LOGO_STORAGE_KEY, style)
  window.dispatchEvent(new CustomEvent("trapgaint-logo-changed", { detail: style }))
}

/**
 * ChatGPT-style iconic spiral geometry mark
 */
export function LogoChatGPT(props: Pick<ComponentProps<"svg">, "class">) {
  const id1 = createUniqueId()
  const id2 = createUniqueId()
  const d =
    "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813v6.7227zm1.145 1.0792l3.052-1.7562 3.052 1.7562v3.5124l-3.052 1.7562-3.052-1.7562z"

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <defs>
        <linearGradient id={id1} x1="4.929" x2="19.071" y1="4.929" y2="19.071" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id2} x1="4.929" x2="19.071" y1="4.929" y2="19.071" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
          <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id1})`} d={d} />
      <path fill="none" stroke={`url(#${id2})`} stroke-width="0.3" stroke-linejoin="round" d={d} />
    </svg>
  )
}

/**
 * TrapGaint classic folded origami geometry mark
 */
export function LogoClassic(props: Pick<ComponentProps<"svg">, "class">) {
  return <Logo class={props.class} />
}

/**
 * Modern minimal concentric rings mark
 */
export function LogoMinimal(props: Pick<ComponentProps<"svg">, "class">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <circle cx="12" cy="12" r="9" stroke-dasharray="3 3" />
      <circle cx="12" cy="12" r="5" fill="currentColor" />
    </svg>
  )
}

/**
 * Futuristic cyber hexagon mark
 */
export function LogoCyber(props: Pick<ComponentProps<"svg">, "class">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <polygon points="12 2 21.5 7.5 21.5 16.5 12 22 2.5 16.5 2.5 7.5 12 2" fill="currentColor" fill-opacity="0.15" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <line x1="12" y1="2" x2="12" y2="7" />
      <line x1="12" y1="17" x2="12" y2="22" />
    </svg>
  )
}
