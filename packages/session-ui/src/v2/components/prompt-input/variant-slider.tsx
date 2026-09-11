import { Popover } from "@trapgaint-ai/ui/popover"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Icon as IconV2 } from "@trapgaint-ai/ui/v2/icon"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { KeybindV2 } from "@trapgaint-ai/ui/v2/keybind-v2"
import { For, Show, createSignal, type JSX } from "solid-js"
import type { PromptInputV2SelectControl } from "./interaction"
import "./variant-slider.css"

function getVariantColor(id: string) {
  switch (id.toLowerCase()) {
    case "low":
      return "#60a5fa" // light blue
    case "medium":
      return "#facc15" // yellow
    case "high":
      return "#fb923c" // orange
    case "xhigh":
      return "#f87171" // red
    case "max":
      return "#c084fc" // purple
    case "default":
    default:
      return "var(--text-base, #fff)"
  }
}

export function PromptInputV2VariantSlider(props: {
  title: string
  keybind?: string[]
  control: PromptInputV2SelectControl
  class?: string
  currentIcon?: JSX.Element
}) {
  const currentIndex = () =>
    Math.max(
      0,
      props.control.options().findIndex((opt) => opt.id === props.control.current()),
    )
  const currentLabel = () => props.control.options()[currentIndex()]?.label ?? props.control.current()
  const [open, setOpen] = createSignal(false)
  const percent = () => Math.max(0, currentIndex() / Math.max(1, props.control.options().length - 1)) * 100

  return (
    <Popover
      open={open()}
      onOpenChange={setOpen}
      placement="top-start"
      gutter={6}
      trigger={
        <TooltipV2
          placement="top"
          value={
            <>
              {props.title}
              <KeybindV2 keys={props.keybind ?? []} variant="neutral" />
            </>
          }
        >
          <ButtonV2
            variant="ghost-muted"
            size="normal"
            class={`max-w-[220px] justify-start ![font-weight:440] ${props.class ?? ""}`}
            aria-label={props.title}
          >
            {props.currentIcon}
            <span class="truncate capitalize leading-5">{currentLabel()}</span>
            <span class="-ms-0.5 -me-1 flex shrink-0">
              <IconV2 name="chevron-down" />
            </span>
          </ButtonV2>
        </TooltipV2>
      }
    >
      <div class="variant-slider-container">
        <div class="variant-slider-header">
          <div class="variant-slider-title">
            Reasoning{" "}
            <span class="variant-slider-value" style={{ color: getVariantColor(props.control.current()) }}>
              {currentLabel()}
            </span>
          </div>
        </div>

        <div class="variant-slider-labels">
          <span>Faster</span>
          <span>Smarter</span>
        </div>

        <div class="variant-slider-track-container">
          <div class="variant-slider-track"></div>

          <div
            class="variant-slider-fill"
            style={{
              width: `${percent()}%`,
              color: "#fff",
            }}
          >
            <svg width="100%" height="100%" preserveAspectRatio="none">
              <defs>
                <pattern id="noise-grid" width="16" height="16" patternUnits="userSpaceOnUse">
                  <rect x="0" y="0" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.9;0.3;0.9" dur="1.2s" repeatCount="indefinite" />
                  </rect>
                  <rect x="4" y="0" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.4;0.9;0.4" dur="1.7s" repeatCount="indefinite" />
                  </rect>
                  <rect x="8" y="0" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.7;0.2;0.7" dur="2.1s" repeatCount="indefinite" />
                  </rect>
                  <rect x="12" y="0" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.2;0.8;0.2" dur="1.4s" repeatCount="indefinite" />
                  </rect>
                  <rect x="0" y="4" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.5;0.1;0.5" dur="1.9s" repeatCount="indefinite" />
                  </rect>
                  <rect x="4" y="4" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="1.0;0.5;1.0" dur="2.3s" repeatCount="indefinite" />
                  </rect>
                  <rect x="8" y="4" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.3;0.7;0.3" dur="1.1s" repeatCount="indefinite" />
                  </rect>
                  <rect x="12" y="4" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.8;0.3;0.8" dur="1.6s" repeatCount="indefinite" />
                  </rect>
                  <rect x="0" y="8" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.3;0.8;0.3" dur="2.5s" repeatCount="indefinite" />
                  </rect>
                  <rect x="4" y="8" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.7;0.2;0.7" dur="1.3s" repeatCount="indefinite" />
                  </rect>
                  <rect x="8" y="8" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="1.0;0.4;1.0" dur="2.0s" repeatCount="indefinite" />
                  </rect>
                  <rect x="12" y="8" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.5;0.9;0.5" dur="1.8s" repeatCount="indefinite" />
                  </rect>
                  <rect x="0" y="12" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.8;0.3;0.8" dur="1.5s" repeatCount="indefinite" />
                  </rect>
                  <rect x="4" y="12" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.2;0.7;0.2" dur="2.2s" repeatCount="indefinite" />
                  </rect>
                  <rect x="8" y="12" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.6;0.1;0.6" dur="1.4s" repeatCount="indefinite" />
                  </rect>
                  <rect x="12" y="12" width="3" height="3" fill="currentColor" rx="0.5">
                    <animate attributeName="fill-opacity" values="0.9;0.4;0.9" dur="2.4s" repeatCount="indefinite" />
                  </rect>
                </pattern>
                <linearGradient id="fade-gradient" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="transparent" />
                  <stop offset="100%" stop-color="white" />
                </linearGradient>
                <mask id="fade-mask">
                  <rect width="100%" height="100%" fill="url(#fade-gradient)" />
                </mask>
              </defs>
              <rect width="100%" height="100%" fill="url(#noise-grid)" mask="url(#fade-mask)" />
            </svg>
          </div>

          <div class="variant-slider-marks">
            <For each={props.control.options()}>
              {(_, index) => (
                <div class="variant-slider-mark" style={{ opacity: index() > currentIndex() ? 1 : 0 }}></div>
              )}
            </For>
          </div>
          <input
            type="range"
            class="variant-slider-input"
            min="0"
            max={Math.max(1, props.control.options().length - 1)}
            value={currentIndex()}
            onInput={(e) => {
              const idx = parseInt(e.currentTarget.value, 10)
              const opt = props.control.options()[idx]
              if (opt) {
                props.control.onSelect(opt.id)
              }
            }}
          />
        </div>
      </div>
    </Popover>
  )
}
