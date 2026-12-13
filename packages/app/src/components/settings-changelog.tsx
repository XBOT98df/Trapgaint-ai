import { useQuery } from "@tanstack/solid-query"
import { Icon } from "@trapgaint-ai/ui/icon"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { fetchChangelog, releaseHistory } from "@/utils/changelog"

export function SettingsChangelog() {
  const language = useLanguage()
  const id = createUniqueId()
  const [open, setOpen] = createSignal(false)

  return (
    <div class="min-w-0">
      <button
        type="button"
        data-action="settings-changelog"
        class="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 py-3 text-13-medium text-text-strong"
        aria-controls={id}
        aria-expanded={open()}
        onClick={() => setOpen((value) => !value)}
      >
        {language.t("settings.updates.changelog")}
        <Icon name="chevron-down" size="small" aria-hidden="true" classList={{ "rotate-180": open() }} />
      </button>
      <div id={id} hidden={!open()}>
        <Show when={open()}>
          <ReleaseHistory />
        </Show>
      </div>
    </div>
  )
}

function ReleaseHistory() {
  const language = useLanguage()
  const platform = usePlatform()
  const date = createMemo(() => new Intl.DateTimeFormat(language.intl(), { dateStyle: "medium", timeZone: "UTC" }))
  const history = useQuery(() => ({
    queryKey: ["changelog"],
    queryFn: async ({ signal }) => releaseHistory(await fetchChangelog(platform.fetch ?? fetch, signal)),
    refetchOnMount: "always" as const,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60 * 1000,
    networkMode: "always" as const,
    retry: false,
  }))

  return (
    <div class="pb-3 text-13-regular text-text-base">
      <Show when={history.isPending}>
        <p role="status">{language.t("common.loading")}</p>
      </Show>
      <Show when={history.isError}>
        <div class="flex flex-wrap items-center justify-between gap-2" role="alert">
          {language.t("settings.updates.changelog.error")}
          <button
            type="button"
            class="min-h-11 cursor-pointer text-13-medium underline"
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            {language.t("settings.updates.changelog.retry")}
          </button>
        </div>
      </Show>
      <Show when={!history.isPending && history.data}>
        {(entries) => (
          <For each={entries()} fallback={<p role="status">{language.t("settings.updates.changelog.empty")}</p>}>
            {(release) => (
              <article class="select-text border-t border-border-weak-base py-3 [overflow-wrap:anywhere] last:pb-0">
                <header class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h4 class="text-13-medium text-text-strong">{release.title}</h4>
                  <Show when={!release.title.includes(release.tag.replace(/^v/i, ""))}>
                    <span class="text-12-regular text-text-weak">{release.tag}</span>
                  </Show>
                  <Show when={release.prerelease}>
                    <span class="rounded bg-surface-raised-base px-1.5 text-12-medium">
                      {language.t("settings.updates.changelog.prerelease")}
                    </span>
                  </Show>
                  <Show when={release.published}>
                    {(published) => (
                      <time class="ms-auto text-12-regular text-text-weak" dateTime={published()}>
                        {date().format(new Date(published()))}
                      </time>
                    )}
                  </Show>
                </header>
                <Show when={release.notes}>
                  <p dir="auto" class="mt-1 whitespace-pre-wrap leading-relaxed">
                    {release.notes}
                  </p>
                </Show>
              </article>
            )}
          </For>
        )}
      </Show>
    </div>
  )
}
