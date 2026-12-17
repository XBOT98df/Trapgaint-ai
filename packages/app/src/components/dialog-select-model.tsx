import { Popover as Kobalte } from "@kobalte/core/popover"
import { Component, ComponentProps, createEffect, createMemo, For, JSX, Show } from "solid-js"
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
import "./model-selector.css"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { WorkbenchIcon } from "./workbench-icon"
import { useSettingsDialog } from "./settings-dialog"
import { ModelTooltip } from "./model-tooltip"
import { useLanguage } from "@/context/language"
import { decode64 } from "@/utils/base64"
import { handleDocumentSearchKeydown } from "@/utils/search-keydown"
import { createMenuDismissController } from "@/utils/menu-dismiss-controller"
import { createEventListener } from "@solid-primitives/event-listener"
import { matchesModelSearch } from "./dialog-select-model-search"

const isFree = (provider: string, cost: { input: number } | undefined) =>
  provider === "trapgaint" && (!cost || cost.input === 0)

type ModelState = ReturnType<typeof useLocal>["model"]
type ModelItem = ReturnType<ModelState["list"]>[number]

const modelKey = (model: ModelItem) => `${model.provider.id}:${model.id}`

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
  onClose?: (cause: "escape" | "select") => void
}) {
  const [store, setStore] = createStore<{
    open: boolean
    dismiss: Dismiss | null
  }>({
    open: false,
    dismiss: null,
  })
  const dialog = useDialog()
  const local = useLocal()
  const directory = () => decode64(local.slug())

  const close = (dismiss: Dismiss) => {
    setStore("dismiss", dismiss)
    setStore("open", false)
  }

  const handleManage = () => {
    close("manage")
    void import("./dialog-manage-models").then((x) => {
      dialog.show(() => <x.DialogManageModels />)
    })
  }

  const handleConnectProvider = () => {
    close("provider")
    void import("./dialog-connect-provider").then((x) => {
      void dialog.show(() => <x.DialogConnectProvider directory={directory} />)
    })
  }
  const language = useLanguage()

  return (
    <Kobalte
      open={store.open}
      onOpenChange={(next) => {
        if (next) setStore("dismiss", null)
        setStore("open", next)
      }}
      modal={false}
      placement="top-start"
      gutter={4}
    >
      <Kobalte.Trigger as={props.trigger} />
      <Kobalte.Portal>
        <Kobalte.Content
          class="w-[215px] flex flex-col p-2.5 !rounded-[14px] border border-border-base bg-surface-raised-stronger-non-alpha shadow-[var(--v2-elevation-floating)] z-50 outline-none overflow-hidden"
          onEscapeKeyDown={(event) => {
            close("escape")
            event.preventDefault()
            event.stopPropagation()
          }}
          onPointerDownOutside={() => close("outside")}
          onFocusOutside={() => close("outside")}
          onCloseAutoFocus={(event) => {
            const dismiss = store.dismiss
            if (dismiss === "outside") event.preventDefault()
            if (dismiss === "escape" || dismiss === "select") {
              event.preventDefault()
              props.onClose?.(dismiss)
            }
            setStore("dismiss", null)
          }}
        >
          <Kobalte.Title class="sr-only">{language.t("dialog.model.select.title")}</Kobalte.Title>
          <ModelList
            provider={props.provider}
            model={props.model}
            onSelect={() => close("select")}
            class="p-1"
            action={
              <div class="flex items-center gap-1">
                <Tooltip placement="top" value={language.t("command.provider.connect")}>
                  <IconButton
                    icon="plus-small"
                    variant="ghost"
                    iconSize="normal"
                    class="size-6"
                    aria-label={language.t("command.provider.connect")}
                    onClick={handleConnectProvider}
                  />
                </Tooltip>
                <Tooltip placement="top" value={language.t("dialog.model.manage")}>
                  <IconButton
                    icon="sliders"
                    variant="ghost"
                    iconSize="normal"
                    class="size-6"
                    aria-label={language.t("dialog.model.manage")}
                    onClick={handleManage}
                  />
                </Tooltip>
              </div>
            }
          />
        </Kobalte.Content>
      </Kobalte.Portal>
    </Kobalte>
  )
}

