import { Tabs as Kobalte } from "@kobalte/core/tabs"
import { Show, splitProps, type JSX } from "solid-js"
import type { ComponentProps, ParentProps, Component } from "solid-js"
import { useI18n } from "../../context/i18n"
import "./tabs-v2.css"

export interface TabsV2Props extends ComponentProps<typeof Kobalte> {
  variant?: "normal" | "pill" | "settings"
  orientation?: "horizontal" | "vertical"
}
export interface TabsV2ListProps extends ComponentProps<typeof Kobalte.List> {}
export interface TabsV2TriggerProps extends ComponentProps<typeof Kobalte.Trigger> {
  onMiddleClick?: () => void
  /** Optional subtext shown beside the primary content (muted style) */
  subtext?: JSX.Element | string
}
export interface TabsV2CloseButtonProps extends ComponentProps<"div"> {}
export interface TabsV2ContentProps extends ComponentProps<typeof Kobalte.Content> {}

function TabsV2Root(props: TabsV2Props) {
  const [split, rest] = splitProps(props, ["class", "classList", "variant", "orientation"])
  return (
    <Kobalte
      {...rest}
      orientation={split.orientation}
      data-component="tabs-v2"
      data-variant={split.variant || "normal"}
      data-orientation={split.orientation || "horizontal"}
      classList={{
        ...split.classList,
        [split.class ?? ""]: !!split.class,
      }}
    />
  )
}

function TabsV2List(props: TabsV2ListProps) {
  const [split, rest] = splitProps(props, ["class", "classList"])
  return (
    <Kobalte.List
      {...rest}
      data-slot="tabs-v2-list"
      classList={{
        ...split.classList,
        [split.class ?? ""]: !!split.class,
      }}
    />
  )
}

function TabsV2Trigger(props: ParentProps<TabsV2TriggerProps>) {
  const [split, rest] = splitProps(props, ["class", "classList", "children", "onMiddleClick", "subtext"])
  return (
    <div
      data-slot="tabs-v2-trigger-wrapper"
      data-value={props.value}
      classList={{
        ...split.classList,
        [split.class ?? ""]: !!split.class,
      }}
      onMouseDown={(e) => {
        if (e.button === 1 && split.onMiddleClick) {
          e.preventDefault()
        }
      }}
      onAuxClick={(e) => {
        if (e.button === 1 && split.onMiddleClick) {
          e.preventDefault()
          split.onMiddleClick()
        }
      }}
    >
      <Kobalte.Trigger {...rest} data-slot="tabs-v2-trigger" data-value={props.value}>
        <span class="inline-flex items-center gap-2" data-slot="tabs-v2-trigger-content">
          {split.children}
          <Show when={split.subtext}>
            {(subtext) => (
              <span data-slot="tabs-v2-subtext" class="ms-2 text-xs text-text-weak">
                {subtext()}
              </span>
            )}
          </Show>
        </span>
      </Kobalte.Trigger>
    </div>
  )
}

