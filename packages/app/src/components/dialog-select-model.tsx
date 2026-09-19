import { Popover as Kobalte } from "@kobalte/core/popover"
import { Component, ComponentProps, createEffect, createMemo, createSignal, For, JSX, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLocal } from "@/context/local"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { popularProviders } from "@/hooks/use-providers"
import { Button } from "@trapgaint-ai/ui/button"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { Tag } from "@trapgaint-ai/ui/tag"
import { Dialog } from "@trapgaint-ai/ui/dialog"
import { List } from "@trapgaint-ai/ui/list"
import { Tooltip } from "@trapgaint-ai/ui/tooltip"
import { Icon } from "@trapgaint-ai/ui/v2/icon"
import { Tag as TagV2 } from "@trapgaint-ai/ui/v2/badge-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { ProviderIcon, inferProviderIcon } from "@trapgaint-ai/ui/provider-icon"
import { ModelTooltip } from "./model-tooltip"
import { useLanguage } from "@/context/language"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import { decode64 } from "@/utils/base64"
import { handleDocumentSearchKeydown } from "@/utils/search-keydown"
import { createMenuDismissController } from "@/utils/menu-dismiss-controller"
import { createEventListener } from "@solid-primitives/event-listener"
import { matchesModelSearch } from "./dialog-select-model-search"
import { maxModelVariant } from "@/context/model-variant"
import { maxModeEnabled, setMaxModeEnabled } from "@/utils/max-mode"

const isFree = (provider: string, cost: { input: number } | undefined) =>
  provider === "trapgaint" && (!cost || cost.input === 0)

type ModelState = ReturnType<typeof useLocal>["model"]
type ModelItem = ReturnType<ModelState["list"]>[number]

const modelKey = (model: ModelItem) => `${model.provider.id}:${model.id}`
const manageKey = "action:manage"

const sortModelGroups = (a: { category: string; items: ModelItem[] }, b: { category: string; items: ModelItem[] }) => {
  const aIndex = popularProviders.indexOf(a.category)
  const bIndex = popularProviders.indexOf(b.category)
  const aPopular = aIndex >= 0
  const bPopular = bIndex >= 0

  if (aPopular && !bPopular) return -1
  if (!aPopular && bPopular) return 1
  if (aPopular && bPopular) return aIndex - bIndex
  return a.items[0].provider.name.localeCompare(b.items[0].provider.name)
}

const ModelList: Component<{
  provider?: string
  class?: string
  onSelect: () => void
  action?: JSX.Element
  model?: ModelState
}> = (props) => {
  const model = props.model ?? useLocal().model
  const language = useLanguage()

  const models = createMemo(() =>
    model
      .list()
      .filter((m) => model.visible({ modelID: m.id, providerID: m.provider.id }))
      .filter((m) => (props.provider ? m.provider.id === props.provider : true)),
  )

  return (
    <List
      class={`flex-1 px-3 min-h-0 [&_[data-slot=list-scroll]]:flex-1 [&_[data-slot=list-scroll]]:min-h-0 ${props.class ?? ""}`}
      search={{ placeholder: language.t("dialog.model.search.placeholder"), autofocus: true, action: props.action }}
      emptyMessage={language.t("dialog.model.empty")}
      key={(x) => `${x.provider.id}:${x.id}`}
      items={models}
      current={model.current()}
      filterKeys={["provider.name", "name", "id"]}
      sortBy={(a, b) => a.name.localeCompare(b.name)}
      groupBy={(x) => x.provider.name}
      sortGroupsBy={(a, b) => {
        const aProvider = a.items[0].provider.id
        const bProvider = b.items[0].provider.id
        if (popularProviders.includes(aProvider) && !popularProviders.includes(bProvider)) return -1
        if (!popularProviders.includes(aProvider) && popularProviders.includes(bProvider)) return 1
        return popularProviders.indexOf(aProvider) - popularProviders.indexOf(bProvider)
      }}
      itemWrapper={(item, node) => (
        <Tooltip
          class="w-full"
          placement="right-start"
          gutter={12}
          openDelay={0}
          value={<ModelTooltip model={item} latest={item.latest} free={isFree(item.provider.id, item.cost)} />}
        >
          {node}
        </Tooltip>
      )}
      onSelect={(x) => {
        model.set(x ? { modelID: x.id, providerID: x.provider.id } : undefined, {
          recent: true,
        })
        props.onSelect()
      }}
    >
      {(i) => (
        <div class="w-full flex items-center gap-x-2 text-13-regular">
          <span class="truncate">{i.name}</span>
          <Show when={isFree(i.provider.id, i.cost)}>
            <Tag>{language.t("model.tag.free")}</Tag>
          </Show>
          <Show when={i.latest}>
            <Tag>{language.t("model.tag.latest")}</Tag>
          </Show>
        </div>
      )}
    </List>
  )
}

type ModelSelectorTriggerProps = Omit<ComponentProps<typeof Kobalte.Trigger>, "as" | "ref">
type ModelSelectorTrigger = (props: ModelSelectorTriggerProps) => JSX.Element
type Dismiss = "escape" | "outside" | "select" | "manage" | "provider"

