import { Icon, type IconProps } from "@trapgaint-ai/ui/icon"
import {
  Toast,
  showToast as showLegacyToast,
  toaster as legacyToaster,
  type ToastOptions,
  type ToastVariant,
} from "@trapgaint-ai/ui/toast"
import { ToastV2, showToastV2, toasterV2 } from "@trapgaint-ai/ui/v2/toast-v2"

let v2: boolean | "workbench" = false

export function setV2Toast(value: boolean | "workbench") {
  v2 = value
}

export function ToastRegion(props: { v2: boolean | "workbench" }) {
  if (props.v2 === "workbench") return <ToastV2.Region class="wb-toasts" offset={16} gap={8} />
  if (props.v2) return <ToastV2.Region />
  return <Toast.Region />
}

export function showToast(options: ToastOptions | string) {
  if (!v2) return showLegacyToast(options)
  if (typeof options === "string") return showToastV2(options)

  return showToastV2({
    ...options,
    icon: resolveIcon(options.icon, options.variant),
    actions: options.actions?.map((action) => ({
      ...action,
      variant: action.onClick === "dismiss" ? "secondary" : "primary",
    })),
  })
}

// v1 and v2 ids come from separate registries, so dismissal has to use the same
// implementation that issued the id.
export function dismissToast(toastId: number) {
  if (!v2) return legacyToaster.dismiss(toastId)
  return toasterV2.dismiss(toastId)
}

function resolveIcon(icon: IconProps["name"] | undefined, variant: ToastVariant | undefined) {
  if (v2 === "workbench" && !icon) {
    if (variant === "error") return <span class="codicon codicon-error" aria-hidden="true" />
    if (variant === "success") return <span class="codicon codicon-pass" aria-hidden="true" />
  }
  const name = icon ?? (variant === "success" ? "check" : undefined)
  if (!name) return
  return <Icon name={name} />
}
