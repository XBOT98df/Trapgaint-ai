import { Dialog as Kobalte } from "@kobalte/core/dialog"
import { type ComponentProps, type JSXElement, type ParentProps, Show, children, splitProps } from "solid-js"
import { useI18n } from "../../context/i18n"
import "./dialog-v2.css"

export interface DialogProps extends ParentProps {
  size?: "normal" | "large" | "x-large"
  variant?: "default" | "settings"
  position?: "center" | "bottom"
  class?: ComponentProps<"div">["class"]
  containerClass?: ComponentProps<"div">["class"]
  classList?: ComponentProps<"div">["classList"]
  onCloseAutoFocus?: ComponentProps<typeof Kobalte.Content>["onCloseAutoFocus"]
  fit?: boolean
  fullscreen?: boolean
  /**
   * Below 768px, come up from the bottom edge and stay there: full width, square along the bottom,
   * and as tall as the screen allows. A centred card sized off `100vw` is a phone's whole screen with
   * a 16px frame around it — it reads as a broken page rather than as a dialog, and there is nowhere
   * left to tap to dismiss it. Nothing changes at 768px and above, so this is safe to opt into for
   * any dialog whose content is worth the whole screen.
   */
  sheet?: boolean
}

export interface DialogHeaderProps extends ParentProps {
  closeLabel?: string
  hideClose?: boolean
}

export interface DialogTitleGroupProps {
  title?: JSXElement
  description: JSXElement
}

export function DialogFooter(props: ParentProps) {
  return <div data-slot="dialog-footer">{props.children}</div>
}

export function DialogBody(props: ParentProps & { class?: ComponentProps<"div">["class"] }) {
  const [local] = splitProps(props, ["class", "children"])
  return (
    <div data-slot="dialog-body" class={local.class}>
      {local.children}
    </div>
  )
}

export function DialogTitle(props: ParentProps) {
  return <Kobalte.Title data-slot="dialog-header-title">{props.children}</Kobalte.Title>
}

export function DialogTitleGroup(props: DialogTitleGroupProps) {
  const title = children(() => props.title)
  const description = children(() => props.description)

  return (
    <div data-slot="dialog-title-group">
      <Show when={title()}>{(t) => <Kobalte.Title data-slot="dialog-title">{t()}</Kobalte.Title>}</Show>
      <Kobalte.Description data-slot="dialog-description">{description()}</Kobalte.Description>
    </div>
  )
}