export function ModelSelectorPopover(props: {
  provider?: string
  model?: ModelState
  trigger: ModelSelectorTrigger
  onClose?: (cause?: "escape" | "select") => void
}) {
  return (
    <ModelSelectorPopoverV2
      provider={props.provider}
      model={props.model}
      trigger={props.trigger}
      onClose={() => props.onClose?.("select")}
    />
  )
}

export function ModelSelectorPopoverV2(props: {
  provider?: string
  model?: ModelState
  trigger: ModelSelectorTrigger
  onClose?: () => void
}) {
  const dialog = useDialog()
  const controller = createModelSelectorController({
    model: props.model,
    provider: () => props.provider,
    onSelect: () => props.onClose?.(),
  })

  return (
    <ModelSelectorPopoverV2View
      trigger={props.trigger}
      allModels={controller.allModels}
      currentModel={controller.currentModel}
      currentVariant={controller.currentVariant}
      select={controller.select}
      setVariant={controller.setVariant}
      onManage={() => {
        void import("./dialog-manage-models").then((module) => {
          void dialog.show(() => <module.DialogManageModelsV2 />)
        })
      }}
      onClose={() => props.onClose?.()}
    />
  )
}

function createModelSelectorController(input: {
  provider: () => string | undefined
  model?: ModelState
  onSelect: () => void
}) {
  const model = input.model ?? useLocal().model
  const allModels = createMemo(() =>
    model
      .list()
      .filter((item) => model.visible({ modelID: item.id, providerID: item.provider.id }))
      .filter((item) => (input.provider() ? item.provider.id === input.provider() : true)),
  )

  return {
    allModels,
    currentModel: () => model.current(),
    currentVariant: () => model.variant?.current?.(),
    select: (item: ModelItem, variant?: string) => {
      model.set({ modelID: item.id, providerID: item.provider.id }, { recent: true })
      if (model.variant?.set) {
        model.variant.set(variant === "none" ? undefined : variant)
      }
      input.onSelect()
    },
    setVariant: (variant?: string) => {
      model.variant?.set(variant)
    },
  }
}

export type ModelVariantOption = {
  key: string
  model: ModelItem
  variant?: string
  name: string
  effortLabel?: string
  hasBrain?: boolean
}

function formatVariantLabel(variant: string): string {
  const lower = variant.toLowerCase()
  if (lower === "xhigh" || lower === "extra-high" || lower === "extra_high") return "Extra High"
  if (lower === "max") return "Max"
  if (lower === "high") return "High"
  if (lower === "medium" || lower === "med") return "Medium"
  if (lower === "low") return "Low"
  if (lower === "efficiency") return "Efficiency"
  if (lower === "none") return "None"
  return variant.charAt(0).toUpperCase() + variant.slice(1)
}

function isThinkingVariant(variant?: string, modelId?: string): boolean {
  if (!variant) {
    if (!modelId) return false
    const id = modelId.toLowerCase()
    return (
      id.includes("reasoning") ||
      id.includes("thinking") ||
      id.includes("composer") ||
      id.includes("o1") ||
      id.includes("o3") ||
      id.includes("r1")
    )
  }
  const lower = variant.toLowerCase()
  return ["low", "medium", "high", "xhigh", "extra-high", "extra_high", "max", "maximum", "ultra", "thinking"].includes(
    lower,
  )
}

/**
 * Speed rank for the synthetic "Auto" model, lowest = fastest. Mirrors the small-model
 * family priority the provider layer already uses (gemini-flash / gpt-nano / claude-haiku):
 * flash/instant tier fastest, then nano/micro, then the mini/haiku/lite/turbo family, with
 * unmarked (full-size) models last. Matches on family + id + name so it works across the
 * openai-compatible providers configured here, which don't always set `family`.
 */
function modelSpeedScore(model: ModelItem): number {
  const hay = `${(model as { family?: string }).family ?? ""} ${model.id} ${model.name}`.toLowerCase()
  const tiers = [
    ["flash", "instant"],
    ["nano", "micro"],
    ["mini", "haiku", "lite", "small", "turbo", "fast"],
  ]
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i].some((keyword) => hay.includes(keyword))) return i
  }
  return tiers.length + 1
}

/** Smaller output ceilings return sooner, so use them to break ties between same-tier models. */
function modelOutputLimit(model: ModelItem): number {
  const limit = (model as { limit?: { output?: number } }).limit?.output
  return typeof limit === "number" && limit > 0 ? limit : Number.MAX_SAFE_INTEGER
}

/**
 * The fastest of the models the user actually has working. The caller only ever passes the
 * connected/visible list, so "working" is already guaranteed here — this just ranks it.
 */
function pickFastestModel(models: ModelItem[]): ModelItem | undefined {
  if (models.length === 0) return undefined
  return [...models].sort((a, b) => {
    const bySpeed = modelSpeedScore(a) - modelSpeedScore(b)
    if (bySpeed !== 0) return bySpeed
    return modelOutputLimit(a) - modelOutputLimit(b)
  })[0]
}

