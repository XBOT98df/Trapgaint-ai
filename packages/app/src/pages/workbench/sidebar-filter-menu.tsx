import { DropdownMenu } from "@trapgaint-ai/ui/dropdown-menu"
import { For, Show, type ParentProps } from "solid-js"
import type { SetStoreFunction } from "solid-js/store"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useLanguage } from "@/context/language"
import type { sidebarCopy } from "./sidebar-copy"
import { sidebarGroupings, sidebarStatuses, type SidebarFilters } from "./sidebar-filter"

type Word = keyof typeof sidebarCopy extends `workbench.sidebar.${infer Name}` ? Name : never

export function SidebarFilterMenu(props: {
  filters: SidebarFilters
  update: SetStoreFunction<SidebarFilters>
  search: string
  setSearch: (search: string) => void
  modified: boolean
  reset: () => void
  markAllRead: () => void
}) {
  const language = useLanguage()
  let input: HTMLInputElement | undefined
  const label = (word: Word) => language.t(`workbench.sidebar.${word}`)
  const unavailable = (word: Word) => (
    <DropdownMenu.Item disabled title={label("unavailable")}>
      {label(word)}
      <WorkbenchIcon name="chevron" />
    </DropdownMenu.Item>
  )
  return (
    <DropdownMenu placement="right-end" gutter={8}>
      <DropdownMenu.Trigger
        class="wb-agents-icon wb-agents-filters-trigger"
        aria-label={label("options")}
        title={label("options")}
        data-modified={props.modified}
      >
        <WorkbenchIcon name="filter" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          class="wb-agents-filter-menu"
          aria-label={label("menu")}
          aria-labelledby=""
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            input?.focus()
          }}
        >
          <input
            ref={input}
            type="search"
            class="wb-agents-filter-input"
            aria-label={label("filter")}
            placeholder={label("filter")}
            value={props.search}
            onInput={(event) => props.setSearch(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") return
              if (event.key === "ArrowDown") {
                event.preventDefault()
                event.currentTarget.parentElement?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
              }
              event.stopPropagation()
            }}
          />
          <MenuBranch title={label("grouping")} value={label(props.filters.grouping)}>
            <DropdownMenu.RadioGroup value={props.filters.grouping}>
              <For each={sidebarGroupings}>
                {(group) => (
                  <DropdownMenu.RadioItem value={group} onSelect={() => props.update("grouping", group)}>
                    {label(group)}
                    <Tick />
                  </DropdownMenu.RadioItem>
                )}
              </For>
              {unavailable("source")}
            </DropdownMenu.RadioGroup>
          </MenuBranch>
          <MenuBranch title={label("ordering")}>
            <div class="wb-agents-filter-caption">{label("chats")}</div>
            <DropdownMenu.RadioGroup value={props.filters.chatOrder}>
              <For each={["updated", "status"] as const}>
                {(option) => (
                  <DropdownMenu.RadioItem value={option} onSelect={() => props.update("chatOrder", option)}>
                    {label(option)}
                    <Tick />
                  </DropdownMenu.RadioItem>
                )}
              </For>
            </DropdownMenu.RadioGroup>
            <Show when={props.filters.grouping === "repository" || props.filters.grouping === "workspace"}>
              <DropdownMenu.Separator />
              <div class="wb-agents-filter-caption">{label("groups")}</div>
              <DropdownMenu.RadioGroup value={props.filters.groupOrder}>
                <For each={["updated", "manual"] as const}>
                  {(option) => (
                    <DropdownMenu.RadioItem value={option} onSelect={() => props.update("groupOrder", option)}>
                      {label(option)}
                      <Tick />
                    </DropdownMenu.RadioItem>
                  )}
                </For>
              </DropdownMenu.RadioGroup>
            </Show>
          </MenuBranch>
          <MenuBranch title={label("show")}>
            <For
              each={
                [
                  ["timestamps", "updated"],
                  ["workspace", "workspace"],
                  ["machine", "environment"],
                ] as const
              }
            >
              {(option) => (
                <DropdownMenu.CheckboxItem
                  checked={props.filters[option[0]]}
                  onChange={(checked) => props.update(option[0], checked)}
                  closeOnSelect={false}
                >
                  {label(option[1])}
                  <Tick />
                </DropdownMenu.CheckboxItem>
              )}
            </For>
          </MenuBranch>
          <DropdownMenu.Separator />
          <div class="wb-agents-filter-caption">
            {label("filters")}
            <Show when={props.modified}>
              <button type="button" onClick={props.reset}>
                {label("reset")}
              </button>
            </Show>
          </div>
          <MenuBranch title={label("status")}>
            <For each={sidebarStatuses}>
              {(status) => (
                <DropdownMenu.CheckboxItem
                  checked={props.filters.status.includes(status)}
                  closeOnSelect={false}
                  onChange={(checked) =>
                    props.update("status", (selected) =>
                      checked ? [...selected, status] : selected.filter((item) => item !== status),
                    )
                  }
                >
                  {label(status)}
                  <Tick />
                </DropdownMenu.CheckboxItem>
              )}
            </For>
            <DropdownMenu.Item disabled title={label("unavailable")}>
              {label("draft")}
            </DropdownMenu.Item>
          </MenuBranch>
          {unavailable("pr")}
          <MenuBranch title={label("environment")}>
            <DropdownMenu.RadioGroup value={props.filters.environment}>
              <For each={["all", "local", "remote"] as const}>
                {(option) => (
                  <DropdownMenu.RadioItem value={option} onSelect={() => props.update("environment", option)}>
                    {label(option)}
                    <Tick />
                  </DropdownMenu.RadioItem>
                )}
              </For>
            </DropdownMenu.RadioGroup>
          </MenuBranch>
          {unavailable("source")}
          <DropdownMenu.Item disabled title={label("unavailable")}>
            {label("archived")}
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={props.markAllRead}>{label("allRead")}</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu>
  )
}

function MenuBranch(props: ParentProps<{ title: string; value?: string }>) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger>
        <span>{props.title}</span>
        <Show when={props.value}>
          <small>{props.value}</small>
        </Show>
        <WorkbenchIcon name="chevron" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent aria-label={props.title} class="wb-agents-filter-menu wb-agents-filter-submenu">
          {props.children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

function Tick() {
  return (
    <DropdownMenu.ItemIndicator>
      <WorkbenchIcon name="check" />
    </DropdownMenu.ItemIndicator>
  )
}
