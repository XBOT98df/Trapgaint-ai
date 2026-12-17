import { Button } from "@trapgaint-ai/ui/button"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { Dialog } from "@trapgaint-ai/ui/dialog"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { ProviderIcon } from "@trapgaint-ai/ui/provider-icon"
import { useMutation } from "@tanstack/solid-query"
import { TextField } from "@trapgaint-ai/ui/text-field"
import { showToast } from "@/utils/toast"
import { batch, For, Show } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { ExternalLink } from "@/components/external-link"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import {
  type CustomProviderFormat,
  type FormState,
  headerRow,
  modelRow,
  validateCustomProvider,
} from "./dialog-custom-provider-form"

import "./settings-v2/controls.css"

type Props = {
  onBack: () => void
  providerID?: string
  format?: CustomProviderFormat
}

export function DialogCustomProvider(props: Props) {
  const language = useLanguage()

  return (
    <Dialog
      class="h-full"
      title={
        <IconButton
          tabIndex={-1}
          icon="arrow-left"
          variant="ghost"
          onClick={props.onBack}
          aria-label={language.t("common.goBack")}
        />
      }
      transition
    >
      <CustomProviderForm providerID={props.providerID} format={props.format} />
    </Dialog>
  )
}

export function CustomProviderForm(
  props: {
    hideHeader?: boolean
    autofocus?: boolean
    providerID?: string
    format?: CustomProviderFormat
    onSuccess?: () => void
  } = {},
) {
  const dialog = useDialog()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const language = useLanguage()

  const initialConfig = props.providerID ? serverSync().data.config.provider?.[props.providerID] : undefined
  const initialFormat: CustomProviderFormat =
    props.format ?? (initialConfig?.npm === "@ai-sdk/anthropic" ? "anthropic" : "openai")
  const initialModels = initialConfig?.models
    ? Object.entries(initialConfig.models).map(([id, model]) => {
        const row = modelRow()
        row.id = id
        row.name = model.name ?? ""
        return row
      })
    : [modelRow()]

  const initialHeaders = initialConfig?.options?.headers
    ? Object.entries(initialConfig.options.headers).map(([key, value]) => {
        const row = headerRow()
        row.key = key
        row.value = value
        return row
      })
    : [headerRow()]

  const [form, setForm] = createStore<FormState>({
    format: initialFormat,
    providerID: props.providerID ?? "",
    name: initialConfig?.name ?? "",
    baseURL: initialConfig?.options?.baseURL ?? "",
    apiKey: initialConfig?.env?.[0] ? `{env:${initialConfig.env[0]}}` : "",
    models: initialModels.length > 0 ? initialModels : [modelRow()],
    headers: initialHeaders.length > 0 ? initialHeaders : [headerRow()],
    err: {},
  })

  const addModel = () => {
    setForm(
      "models",
      produce((rows) => {
        rows.push(modelRow())
      }),
    )
  }

  const removeModel = (index: number) => {
    if (form.models.length <= 1) return
    setForm(
      "models",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const addHeader = () => {
    setForm(
      "headers",
      produce((rows) => {
        rows.push(headerRow())
      }),
    )
  }

  const removeHeader = (index: number) => {
    if (form.headers.length <= 1) return
    setForm(
      "headers",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const setField = (key: "providerID" | "name" | "baseURL" | "apiKey", value: string) => {
    setForm(key, value)
    if (key === "apiKey") return
    setForm("err", key, undefined)
  }

  const setModel = (index: number, key: "id" | "name", value: string) => {
    batch(() => {
      setForm("models", index, key, value)
      setForm("models", index, "err", key, undefined)
    })
  }

  const setHeader = (index: number, key: "key" | "value", value: string) => {
    batch(() => {
      setForm("headers", index, key, value)
      setForm("headers", index, "err", key, undefined)
    })
  }

  const validate = () => {
    const output = validateCustomProvider({
      form,
      t: language.t,
      disabledProviders: serverSync().data.config.disabled_providers ?? [],
      existingProviderIDs: new Set(serverSync().data.provider.all.keys()),
      originalProviderID: props.providerID,
    })
    batch(() => {
      setForm("err", output.err)
      output.models.forEach((err, index) => setForm("models", index, "err", err))
      output.headers.forEach((err, index) => setForm("headers", index, "err", err))
    })
    return output.result
  }

  const saveMutation = useMutation(() => ({
    mutationFn: async (result: NonNullable<ReturnType<typeof validate>>) => {
      if ((await serverSDK().protocol) !== "v1") throw new Error(language.t("provider.custom.unavailable"))
      const disabledProviders = serverSync().data.config.disabled_providers ?? []
      const nextDisabled = disabledProviders.filter((id) => id !== result.providerID)

      if (result.key) {
        await serverSDK().client.auth.set({
          providerID: result.providerID,
          auth: {
            type: "api",
            key: result.key,
          },
        })
      }
      const updates: Record<string, any> = { [result.providerID]: result.config }
      if (props.providerID && props.providerID !== result.providerID) {
        updates[props.providerID] = null
      }

      await serverSync().updateConfig({
        provider: updates,
        disabled_providers: nextDisabled,
      })
      return result
    },
    onSuccess: (result) => {
      if (props.onSuccess) {
        props.onSuccess()
      } else {
        dialog.close()
      }
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("provider.connect.toast.connected.title", { provider: result.name }),
        description: language.t("provider.connect.toast.connected.description", { provider: result.name }),
      })
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : String(err)
      showToast({ title: language.t("common.requestFailed"), description: message })
    },
  }))

  const save = (e: SubmitEvent) => {
    e.preventDefault()
    if (saveMutation.isPending) return

    const result = validate()
    if (!result) return
    saveMutation.mutate(result)
  }

  return (
    <div class="provider-custom">
      <Show when={!props.hideHeader}>
        <div class="provider-form-heading">
          <ProviderIcon id="synthetic" class="size-5 shrink-0 icon-strong-base" />
          <div class="text-16-medium text-text-strong">
            {form.format === "anthropic"
              ? language.t("provider.custom.anthropic.title")
              : language.t("provider.custom.openai.title")}
          </div>
        </div>
      </Show>
      <form onSubmit={save}>
        <div class="provider-fields">
          <fieldset class="provider-format">
            <legend>{language.t("provider.custom.format.label")}</legend>
            <div>
              <Button
                type="button"
                size="small"
                variant="ghost"
                aria-pressed={form.format === "openai"}
                onClick={() => setForm("format", "openai")}
              >
                {language.t("provider.custom.format.openai")}
              </Button>
              <Button
                type="button"
                size="small"
                variant="ghost"
                aria-pressed={form.format === "anthropic"}
                onClick={() => setForm("format", "anthropic")}
              >
                {language.t("provider.custom.format.anthropic")}
              </Button>
            </div>
          </fieldset>
          <div class="provider-field-pair">
            <TextField
              autofocus={props.autofocus ?? true}
              label={language.t("provider.custom.field.providerID.label")}
              placeholder={
                form.format === "anthropic"
                  ? "my-anthropic-provider"
                  : language.t("provider.custom.field.providerID.placeholder")
              }
              description={language.t("provider.custom.field.providerID.description")}
              value={form.providerID}
              onChange={(v) => setField("providerID", v)}
              validationState={form.err.providerID ? "invalid" : undefined}
              error={form.err.providerID}
            />
            <TextField
              label={language.t("provider.custom.field.name.label")}
              placeholder={
                form.format === "anthropic"
                  ? "My Anthropic Provider"
                  : language.t("provider.custom.field.name.placeholder")
              }
              value={form.name}
              onChange={(v) => setField("name", v)}
              validationState={form.err.name ? "invalid" : undefined}
              error={form.err.name}
            />
          </div>
          <TextField
            label={language.t("provider.custom.field.baseURL.label")}
            placeholder={
              form.format === "anthropic"
                ? "https://api.anthropic.com/v1"
                : language.t("provider.custom.field.baseURL.placeholder")
            }
            value={form.baseURL}
            onChange={(v) => setField("baseURL", v)}
            validationState={form.err.baseURL ? "invalid" : undefined}
            error={form.err.baseURL}
          />
          <TextField
            type="password"
            autocomplete="off"
            spellcheck={false}
            label={language.t("provider.custom.field.apiKey.label")}
            placeholder={language.t("provider.custom.field.apiKey.placeholder")}
            description={language.t("provider.custom.field.apiKey.description")}
            value={form.apiKey}
            onChange={(v) => setField("apiKey", v)}
          />
        </div>

        <div class="provider-fields provider-entries">
          <h3>{language.t("provider.custom.models.label")}</h3>
          <For each={form.models}>
            {(m, i) => (
              <div class="provider-field-pair" data-row={m.row}>
                <div class="flex-1">
                  <TextField
                    label={language.t("provider.custom.models.id.label")}
                    hideLabel={i() > 0}
                    placeholder={
                      form.format === "anthropic"
                        ? "claude-3-7-sonnet-20250219"
                        : language.t("provider.custom.models.id.placeholder")
                    }
                    value={m.id}
                    onChange={(v) => setModel(i(), "id", v)}
                    validationState={m.err.id ? "invalid" : undefined}
                    error={m.err.id}
                  />
                </div>
                <div class="flex-1">
                  <TextField
                    label={language.t("provider.custom.models.name.label")}
                    hideLabel={i() > 0}
                    placeholder={language.t("provider.custom.models.name.placeholder")}
                    value={m.name}
                    onChange={(v) => setModel(i(), "name", v)}
                    validationState={m.err.name ? "invalid" : undefined}
                    error={m.err.name}
                  />
                </div>
                <IconButton
                  type="button"
                  icon="trash"
                  variant="ghost"
                  onClick={() => removeModel(i())}
                  disabled={form.models.length <= 1}
                  aria-label={language.t("provider.custom.models.remove")}
                />
              </div>
            )}
          </For>
          <Button type="button" size="small" variant="ghost" icon="plus-small" onClick={addModel} class="self-start">
            {language.t("provider.custom.models.add")}
          </Button>
        </div>

        <div class="provider-fields provider-entries">
          <h3>{language.t("provider.custom.headers.label")}</h3>
          <For each={form.headers}>
            {(h, i) => (
              <div class="provider-field-pair" data-row={h.row}>
                <div class="flex-1">
                  <TextField
                    label={language.t("provider.custom.headers.key.label")}
                    hideLabel={i() > 0}
                    placeholder={language.t("provider.custom.headers.key.placeholder")}
                    value={h.key}
                    onChange={(v) => setHeader(i(), "key", v)}
                    validationState={h.err.key ? "invalid" : undefined}
                    error={h.err.key}
                  />
                </div>
                <div class="flex-1">
                  <TextField
                    label={language.t("provider.custom.headers.value.label")}
                    hideLabel={i() > 0}
                    placeholder={language.t("provider.custom.headers.value.placeholder")}
                    value={h.value}
                    onChange={(v) => setHeader(i(), "value", v)}
                    validationState={h.err.value ? "invalid" : undefined}
                    error={h.err.value}
                  />
                </div>
                <IconButton
                  type="button"
                  icon="trash"
                  variant="ghost"
                  onClick={() => removeHeader(i())}
                  disabled={form.headers.length <= 1}
                  aria-label={language.t("provider.custom.headers.remove")}
                />
              </div>
            )}
          </For>
          <Button type="button" size="small" variant="ghost" icon="plus-small" onClick={addHeader} class="self-start">
            {language.t("provider.custom.headers.add")}
          </Button>
        </div>

        <Button class="w-auto self-end" type="submit" size="large" variant="primary" disabled={saveMutation.isPending}>
          {saveMutation.isPending ? language.t("common.saving") : language.t("common.submit")}
        </Button>
      </form>
    </div>
  )
}