function MaxModeToggleIcon(props: { on: boolean; class?: string; isDark: boolean }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" class={props.class}>
      <linearGradient id="MaxToggle_gr1" x1="4.843" x2="19.157" y1="4.843" y2="19.157" gradientUnits="userSpaceOnUse">
        <stop
          offset="0"
          stop-color={props.on ? "#FFB800" : props.isDark ? "#fff" : "#000"}
          stop-opacity={props.on ? "1" : ".6"}
        ></stop>
        <stop
          offset="1"
          stop-color={props.on ? "#FFB800" : props.isDark ? "#fff" : "#000"}
          stop-opacity={props.on ? ".8" : ".3"}
        ></stop>
      </linearGradient>
      <path
        fill="url(#MaxToggle_gr1)"
        d="M15,4H9c-4.418,0-8,3.582-8,8c0,4.418,3.582,8,8,8h6c4.418,0,8-3.582,8-8 C23,7.582,19.418,4,15,4z"
      ></path>

      <linearGradient id="MaxToggle_gr2" x1="4.843" x2="19.157" y1="4.843" y2="19.157" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color={props.isDark ? "#fff" : "#000"} stop-opacity=".6"></stop>
        <stop offset=".493" stop-color={props.isDark ? "#fff" : "#000"} stop-opacity="0"></stop>
        <stop offset=".997" stop-color={props.isDark ? "#fff" : "#000"} stop-opacity=".3"></stop>
      </linearGradient>
      <path
        fill="url(#MaxToggle_gr2)"
        d="M15,4.5c4.136,0,7.5,3.365,7.5,7.5 s-3.364,7.5-7.5,7.5H9c-4.136,0-7.5-3.365-7.5-7.5S4.864,4.5,9,4.5H15 M15,4H9c-4.418,0-8,3.582-8,8c0,4.418,3.582,8,8,8h6 c4.418,0,8-3.582,8-8C23,7.582,19.418,4,15,4L15,4z"
      ></path>

      <linearGradient id="MaxToggle_gr3" x1="5.465" x2="12.536" y1="8.464" y2="15.536" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color={props.isDark ? "#fff" : "#000"} stop-opacity=".7"></stop>
        <stop offset=".519" stop-color={props.isDark ? "#fff" : "#000"} stop-opacity=".45"></stop>
        <stop offset="1" stop-color={props.isDark ? "#fff" : "#000"} stop-opacity=".55"></stop>
      </linearGradient>
      <path
        fill="url(#MaxToggle_gr3)"
        d="M9,7c-2.761,0-5,2.239-5,5s2.239,5,5,5 s5-2.239,5-5S11.761,7,9,7z M9,16c-2.206,0-4-1.794-4-4s1.794-4,4-4s4,1.794,4,4S11.206,16,9,16z"
        style={{
          transform: props.on ? "translateX(6px)" : "translateX(0px)",
          transition: "transform 200ms ease-in-out",
        }}
      ></path>
    </svg>
  )
}