export function ModelSelectorPopoverV2(props: {
  workbench?: boolean
  provider?: string
  model?: ModelState
  trigger: ModelSelectorTrigger
  onClose?: () => void
}) {
  const dialog = useDialog()
  const local = useLocal()
  const settings = useSettingsDialog("models")
  const model = props.model ?? local.model
  const controller = createModelSelectorController({
    model,
    provider: () => props.provider,
    onSelect: () => props.onClose?.(),
  })

  return (
    <ModelSelectorPopoverV2View
      workbench={props.workbench}
      trigger={props.trigger}
      models={controller.models}
      groups={controller.groups}
      current={controller.current}
      select={controller.select}
      variant={model.variant}
      onConnect={async () => {
        const { DialogConnectProvider } = await import("./dialog-connect-provider")
        void dialog.show(() => <DialogConnectProvider directory={() => decode64(local.slug())} />)
      }}
      onManage={async () => {
        if (props.workbench) return settings()
        const { DialogManageModelsV2 } = await import("./dialog-manage-models")
        void dialog.show(() => <DialogManageModelsV2 />)
      }}
      onClose={() => props.onClose?.()}
    />
  )
}

function createModelSelectorController(input: {
  provider: () => string | undefined
  model: ModelState
  onSelect: () => void
}) {
  const model = input.model
  const allModels = createMemo(() =>
    model
      .list()
      .filter((item) => model.visible({ modelID: item.id, providerID: item.provider.id }))
      .filter((item) => (input.provider() ? item.provider.id === input.provider() : true)),
  )

  return {
    models: (search: string) => {
      const query = search.trim()
      const filtered = query
        ? allModels().filter((item) => matchesModelSearch(query, [item.name, item.id, item.provider.name]))
        : allModels()
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name))
    },
    groups: (models: ModelItem[]) => {
      const byProvider = new Map<string, ModelItem[]>()
      for (const item of models) {
        byProvider.set(item.provider.id, [...(byProvider.get(item.provider.id) ?? []), item])
      }
      return Array.from(byProvider, ([category, items]) => ({ category, items })).sort(sortModelGroups)
    },
    current: () => {
      const value = model.current()
      return value ? modelKey(value) : undefined
    },
    select: (item: ModelItem) => {
      model.set({ modelID: item.id, providerID: item.provider.id }, { recent: true })
      input.onSelect()
    },
  }
}

