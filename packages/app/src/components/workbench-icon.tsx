import type catalog from "../../icons8.json"
import "./workbench-icon.css"

export type WorkbenchIconName = keyof typeof catalog.icons.items

const artwork = import.meta.glob<string>("../assets/workbench-icons/*.png", {
  eager: true,
  import: "default",
  query: "?url",
})

export function WorkbenchIcon(props: { name: WorkbenchIconName; class?: string; size?: number }) {
  return (
    <img
      class={`wb-icon${props.class ? ` ${props.class}` : ""}`}
      style={props.size ? { "--wb-icon-size": `${props.size}px` } : undefined}
      data-icon={props.name}
      data-pack="liquid-glass"
      src={artwork[`../assets/workbench-icons/${props.name}.png`]}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
