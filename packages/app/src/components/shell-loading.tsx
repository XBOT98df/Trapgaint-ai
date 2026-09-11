import { createSignal, onCleanup, Show } from "solid-js"
import { Splash } from "@trapgaint-ai/ui/logo"
import { useLanguage } from "@/context/language"

/** What a region shows while it is waiting — on a suspended resource, on a session lineage that has
 *  not resolved yet, on a lazily imported route chunk.
 *
 *  It exists because the alternative was nothing at all: a `<Suspense>` with no `fallback` and a
 *  `<Show>` with no `fallback` both render empty, and an empty region inside a panel that paints its
 *  own near-black background is indistinguishable from the app having died. Same pulsing glyph the
 *  connection gate uses (app.tsx), so a wait here reads as the same kind of wait rather than as a new
 *  kind of failure.
 *
 *  Nothing is drawn for the first `delay` ms. Most suspensions last a single microtask — a resource
 *  whose tracked source re-ran, a dictionary that was already in the cache — and a placeholder shown
 *  for those is a flash, not a loading state. */
export function ShellLoading(props: { delay?: number; class?: string }) {
  const language = useLanguage()
  const [visible, setVisible] = createSignal(false)
  const timer = setTimeout(() => setVisible(true), props.delay ?? 250)
  onCleanup(() => clearTimeout(timer))

  return (
    <div
      class={`flex-1 min-h-0 min-w-0 flex flex-col items-center justify-center ${props.class ?? ""}`}
      role="status"
      aria-live="polite"
      aria-label={language.t("common.loading")}
    >
      <Show when={visible()}>
        <Splash class="w-12 h-15 opacity-40 animate-pulse" />
      </Show>
    </div>
  )
}