function TabsV2CloseButton(props: TabsV2CloseButtonProps) {
  const i18n = useI18n()
  const [split, rest] = splitProps(props, ["class", "classList", "onClick"])
  return (
    <div
      role="button"
      tabindex={0}
      aria-label={i18n.t("ui.tabs.close")}
      data-slot="tabs-v2-close-button"
      {...rest}
      classList={{
        [split.class ?? ""]: !!split.class,
        ...split.classList,
      }}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (typeof split.onClick === "function") {
          split.onClick(e)
        }
      }}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <linearGradient id="76Ir0pq1txOljiSnZh8v0a_X3PpUHcCmmeD_gr1" x1="4.636" x2="19.364" y1="4.636" y2="19.364" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient>
        <path fill="url(#76Ir0pq1txOljiSnZh8v0a_X3PpUHcCmmeD_gr1)" d="M14.828,12c2.401-2.401,4.476-4.476,4.536-4.536c0.781-0.781,0.781-2.047,0-2.828 c-0.781-0.781-2.047-0.781-2.828,0C16.339,4.832,13.805,7.367,12,9.172c-1.805-1.805-4.339-4.339-4.536-4.536 c-0.781-0.781-2.047-0.781-2.828,0c-0.781,0.781-0.781,2.047,0,2.828C4.832,7.661,7.367,10.195,9.172,12 c-1.805,1.805-4.339,4.339-4.536,4.536c-0.781,0.781-0.781,2.047,0,2.828c0.781,0.781,2.047,0.781,2.828,0 c0.059-0.059,2.135-2.135,4.536-4.536c1.805,1.805,4.339,4.339,4.536,4.536c0.781,0.781,2.047,0.781,2.828,0 c0.781-0.781,0.781-2.047,0-2.828C19.168,16.339,16.633,13.805,14.828,12z"></path>
        <linearGradient id="76Ir0pq1txOljiSnZh8v0b_X3PpUHcCmmeD_gr2" x1="4.05" x2="19.95" y1="12" y2="12" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop><stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop><stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop></linearGradient>
        <path fill="url(#76Ir0pq1txOljiSnZh8v0b_X3PpUHcCmmeD_gr2)" d="M17.95,4.55 c0.401,0,0.777,0.156,1.061,0.439c0.283,0.283,0.439,0.66,0.439,1.061c0,0.401-0.156,0.777-0.439,1.061l-1.978,1.978l-2.557,2.557 L14.121,12l0.354,0.354l2.053,2.053l2.483,2.483c0.283,0.283,0.439,0.66,0.439,1.061c0,0.401-0.156,0.777-0.439,1.061 c-0.283,0.283-0.66,0.439-1.061,0.439c-0.401,0-0.777-0.156-1.061-0.439l-2.483-2.483l-2.053-2.053L12,14.121l-0.354,0.354 L7.111,19.01c-0.283,0.283-0.66,0.439-1.061,0.439c-0.401,0-0.777-0.156-1.061-0.439C4.706,18.727,4.55,18.35,4.55,17.95 c0-0.401,0.156-0.777,0.439-1.061l2.483-2.483l2.053-2.053L9.879,12l-0.354-0.354L4.99,7.111C4.706,6.828,4.55,6.451,4.55,6.05 c0-0.401,0.156-0.777,0.439-1.061C5.273,4.706,5.65,4.55,6.05,4.55c0.401,0,0.777,0.156,1.061,0.439l4.536,4.536L12,9.879 l0.354-0.354l4.536-4.536C17.172,4.706,17.549,4.55,17.95,4.55 M17.95,4.05c-0.512,0-1.024,0.195-1.414,0.586 C16.339,4.832,13.805,7.367,12,9.172c-1.805-1.805-4.339-4.339-4.536-4.536C7.074,4.246,6.562,4.05,6.05,4.05 c-0.512,0-1.024,0.195-1.414,0.586c-0.781,0.781-0.781,2.047,0,2.828C4.832,7.661,7.367,10.195,9.172,12 c-1.805,1.805-4.339,4.339-4.536,4.536c-0.781,0.781-0.781,2.047,0,2.828c0.781,0.781,2.047,0.781,2.828,0 c0.059-0.059,2.135-2.135,4.536-4.536c1.805,1.805,4.339,4.339,4.536,4.536 c0.391,0.391,0.902,0.586,1.414,0.586c0.512,0,1.024-0.195,1.414-0.586c0.781-0.781,0.781-2.047,0-2.828 c-0.196-0.196-2.731-2.731-4.536-4.536c2.401-2.401,4.476-4.476,4.536-4.536c0.781-0.781,0.781-2.047,0-2.828 C18.973,4.246,18.462,4.05,17.95,4.05L17.95,4.05z"></path>
      </svg>
    </div>
  )
}

function TabsV2Content(props: ParentProps<TabsV2ContentProps>) {
  const [split, rest] = splitProps(props, ["class", "classList", "children"])
  return (
    <Kobalte.Content
      {...rest}
      data-slot="tabs-v2-content"
      classList={{
        ...split.classList,
        [split.class ?? ""]: !!split.class,
      }}
    >
      {split.children}
    </Kobalte.Content>
  )
}

const TabsV2SectionTitle: Component<ParentProps> = (props) => {
  return <div data-slot="tabs-v2-section-title">{props.children}</div>
}

export const TabsV2 = Object.assign(TabsV2Root, {
  List: TabsV2List,
  Trigger: TabsV2Trigger,
  CloseButton: TabsV2CloseButton,
  Content: TabsV2Content,
  SectionTitle: TabsV2SectionTitle,
})