function BrainIcon(props: {
  class?: string
  classList?: Record<string, boolean | undefined>
  style?: JSX.CSSProperties
  golden?: boolean
}) {
  const c = () => (props.golden ? "#FFD700" : "currentColor")
  const suffix = () => (props.golden ? "_golden" : "")
  const mask1 = () => (props.golden ? "#ccc" : "#999")
  const mask2 = () => (props.golden ? "#808080" : "#4c4c4c")

  return (
    <svg
      class={props.class ?? "size-3 shrink-0"}
      classList={props.classList}
      style={props.style}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <filter
          id={`brainFlt${suffix()}`}
          width="20.015"
          height="20.015"
          x="1.985"
          y="1.999"
          filterUnits="userSpaceOnUse"
        >
          <feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"></feColorMatrix>
        </filter>
        <linearGradient
          id={`brainMskGr${suffix()}`}
          x1="-304.246"
          x2="-291.246"
          y1="16409.496"
          y2="16422.496"
          gradientTransform="translate(207.747 -16301.995)"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stop-color={mask1()}></stop>
          <stop offset="1" stop-color={mask2()}></stop>
        </linearGradient>
        <mask id={`brainMsk${suffix()}`} width="20.015" height="20.015" x="1.985" y="1.999" maskUnits="userSpaceOnUse">
          <rect
            width="396"
            height="477.603"
            x="-305"
            y="-141.802"
            fill={`url(#brainMskGr${suffix()})`}
            fill-rule="evenodd"
            clip-rule="evenodd"
            filter={`url(#brainFlt${suffix()})`}
          ></rect>
        </mask>
      </defs>
      <linearGradient
        id={`brainGr1${suffix()}`}
        x1="-202.253"
        x2="-189.253"
        y1="16307.503"
        y2="16320.503"
        gradientTransform="translate(207.747 -16301.995)"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0" stop-color={c()}></stop>
        <stop offset="1" stop-color={c()}></stop>
      </linearGradient>
      <path
        fill={`url(#brainGr1${suffix()})`}
        d="M7.039,19.966 c-1.721-0.245-3.06-1.693-3.06-3.468c0-0.163,0.028-0.328,0.056-0.464c-1.229-0.929-2.049-2.376-2.049-4.041 c0-1.637,0.82-3.084,2.049-4.013c-0.028-0.164-0.056-0.3-0.056-0.464c0-1.775,1.339-3.249,3.06-3.468 c0.216-1.175,1.227-2.048,2.455-2.048c1.365,0,2.485,1.12,2.485,2.512c0-1.392,1.119-2.512,2.513-2.512 c1.227,0,2.239,0.873,2.456,2.048c1.721,0.219,3.031,1.693,3.031,3.468c0,0.164-0.027,0.3-0.027,0.464 C21.18,8.909,22,10.355,22,11.993c0,1.665-0.82,3.112-2.048,4.041c0,0.136,0.027,0.301,0.027,0.464c0,1.775-1.309,3.223-3.031,3.468 c-0.217,1.147-1.229,2.048-2.456,2.048c-1.395,0-2.513-1.12-2.513-2.513c0,1.393-1.12,2.513-2.485,2.513 C8.265,22.014,7.255,21.113,7.039,19.966z"
        mask={`url(#brainMsk${suffix()})`}
      ></path>
      <linearGradient
        id={`brainGr2${suffix()}`}
        x1="-201.874"
        x2="-195.045"
        y1="16308.636"
        y2="16315.464"
        gradientTransform="translate(210.393 -16300.107)"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0" stop-color={c()} stop-opacity={props.golden ? ".9" : ".7"}></stop>
        <stop offset=".519" stop-color={c()} stop-opacity={props.golden ? ".65" : ".45"}></stop>
        <stop offset="1" stop-color={c()} stop-opacity={props.golden ? ".75" : ".55"}></stop>
      </linearGradient>
      <path
        fill={`url(#brainGr2${suffix()})`}
        d="M16.004,12.002c0-0.383,0.164-0.739,0.437-0.956c0.219-0.189,0.328-0.517,0.219-0.817 c-0.191-0.52-0.464-0.984-0.819-1.393c-0.192-0.247-0.491-0.328-0.792-0.217c-0.328,0.135-0.711,0.108-1.064-0.083 c-0.328-0.192-0.547-0.52-0.601-0.901c-0.055-0.275-0.273-0.52-0.573-0.575c-0.273-0.027-0.545-0.053-0.819-0.053 s-0.547,0.027-0.82,0.053c-0.3,0.055-0.519,0.3-0.572,0.575c-0.055,0.381-0.275,0.709-0.603,0.901 C9.644,8.726,9.261,8.753,8.933,8.618c-0.3-0.111-0.6-0.029-0.792,0.217c-0.356,0.409-0.627,0.873-0.819,1.393 c-0.111,0.3,0,0.628,0.219,0.817c0.272,0.247,0.463,0.573,0.463,0.956c0,0.383-0.191,0.709-0.463,0.931 c-0.219,0.216-0.329,0.544-0.219,0.816c0.192,0.52,0.463,1.012,0.819,1.423c0.192,0.217,0.492,0.327,0.792,0.217 c0.328-0.136,0.711-0.136,1.064,0.081c0.328,0.192,0.548,0.517,0.603,0.873c0.053,0.3,0.272,0.519,0.572,0.573 c0.273,0.055,0.547,0.083,0.82,0.083s0.545-0.028,0.819-0.083c0.3-0.028,0.519-0.273,0.573-0.573 c0.055-0.356,0.273-0.681,0.601-0.873c0.353-0.217,0.736-0.217,1.064-0.081c0.301,0.109,0.6,0,0.792-0.217 c0.355-0.437,0.628-0.903,0.819-1.423c0.109-0.272,0-0.6-0.219-0.816C16.168,12.711,16.004,12.385,16.004,12.002z M11.992,13.995 c-1.093,0-1.995-0.9-1.995-1.993c0-1.119,0.901-1.992,1.995-1.992c1.091,0,1.993,0.873,1.993,1.992 C13.985,13.095,13.083,13.995,11.992,13.995z"
      ></path>
      <linearGradient
        id={`brainGr3${suffix()}`}
        x1="-203.004"
        x2="-190.004"
        y1="16308.255"
        y2="16321.255"
        gradientTransform="translate(208.499 -16302.745)"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0" stop-color={c()} stop-opacity={props.golden ? ".8" : ".6"}></stop>
        <stop offset=".493" stop-color={c()} stop-opacity="0"></stop>
        <stop offset=".997" stop-color={c()} stop-opacity={props.golden ? ".5" : ".3"}></stop>
      </linearGradient>
      <path
        fill={`url(#brainGr3${suffix()})`}
        d="M7.039,19.966c-1.721-0.245-3.06-1.693-3.06-3.468 c0-0.163,0.028-0.328,0.056-0.464c-1.229-0.929-2.049-2.376-2.049-4.041c0-1.637,0.82-3.084,2.049-4.013 c-0.028-0.164-0.056-0.3-0.056-0.464c0-1.775,1.339-3.249,3.06-3.468c0.216-1.175,1.227-2.048,2.455-2.048 c1.365,0,2.485,1.12,2.485,2.512c0-1.392,1.119-2.512,2.513-2.512c1.227,0,2.239,0.873,2.456,2.048 c1.721,0.219,3.031,1.693,3.031,3.468c0,0.164-0.027,0.3-0.027,0.464C21.18,8.909,22,10.355,22,11.993 c0,1.665-0.82,3.112-2.048,4.041c0,0.136,0.027,0.301,0.027,0.464c0,1.775-1.309,3.223-3.031,3.468 c-0.217,1.147-1.229,2.048-2.456,2.048c-1.395,0-2.513-1.12-2.513-2.513c0,1.393-1.12,2.513-2.485,2.513 C8.265,22.014,7.255,21.113,7.039,19.966z M11.479,19.501c0-0.659,1-0.659,1,0c0,1.119,0.895,2.013,2.013,2.013 c0.975,0,1.789-0.719,1.964-1.64c0.04-0.211,0.209-0.372,0.421-0.403c1.481-0.211,2.601-1.455,2.601-2.973 c0-0.163-0.027-0.328-0.027-0.464c0-0.156,0.073-0.304,0.197-0.399c1.116-0.844,1.851-2.148,1.851-3.643 c0-1.464-0.733-2.769-1.851-3.613c-0.124-0.095-0.197-0.243-0.197-0.4c0-0.164,0.027-0.3,0.027-0.464 c0-1.524-1.124-2.784-2.595-2.971c-0.216-0.028-0.389-0.192-0.428-0.405c-0.175-0.943-0.984-1.64-1.964-1.64 c-1.119,0-2.013,0.897-2.013,2.012c0,0.66-1,0.66-1,0c0-1.119-0.9-2.012-1.985-2.012c-0.983,0-1.791,0.696-1.964,1.639 C7.491,4.353,7.317,4.517,7.101,4.545C5.625,4.731,4.479,5.998,4.479,7.515c0,0.112,0.017,0.197,0.048,0.38 c0.032,0.184-0.043,0.371-0.191,0.484c-1.119,0.844-1.851,2.149-1.851,3.613c0,1.495,0.733,2.799,1.851,3.643 c0.153,0.117,0.227,0.311,0.188,0.5c-0.027,0.127-0.045,0.252-0.045,0.363c0,1.513,1.141,2.761,2.629,2.973 c0.212,0.031,0.381,0.192,0.421,0.403c0.173,0.921,0.987,1.64,1.964,1.64C10.579,21.514,11.479,20.622,11.479,19.501z"
      ></path>
    </svg>
  )
}