function ModelSelectorPopoverV2View(props: {
  workbench?: boolean
  trigger: ModelSelectorTrigger
  models: (search: string) => ModelItem[]
  groups: (models: ModelItem[]) => { category: string; items: ModelItem[] }[]
  current: () => string | undefined
  select: (item: ModelItem) => void
  variant: ModelState["variant"]
  onConnect: () => void
  onManage: () => void
  onClose: () => void
}) {
  const language = useLanguage()
  const [store, setStore] = createStore({ open: false, search: "" })
  let search: HTMLInputElement | undefined
  let content: HTMLDivElement | undefined
  const dismiss = createMenuDismissController(() => content)
  const available = createMemo(() => props.models(""))
  const groups = createMemo(() => props.groups(store.search ? props.models(store.search) : available()))
  const effort = () => props.variant.current() ?? language.t("common.default")
  const close = (action: () => void) => {
    dismiss.preventTriggerRestore()
    setStore("open", false)
    dismiss.afterClose(action)
  }
  const filter = (value: string) => {
    setStore("search", value)
    content?.querySelector(".model-selector-list")?.scrollTo(0, 0)
  }
  createEffect(() => {
    if (!store.open) return
    createEventListener(
      document,
      "keydown",
      (event) => {
        if (
          !(event.target instanceof Node) ||
          !content?.contains(event.target) ||
          event.key.length !== 1 ||
          event.key === " "
        )
          return
        handleDocumentSearchKeydown(search, event, store.search, filter)
      },
      true,
    )
  })

  return (
    <MenuV2
      open={store.open}
      modal={false}
      placement="top-end"
      gutter={6}
      flip
      fitViewport
      onOpenChange={(open) => {
        setStore({ open, search: "" })
        if (!open) return
        dismiss.allowTriggerRestore()
        requestAnimationFrame(() => {
          if (!store.open) return
          search?.focus({ preventScroll: true })
          content?.querySelector("[data-selected-model]")?.scrollIntoView({ block: "nearest" })
        })
      }}
    >
      <MenuV2.Trigger as={props.trigger} />
      <MenuV2.Portal>
        <MenuV2.Content
          ref={(element: HTMLDivElement) => (content = element)}
          class="model-selector-menu"
          onOpenAutoFocus={(event) => {
            if (search?.isConnected) event.preventDefault()
          }}
          aria-label={language.t("dialog.model.select.title")}
          onPointerDownOutside={dismiss.preventTriggerRestore}
          onFocusOutside={dismiss.preventTriggerRestore}
          onCloseAutoFocus={dismiss.onCloseAutoFocus}
        >
          <div class="model-selector-heading">{language.t("dialog.model.select.title")}</div>
          <Show when={available().length}>
            <label class="model-selector-search">
              <Icon name="magnifying-glass" size="small" />
              <input
                ref={search}
                type="search"
                autocomplete="off"
                spellcheck={false}
                placeholder={language.t("dialog.model.search.placeholder")}
                aria-label={language.t("dialog.model.search.placeholder")}
                value={store.search}
                onInput={(event) => filter(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" || event.key === "Tab") return
                  event.stopPropagation()
                  if (event.isComposing) return
                  if (event.key === "Enter") {
                    event.preventDefault()
                    const first = store.search.trim() ? groups()[0]?.items[0] : undefined
                    if (first) close(() => props.select(first))
                    return
                  }
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
                  event.preventDefault()
                  const items = content?.querySelectorAll<HTMLElement>('[data-component="menu-v2-item"]')
                  items?.[event.key === "ArrowDown" ? 0 : items.length - 1]?.focus()
                }}
              />
            </label>
          </Show>
          <div class="model-selector-list" data-slot="model-selector-scroll">
            <For
              each={groups()}
              fallback={
                <div class="model-selector-empty" role="status">
                  {language.t("dialog.model.empty")}
                </div>
              }
            >
              {(group) => (
                <MenuV2.Group>
                  <Show when={groups().length > 1}>
                    <MenuV2.GroupLabel>{group.items[0].provider.name}</MenuV2.GroupLabel>
                  </Show>
                  <MenuV2.RadioGroup value={props.current()}>
                    <For each={group.items}>
                      {(item) => (
                        <TooltipV2
                          class="w-full"
                          placement="right-start"
                          gutter={8}
                          openDelay={650}
                          value={
                            <ModelTooltip
                              model={item}
                              latest={item.latest}
                              free={isFree(item.provider.id, item.cost)}
                              v2
                            />
                          }
                        >
                          <MenuV2.RadioItem
                            value={modelKey(item)}
                            data-option-key={modelKey(item)}
                            data-selected-model={props.current() === modelKey(item) ? true : undefined}
                            onSelect={() => close(() => props.select(item))}
                          >
                            <span class="truncate">{item.name}</span>
                          </MenuV2.RadioItem>
                        </TooltipV2>
                      )}
                    </For>
                  </MenuV2.RadioGroup>
                </MenuV2.Group>
              )}
            </For>
          </div>
          <MenuV2.Separator />
          <Show when={props.workbench && props.variant.list().length}>
            <MenuV2.Sub gutter={4} overlap overflowPadding={8}>
              <MenuV2.SubTrigger data-action="model-reasoning">
                <WorkbenchIcon name="brain" size={16} />
                <span>{language.t("model.tooltip.reasoning")}</span>
                <span class="model-selector-effort">{effort()}</span>
              </MenuV2.SubTrigger>
              <MenuV2.Portal>
                <MenuV2.SubContent class="model-selector-menu model-selector-variants">
                  <div class="model-selector-heading">{language.t("model.tooltip.reasoning")}</div>
                  <MenuV2.RadioGroup value={props.variant.current() ?? ""}>
                    <For each={["", ...props.variant.list()]}>
                      {(value) => (
                        <MenuV2.RadioItem
                          value={value}
                          onSelect={() =>
                            close(() => {
                              props.variant.set(value || undefined)
                              props.onClose()
                            })
                          }
                        >
                          <span class="model-selector-effort">{value || language.t("common.default")}</span>
                        </MenuV2.RadioItem>
                      )}
                    </For>
                  </MenuV2.RadioGroup>
                </MenuV2.SubContent>
              </MenuV2.Portal>
            </MenuV2.Sub>
          </Show>
          <MenuV2.Item onSelect={() => close(props.onManage)}>
            <Icon name="settings-gear" size="small" />
            {language.t("dialog.model.manage")}
          </MenuV2.Item>
          <MenuV2.Item onSelect={() => close(props.onConnect)}>
            <Icon name="plus-small" size="small" />
            {language.t("command.provider.connect")}
          </MenuV2.Item>
        </MenuV2.Content>
      </MenuV2.Portal>
    </MenuV2>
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