export function DialogHeader(props: DialogHeaderProps) {
  const i18n = useI18n()
  const [local] = splitProps(props, ["closeLabel", "hideClose", "children"])
  const hideClose = () => local.hideClose === true

  return (
    <div data-slot="dialog-header" data-hide-close={hideClose() ? "" : undefined}>
      {local.children}
      {!hideClose() && (
        <Kobalte.CloseButton data-slot="dialog-close-button" aria-label={local.closeLabel ?? i18n.t("ui.common.close")}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <linearGradient id="76Ir0pq1txOljiSnZh8v0a_X3PpUHcCmmeD_gr1" x1="4.636" x2="19.364" y1="4.636" y2="19.364" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".6"></stop><stop offset="1" stop-color="#fff" stop-opacity=".3"></stop></linearGradient>
            <path fill="url(#76Ir0pq1txOljiSnZh8v0a_X3PpUHcCmmeD_gr1)" d="M14.828,12c2.401-2.401,4.476-4.476,4.536-4.536c0.781-0.781,0.781-2.047,0-2.828 c-0.781-0.781-2.047-0.781-2.828,0C16.339,4.832,13.805,7.367,12,9.172c-1.805-1.805-4.339-4.339-4.536-4.536 c-0.781-0.781-2.047-0.781-2.828,0c-0.781,0.781-0.781,2.047,0,2.828C4.832,7.661,7.367,10.195,9.172,12 c-1.805,1.805-4.339,4.339-4.536,4.536c-0.781,0.781-0.781,2.047,0,2.828c0.781,0.781,2.047,0.781,2.828,0 c0.059-0.059,2.135-2.135,4.536-4.536c1.805,1.805,4.339,4.339,4.536,4.536c0.781,0.781,2.047,0.781,2.828,0 c0.781-0.781,0.781-2.047,0-2.828C19.168,16.339,16.633,13.805,14.828,12z"></path>
            <linearGradient id="76Ir0pq1txOljiSnZh8v0b_X3PpUHcCmmeD_gr2" x1="4.05" x2="19.95" y1="12" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".6"></stop><stop offset=".493" stop-color="#fff" stop-opacity="0"></stop><stop offset=".997" stop-color="#fff" stop-opacity=".3"></stop></linearGradient>
            <path fill="url(#76Ir0pq1txOljiSnZh8v0b_X3PpUHcCmmeD_gr2)" d="M17.95,4.55 c0.401,0,0.777,0.156,1.061,0.439c0.283,0.283,0.439,0.66,0.439,1.061c0,0.401-0.156,0.777-0.439,1.061l-1.978,1.978l-2.557,2.557 L14.121,12l0.354,0.354l2.053,2.053l2.483,2.483c0.283,0.283,0.439,0.66,0.439,1.061c0,0.401-0.156,0.777-0.439,1.061 c-0.283,0.283-0.66,0.439-1.061,0.439c-0.401,0-0.777-0.156-1.061-0.439l-2.483-2.483l-2.053-2.053L12,14.121l-0.354,0.354 L7.111,19.01c-0.283,0.283-0.66,0.439-1.061,0.439c-0.401,0-0.777-0.156-1.061-0.439C4.706,18.727,4.55,18.35,4.55,17.95 c0-0.401,0.156-0.777,0.439-1.061l2.483-2.483l2.053-2.053L9.879,12l-0.354-0.354L4.99,7.111C4.706,6.828,4.55,6.451,4.55,6.05 c0-0.401,0.156-0.777,0.439-1.061C5.273,4.706,5.65,4.55,6.05,4.55c0.401,0,0.777,0.156,1.061,0.439l4.536,4.536L12,9.879 l0.354-0.354l4.536-4.536C17.172,4.706,17.549,4.55,17.95,4.55 M17.95,4.05c-0.512,0-1.024,0.195-1.414,0.586 C16.339,4.832,13.805,7.367,12,9.172c-1.805-1.805-4.339-4.339-4.536-4.536C7.074,4.246,6.562,4.05,6.05,4.05 c-0.512,0-1.024,0.195-1.414,0.586c-0.781,0.781-0.781,2.047,0,2.828C4.832,7.661,7.367,10.195,9.172,12 c-1.805,1.805-4.339,4.339-4.536,4.536c-0.781,0.781-0.781,2.047,0,2.828c0.781,0.781,2.047,0.781,2.828,0 c0.059-0.059,2.135-2.135,4.536-4.536c1.805,1.805,4.339,4.339,4.536,4.536c0.781,0.781,2.047,0.781,2.828,0 c0.781-0.781,0.781-2.047,0-2.828C19.168,16.339,16.633,13.805,14.828,12z"></path>
          </svg>
        </Kobalte.CloseButton>
      )}
    </div>
  )
}

export function Dialog(props: DialogProps) {
  const [local] = splitProps(props, [
    "size",
    "variant",
    "position",
    "class",
    "containerClass",
    "classList",
    "onCloseAutoFocus",
    "fit",
    "fullscreen",
    "sheet",
    "children",
  ])

  return (
    <div
      data-component="dialog-v2"
      data-variant={local.variant === "settings" ? "settings" : undefined}
      data-fit={local.fit ? true : undefined}
      data-fullscreen={(local.fullscreen ?? local.variant === "settings") ? "" : undefined}
      data-sheet={local.sheet ? true : undefined}
      data-size={local.size || "normal"}
      data-position={local.position || "center"}
    >
      <Kobalte.Content
        data-slot="dialog-container"
        class={local.containerClass}
        onCloseAutoFocus={local.onCloseAutoFocus}
        onOpenAutoFocus={(e) => {
          const target = e.currentTarget as HTMLElement | null
          const autofocusEl = target?.querySelector("[autofocus]") as HTMLElement | null
          if (autofocusEl) {
            e.preventDefault()
            autofocusEl.focus({ preventScroll: true })
          }
        }}
      >
        <div
          data-slot="dialog-content"
          classList={{
            ...local.classList,
            [local.class ?? ""]: !!local.class,
          }}
        >
          {local.children}
        </div>
      </Kobalte.Content>
    </div>
  )
}

export const DialogV2 = Dialog
