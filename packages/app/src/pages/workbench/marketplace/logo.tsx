import { createSignal, Show } from "solid-js"
import type { Listing } from "./catalog"

const logos = import.meta.glob<string>("./logos/*.{png,svg}", { eager: true, query: "?url", import: "default" })
const symbols = {
  plugins: "extensions",
  mcps: "plug",
  skills: "book",
  commands: "terminal",
  hooks: "zap",
  subagents: "robot",
  rules: "checklist",
}

export function Logo(props: { item: Listing }) {
  const [failed, setFailed] = createSignal<string>()
  const src = () => logos[`./logos/${props.item.slug}.svg`] ?? logos[`./logos/${props.item.slug}.png`] ?? props.item.icon
  return (
    <span class="wb-market-logo" aria-hidden="true" data-app={props.item.slug} data-art={!!src() && failed() !== src()}>
      <Show when={failed() !== src() && src()} fallback={<i class={`codicon codicon-${symbols[props.item.kind]}`} />}>
        {(url) => <img src={url()} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable={false} onError={() => setFailed(url())} />}
      </Show>
    </span>
  )
}