function ModelSelectorPopoverV2View(props: {
  trigger: ModelSelectorTrigger
  allModels: () => ModelItem[]
  currentModel: () => ModelItem | undefined
  currentVariant: () => string | undefined
  select: (item: ModelItem, variant?: string) => void
  setVariant: (variant?: string) => void
  onManage?: () => void
  onClose: () => void
}) {
  const language = useLanguage()
  const theme = useTheme()
  const isDark = () => {
    try {
      const m = theme.mode()
      if (m === "dark") return true
      if (m === "light") return false
    } catch {}
    if (typeof document !== "undefined") {
      const scheme = document.documentElement.getAttribute("data-color-scheme")
      if (scheme === "light") return false
      if (scheme === "dark") return true
      return document.documentElement.classList.contains("dark")
    }
    return true
  }

  const [store, setStore] = createStore({ open: false, search: "", active: "" })
  const [maxMode, setMaxMode] = createSignal(maxModeEnabled())
  let searchRef: HTMLInputElement | undefined
  let contentRef: HTMLDivElement | undefined
  let scrollContainerRef: HTMLDivElement | undefined
  const dismiss = createMenuDismissController(() => contentRef)

  const options = createMemo<ModelVariantOption[]>(() => {
    const list = props.allModels()
    const result: ModelVariantOption[] = []

    for (const item of list) {
      const variantKeys = Object.keys(item.variants ?? {})
      const hasBrain =
        variantKeys.some((v) => isThinkingVariant(v, item.id)) ||
        isThinkingVariant(undefined, item.id) ||
        isThinkingVariant(undefined, item.name)
      const isAuto = item.name.toLowerCase().includes("auto")

      result.push({
        key: modelKey(item),
        model: item,
        variant: undefined, // UI no longer splits by variants
        name: item.name,
        effortLabel: isAuto ? "Efficiency" : undefined,
        hasBrain: hasBrain,
      })
    }

    result.sort((a, b) => {
      const aAuto = a.name.toLowerCase().startsWith("auto")
      const bAuto = b.name.toLowerCase().startsWith("auto")
      if (aAuto && !bAuto) return -1
      if (!aAuto && bAuto) return 1
      return 0
    })

    const hasAuto = result.some((opt) => opt.name.toLowerCase().startsWith("auto"))
    if (!hasAuto && list.length > 0) {
      // Auto resolves to the fastest of the models the user has working, not just the
      // first in the list. `list` is already the connected/visible set, so it's working.
      const fastest = pickFastestModel(list) ?? list[0]
      result.unshift({
        key: "auto:efficiency",
        model: fastest,
        variant: undefined,
        name: "Auto",
        effortLabel: "Efficiency",
        hasBrain: false,
      })
    }

    const q = store.search.trim().toLowerCase()
    if (!q) return result

    return result.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) ||
        opt.effortLabel?.toLowerCase().includes(q) ||
        opt.model.provider.name.toLowerCase().includes(q) ||
        opt.model.id.toLowerCase().includes(q),
    )
  })

  const isSelected = (opt: ModelVariantOption) => {
    const cur = props.currentModel()
    if (!cur) return false
    if (opt.key === "auto:efficiency") {
      return cur.id === opt.model.id && (!props.currentVariant() || props.currentVariant() === "none")
    }
    if (cur.id !== opt.model.id || cur.provider.id !== opt.model.provider.id) return false
    const curVar = props.currentVariant()
    if (opt.variant) {
      return opt.variant.toLowerCase() === curVar?.toLowerCase()
    }
    return !curVar || curVar === "none" || curVar === "default"
  }

  const keys = () => options().map((opt) => opt.key)

  const scrollActiveIntoView = () => {
    if (!scrollContainerRef || !store.active) return
    const item = contentRef?.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(store.active)}"]`)
    if (!item) return
    const cRect = scrollContainerRef.getBoundingClientRect()
    const iRect = item.getBoundingClientRect()

    if (iRect.top < cRect.top) {
      scrollContainerRef.scrollTop += iRect.top - cRect.top
    } else if (iRect.bottom > cRect.bottom) {
      scrollContainerRef.scrollTop += iRect.bottom - cRect.bottom
    }
  }

  const setOpen = (open: boolean) => {
    if (open) {
      dismiss.allowTriggerRestore()
      const cur = props.currentModel()
      const curVar = props.currentVariant()
      const matched = cur ? (curVar ? `${modelKey(cur)}:${curVar}` : modelKey(cur)) : ""
      setStore({ open: true, search: "", active: matched })
      setTimeout(() =>
        requestAnimationFrame(() => {
          if (contentRef) contentRef.scrollTop = 0
          searchRef?.focus()
          scrollActiveIntoView()
        }),
      )
      return
    }
    setStore({ open: false, search: "", active: "" })
  }

  const selectOption = (opt: ModelVariantOption) => {
    dismiss.preventTriggerRestore()
    setOpen(false)
    dismiss.afterClose(() => {
      if (opt.key === "auto:efficiency") {
        props.select(opt.model, undefined)
      } else {
        let variantToSelect = opt.variant
        if (maxMode()) {
          const variantKeys = Object.keys(opt.model.variants ?? {})
          variantToSelect = maxModelVariant(variantKeys) ?? variantKeys.find((v) => isThinkingVariant(v, opt.model.id))
        } else {
          // If max mode is off, make sure we pick the non-thinking variant if available
          const variantKeys = Object.keys(opt.model.variants ?? {})
          const defaultVar = variantKeys.find(
            (v) => !isThinkingVariant(v, opt.model.id) && (v.toLowerCase() === "none" || v.toLowerCase() === "default"),
          )
          if (defaultVar) {
            variantToSelect = defaultVar
          } else {
            variantToSelect = undefined
          }
        }
        props.select(opt.model, variantToSelect)
      }
    })
  }

  const selectActive = () => {
    const opt = options().find((o) => o.key === store.active)
    if (opt) {
      selectOption(opt)
    }
  }

  const moveActive = (delta: number) => {
    const list = keys()
    if (list.length === 0) return
    const index = list.indexOf(store.active)
    const start = index === -1 ? 0 : index
    setStore("active", list[(start + delta + list.length) % list.length] ?? "")
    queueMicrotask(() => scrollActiveIntoView())
  }

  const setSearch = (value: string) => {
    setStore("search", value)
    if (scrollContainerRef) scrollContainerRef.scrollTop = 0
    const first = options()[0]
    setStore("active", first ? first.key : "")
  }

  const toggleMaxMode = (e: MouseEvent) => {
    e.stopPropagation()
    const next = !maxMode()
    setMaxMode(next)
    setMaxModeEnabled(next)
    if (next) {
      const cur = props.currentModel()
      if (cur?.variants) {
        const variantKeys = Object.keys(cur.variants)
        const maxKey = maxModelVariant(variantKeys) ?? variantKeys.find((variant) => isThinkingVariant(variant, cur.id))
        if (maxKey) {
          props.setVariant(maxKey)
        }
      }
      return
    }
    props.setVariant(undefined)
  }

  const handleInputKeydown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      moveActive(1)
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      moveActive(-1)
    } else if (e.key === "Enter") {
      e.preventDefault()
      selectActive()
    } else if (e.key === "Escape") {
      e.preventDefault()
      setOpen(false)
    }
  }

  createEffect(() => {
    if (!store.open) return
    createEventListener(
      document,
      "keydown",
      (event: KeyboardEvent) => {
        if (document.activeElement !== searchRef) {
          handleDocumentSearchKeydown(searchRef, event, store.search, setSearch)
        }
      },
      true,
    )
  })

  return (
    <>
      <Kobalte open={store.open} modal={false} placement="top-start" gutter={4} flip={true} onOpenChange={setOpen}>
        <Kobalte.Trigger as={props.trigger} />
        <Kobalte.Portal>
          <Kobalte.Content
            ref={(element) => {
              contentRef = element as HTMLDivElement
              const themeMode = isDark() ? "dark" : "light"
              if (element) {
                element.setAttribute("data-color-scheme", themeMode)
                element.setAttribute(
                  "data-theme",
                  document.documentElement.getAttribute("data-theme") || (isDark() ? "dark" : "light"),
                )
              }
            }}
            data-component="model-selector-popover"
            class="overflow-hidden focus:outline-none select-none z-50 transition-colors no-scrollbar"
            style={{
              width: "205px",
              "max-width": "calc(100vw - 16px)",
              "box-sizing": "border-box",
              "background-color": isDark() ? "#191919" : "#ffffff",
              background: isDark() ? "#191919" : "#ffffff",
              border: `1px solid ${isDark() ? "#2c2c2c" : "#e2e2e2"}`,
              "border-radius": "6px",
              padding: "3px",
              "box-shadow": isDark()
                ? "0 8px 24px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04)"
                : "0 4px 20px rgba(0,0,0,0.12), 0 1px 4px rgba(0,0,0,0.06)",
              color: isDark() ? "#eeeeee" : "#111111",
              opacity: "1",
              overflow: "hidden",
              "scrollbar-width": "none",
              "-ms-overflow-style": "none",
            }}
            onPointerDownOutside={dismiss.preventTriggerRestore}
            onFocusOutside={dismiss.preventTriggerRestore}
            onCloseAutoFocus={dismiss.onCloseAutoFocus}
          >
            <style>{`
            [data-component="model-selector-popover"],
            [data-component="model-selector-popover"] *,
            [data-slot="model-selector-scroll"],
            [data-slot="model-selector-scroll"] * {
              scrollbar-width: none !important;
              -ms-overflow-style: none !important;
            }
            [data-slot="model-selector-scroll"]::before,
            [data-slot="model-selector-scroll"]::after {
              display: none !important;
              content: none !important;
            }
            [data-component="model-selector-popover"]::-webkit-scrollbar,
            [data-component="model-selector-popover"] *::-webkit-scrollbar,
            [data-slot="model-selector-scroll"]::-webkit-scrollbar,
            [data-slot="model-selector-scroll"] *::-webkit-scrollbar,
            [data-slot="model-selector-scroll"]::-webkit-scrollbar-button,
            [data-slot="model-selector-scroll"]::-webkit-scrollbar-thumb,
            [data-slot="model-selector-scroll"]::-webkit-scrollbar-track,
            [data-slot="model-selector-scroll"]::-webkit-scrollbar-corner {
              display: none !important;
              width: 0px !important;
              height: 0px !important;
              min-width: 0px !important;
              min-height: 0px !important;
              background: transparent !important;
              opacity: 0 !important;
              visibility: hidden !important;
              -webkit-appearance: none !important;
            }
          `}</style>
            <Kobalte.Title class="sr-only">{language.t("dialog.model.select.title")}</Kobalte.Title>
            <div class="flex flex-col w-full">
              <div class="flex items-center h-[22px] px-1.5 py-0.5 relative">
                <input
                  ref={(el) => (searchRef = el)}
                  type="text"
                  value={store.search}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                  onKeyDown={handleInputKeydown}
                  placeholder="Search models"
                  class="w-full bg-transparent text-[11px] font-normal leading-4 outline-none border-none p-0 focus:ring-0"
                  style={{
                    color: isDark() ? "#eeeeee" : "#111111",
                    "caret-color": isDark() ? "#ffffff" : "#000000",
                  }}
                  classList={{
                    "placeholder:text-[#636363]": isDark(),
                    "placeholder:text-[#8e8e8e]": !isDark(),
                  }}
                  spellcheck={false}
                  autocomplete="off"
                />
              </div>

              <div
                class="flex items-center justify-between h-[22px] px-1.5 rounded-[3px] cursor-pointer select-none transition-colors"
                style={{
                  "background-color": "transparent",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = isDark() ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)"
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "transparent"
                }}
                onClick={toggleMaxMode}
              >
                <span class="text-[11px] font-normal" style={{ color: isDark() ? "#eeeeee" : "#111111" }}>
                  MAX Mode
                </span>
                <MaxModeToggleIcon on={maxMode()} isDark={isDark()} class="shrink-0 cursor-pointer h-5 w-5 mr-1" />
              </div>

              <div
                class="w-full my-0.5"
                style={{
                  height: "1px",
                  "background-color": isDark() ? "#282828" : "#e5e5e5",
                }}
              />

              {/* Scroll viewport clipping wrapper to physically hide all scrollbars */}
              <div
                class="w-full overflow-hidden"
                style={{
                  "max-height": "175px",
                }}
              >
                <div
                  ref={(el) => (scrollContainerRef = el)}
                  data-slot="model-selector-scroll"
                  class="min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar"
                  style={{
                    "max-height": "175px",
                    width: "100%",
                    "box-sizing": "border-box",
                    "scrollbar-width": "none",
                    "-ms-overflow-style": "none",
                    "overscroll-behavior": "contain",
                    "-webkit-overflow-scrolling": "touch",
                    "touch-action": "pan-y",
                  }}
                  onWheel={(e) => {
                    e.stopPropagation()
                  }}
                >
                  <div class="flex flex-col gap-[1px] p-0 overflow-x-hidden w-full">
                    <Show
                      when={options().length > 0}
                      fallback={
                        <div
                          class="flex h-6 items-center px-1.5 text-[11px] font-normal"
                          style={{ color: isDark() ? "#777777" : "#888888" }}
                        >
                          {language.t("dialog.model.empty")}
                        </div>
                      }
                    >
                      <For each={options()}>
                        {(opt) => {
                          const selected = () => isSelected(opt)
                          return (
                            <>
                              <TooltipV2
                                class="w-full"
                                placement="right-start"
                                gutter={6}
                                openDelay={200}
                                value={
                                  <ModelTooltip
                                    model={opt.model}
                                    latest={opt.model.latest}
                                    free={isFree(opt.model.provider.id, opt.model.cost)}
                                    v2
                                  />
                                }
                              >
                                <div
                                  data-option-key={opt.key}
                                  data-selected={selected() ? true : undefined}
                                  class="flex items-center justify-between w-full px-1.5 h-[22px] rounded-[3px] cursor-pointer select-none transition-colors"
                                  style={{
                                    "background-color":
                                      store.active === opt.key
                                        ? isDark()
                                          ? "rgba(255,255,255,0.08)"
                                          : "rgba(0,0,0,0.06)"
                                        : "transparent",
                                  }}
                                  onMouseEnter={() => setStore("active", opt.key)}
                                  onClick={() => selectOption(opt)}
                                >
                                  <div class="flex items-center gap-1.5 min-w-0 flex-1 mr-1.5">
                                    <span
                                      class="text-[11px] font-normal truncate"
                                      style={{ color: isDark() ? "#eeeeee" : "#111111" }}
                                    >
                                      {opt.name}
                                    </span>
                                    <Show when={opt.hasBrain}>
                                      <BrainIcon
                                        class="size-3 shrink-0 transition-colors duration-200"
                                        style={{ color: isDark() ? "#888888" : "#666666" }}
                                        golden={maxMode()}
                                      />
                                    </Show>
                                    <Show when={maxMode()}>
                                      <span
                                        class="text-[10.5px] font-normal truncate shrink-0"
                                        style={{ color: "#FFD700" }}
                                      >
                                        MAX
                                      </span>
                                    </Show>
                                  </div>
                                  <Show when={selected()}>
                                    <svg
                                      class="size-3 shrink-0"
                                      style={{ color: isDark() ? "#eeeeee" : "#111111" }}
                                      viewBox="0 0 16 16"
                                      fill="none"
                                      stroke="currentColor"
                                      stroke-width="1.8"
                                      stroke-linecap="round"
                                      stroke-linejoin="round"
                                    >
                                      <path d="M3.5 8.5l3 3 6-7" />
                                    </svg>
                                  </Show>
                                </div>
                              </TooltipV2>
                              <Show when={opt.name.toLowerCase().startsWith("auto")}>
                                <div
                                  class="w-full my-0.5"
                                  style={{
                                    height: "1px",
                                    "background-color": isDark() ? "#282828" : "#e5e5e5",
                                  }}
                                />
                              </Show>
                            </>
                          )
                        }}
                      </For>
                    </Show>
                  </div>
                </div>
              </div>
            </div>
          </Kobalte.Content>
        </Kobalte.Portal>
      </Kobalte>
    </>
  )
}

export const DialogSelectModel: Component<{ provider?: string; model?: ModelState }> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const local = useLocal()
  const directory = () => decode64(local.slug())

  const provider = () => {
    void import("./dialog-connect-provider").then((x) => {
      void dialog.show(() => <x.DialogConnectProvider directory={directory} />)
    })
  }

  const manage = () => {
    void import("./dialog-manage-models").then((x) => {
      dialog.show(() => <x.DialogManageModels />)
    })
  }

  return (
    <Dialog
      title={language.t("dialog.model.select.title")}
      action={
        <Button class="h-7 -my-1 text-14-medium" icon="plus-small" tabIndex={-1} onClick={provider}>
          {language.t("command.provider.connect")}
        </Button>
      }
    >
      <ModelList provider={props.provider} model={props.model} onSelect={() => dialog.close()} />
      <Button variant="ghost" class="ml-3 mt-5 mb-6 text-text-base self-start" onClick={manage}>
        {language.t("dialog.model.manage")}
      </Button>
    </Dialog>
  )
}
