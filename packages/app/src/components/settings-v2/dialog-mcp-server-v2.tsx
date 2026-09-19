import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { DividerV2 } from "@trapgaint-ai/ui/v2/divider-v2"
import { Icon } from "@trapgaint-ai/ui/v2/icon"
import { IconButtonV2 } from "@trapgaint-ai/ui/v2/icon-button-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import type { McpLocalConfig, McpRemoteConfig } from "@trapgaint-ai/sdk/v2/client"
import { type Component, For, Show, createMemo, createSignal } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import "./settings-v2.css"

type ServerType = "local" | "remote"
type Pair = { key: string; value: string }
type McpConfig = McpLocalConfig | McpRemoteConfig

const typeOptions: { id: ServerType }[] = [{ id: "local" }, { id: "remote" }]

function toPairs(record: Record<string, string> | undefined): Pair[] {
  return Object.entries(record ?? {}).map(([key, value]) => ({ key, value }))
}

function fromPairs(pairs: Pair[]): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const { key, value } of pairs) {
    const trimmed = key.trim()
    if (trimmed) out[trimmed] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export const DialogMcpServerV2: Component<{
  mode: "add" | "edit"
  /** The config key (server name) being edited. */
  name?: string
  server?: McpConfig
}> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const serverSync = useServerSync()

  const initial = props.server
  const [form, setForm] = createStore({
    name: props.name ?? "",
    type: (initial?.type ?? "local") as ServerType,
    // local
    command: initial?.type === "local" ? initial.command.join(" ") : "",
    environment: initial?.type === "local" ? toPairs(initial.environment) : ([] as Pair[]),
    // remote
    url: initial?.type === "remote" ? initial.url : "",
    headers: initial?.type === "remote" ? toPairs(initial.headers) : ([] as Pair[]),
    // shared
    enabled: initial?.enabled ?? true,
  })
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)

  const title = () =>
    props.mode === "add"
      ? language.t("settings.expanded.mcp.dialog.addTitle")
      : language.t("settings.expanded.mcp.dialog.editTitle")

  const existing = () => serverSync().data.config.mcp ?? {}

  const validate = (): string => {
    const name = form.name.trim()
    if (!name) return language.t("settings.expanded.mcp.dialog.error.name")
    // Renaming onto (or adding) an existing key would clobber it.
    if (name !== props.name && name in existing()) return language.t("settings.expanded.mcp.dialog.error.duplicate")
    if (form.type === "local" && !form.command.trim())
      return language.t("settings.expanded.mcp.dialog.error.command")
    if (form.type === "remote" && !form.url.trim()) return language.t("settings.expanded.mcp.dialog.error.url")
    return ""
  }

  const build = (): McpConfig => {
    if (form.type === "local") {
      const command = form.command.trim().split(/\s+/).filter(Boolean)
      return {
        type: "local",
        command,
        ...(fromPairs(form.environment) ? { environment: fromPairs(form.environment) } : {}),
        enabled: form.enabled,
      }
    }
    return {
      type: "remote",
      url: form.url.trim(),
      ...(fromPairs(form.headers) ? { headers: fromPairs(form.headers) } : {}),
      enabled: form.enabled,
    }
  }

  const save = async () => {
    const message = validate()
    if (message) {
      setError(message)
      return
    }
    setError("")
    setBusy(true)
    try {
      const name = form.name.trim()
      // updateConfig deep-merges, so a rename can't drop the old key on its own.
      // Send the full desired map with the old key removed.
      const next: Record<string, McpConfig> = {}
      for (const [key, value] of Object.entries(existing())) {
        if (props.mode === "edit" && key === props.name) continue
        next[key] = value as McpConfig
      }
      next[name] = build()
      await serverSync().updateConfig({ mcp: next })
      dialog.close()
    } catch {
      setError(language.t("settings.expanded.mcp.dialog.error.save"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog fit class="settings-v2-server-dialog">
      <DialogHeader hideClose={true}>
        <DialogTitle>{title()}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex w-full min-w-0 flex-1 flex-col px-4 pt-4 pb-2">
        <div class="flex w-full min-w-0 flex-col gap-6">
          <div class="flex w-full min-w-0 flex-col gap-2">
            <label class="settings-v2-server-dialog-label">{language.t("settings.expanded.mcp.dialog.name")}</label>
            <TextInputV2
              type="text"
              appearance="large"
              class="!w-full self-stretch"
              value={form.name}
              placeholder={language.t("settings.expanded.mcp.dialog.namePlaceholder")}
              invalid={!!error() && !form.name.trim()}
              disabled={busy()}
              autofocus
              onInput={(event) => setForm("name", event.currentTarget.value)}
            />
          </div>

          <div class="flex w-full min-w-0 flex-col gap-2">
            <label class="settings-v2-server-dialog-label">{language.t("settings.expanded.mcp.dialog.type")}</label>
            <SelectV2
              class="!w-full self-stretch"
              options={typeOptions}
              current={typeOptions.find((o) => o.id === form.type)}
              value={(o) => o.id}
              label={(o) => language.t(`settings.expanded.mcp.dialog.type.${o.id}`)}
              onSelect={(o) => o && setForm("type", o.id)}
            />
          </div>

          <Show when={form.type === "local"}>
            <div class="flex w-full min-w-0 flex-col gap-2">
              <label class="settings-v2-server-dialog-label">
                {language.t("settings.expanded.mcp.dialog.command")}
              </label>
              <TextInputV2
                type="text"
                appearance="large"
                class="!w-full self-stretch"
                value={form.command}
                placeholder={language.t("settings.expanded.mcp.dialog.commandPlaceholder")}
                invalid={!!error() && form.type === "local" && !form.command.trim()}
                disabled={busy()}
                onInput={(event) => setForm("command", event.currentTarget.value)}
              />
            </div>
            <PairEditor
              label={language.t("settings.expanded.mcp.dialog.environment")}
              addLabel={language.t("settings.expanded.mcp.dialog.addEnv")}
              keyPlaceholder={language.t("settings.expanded.mcp.dialog.envKey")}
              valuePlaceholder={language.t("settings.expanded.mcp.dialog.envValue")}
              pairs={form.environment}
              disabled={busy()}
              onChange={(fn) => setForm("environment", produce(fn))}
            />
          </Show>

          <Show when={form.type === "remote"}>
            <div class="flex w-full min-w-0 flex-col gap-2">
              <label class="settings-v2-server-dialog-label">{language.t("settings.expanded.mcp.dialog.url")}</label>
              <TextInputV2
                type="text"
                appearance="large"
                class="!w-full self-stretch"
                value={form.url}
                placeholder={language.t("settings.expanded.mcp.dialog.urlPlaceholder")}
                invalid={!!error() && form.type === "remote" && !form.url.trim()}
                disabled={busy()}
                onInput={(event) => setForm("url", event.currentTarget.value)}
              />
            </div>
            <PairEditor
              label={language.t("settings.expanded.mcp.dialog.headers")}
              addLabel={language.t("settings.expanded.mcp.dialog.addHeader")}
              keyPlaceholder={language.t("settings.expanded.mcp.dialog.headerKey")}
              valuePlaceholder={language.t("settings.expanded.mcp.dialog.headerValue")}
              pairs={form.headers}
              disabled={busy()}
              onChange={(fn) => setForm("headers", produce(fn))}
            />
          </Show>

          <div class="settings-v2-mcp-toggle-row">
            <label class="settings-v2-server-dialog-label">{language.t("settings.expanded.mcp.dialog.enabled")}</label>
            <Switch
              aria-label={language.t("settings.expanded.mcp.dialog.enabled")}
              checked={form.enabled}
              disabled={busy()}
              onChange={(checked: boolean) => setForm("enabled", checked)}
            />
          </div>

          <Show when={error()}>
            <span class="settings-v2-server-dialog-error" role="alert">
              {error()}
            </span>
          </Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="neutral" disabled={busy()} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2 variant="contrast" disabled={busy()} onClick={() => void save()}>
          {props.mode === "add"
            ? language.t("settings.expanded.mcp.dialog.add")
            : language.t("common.save")}
        </ButtonV2>
      </DialogFooter>
    </Dialog>
  )
}

const PairEditor: Component<{
  label: string
  addLabel: string
  keyPlaceholder: string
  valuePlaceholder: string
  pairs: Pair[]
  disabled?: boolean
  onChange: (fn: (pairs: Pair[]) => void) => void
}> = (props) => {
  const rows = createMemo(() => props.pairs)
  return (
    <div class="flex w-full min-w-0 flex-col gap-2">
      <label class="settings-v2-server-dialog-label">{props.label}</label>
      <For each={rows()}>
        {(pair, index) => (
          <div class="settings-v2-mcp-pair-row">
            <TextInputV2
              type="text"
              appearance="large"
              class="!w-full self-stretch"
              value={pair.key}
              placeholder={props.keyPlaceholder}
              disabled={props.disabled}
              onInput={(event) => {
                const value = event.currentTarget.value
                props.onChange((pairs) => {
                  pairs[index()].key = value
                })
              }}
            />
            <TextInputV2
              type="text"
              appearance="large"
              class="!w-full self-stretch"
              value={pair.value}
              placeholder={props.valuePlaceholder}
              disabled={props.disabled}
              onInput={(event) => {
                const value = event.currentTarget.value
                props.onChange((pairs) => {
                  pairs[index()].value = value
                })
              }}
            />
            <IconButtonV2
              type="button"
              variant="ghost-muted"
              size="small"
              disabled={props.disabled}
              aria-label={props.addLabel}
              icon={<Icon name="xmark-small" size="small" />}
              onClick={() =>
                props.onChange((pairs) => {
                  pairs.splice(index(), 1)
                })
              }
            />
          </div>
        )}
      </For>
      <ButtonV2
        variant="outline"
        disabled={props.disabled}
        onClick={() =>
          props.onChange((pairs) => {
            pairs.push({ key: "", value: "" })
          })
        }
      >
        {props.addLabel}
      </ButtonV2>
    </div>
  )
}
