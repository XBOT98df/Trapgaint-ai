import { createSignal, For, onCleanup, onMount, type JSX } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { useTheme } from "../context/theme"

const HERO_ROWS: { stars: { col: number; ch: string }[]; wordmark?: number }[] = [
  {
    stars: [
      { col: 0, ch: "·" },
      { col: 9, ch: "*" },
      { col: 19, ch: "·" },
      { col: 28, ch: "*" },
      { col: 34, ch: "·" },
    ],
  },
  { stars: [{ col: 3, ch: "*" }, { col: 11, ch: "·" }, { col: 24, ch: "·" }, { col: 32, ch: "*" }] },
  { stars: [{ col: 6, ch: "·" }, { col: 11, ch: "·" }, { col: 23, ch: "·" }, { col: 29, ch: "·" }] },
  {
    stars: [{ col: 2, ch: "·" }, { col: 7, ch: "·" }, { col: 26, ch: "·" }, { col: 33, ch: "*" }],
    wordmark: 13,
  },
  { stars: [{ col: 6, ch: "·" }, { col: 11, ch: "·" }, { col: 23, ch: "·" }, { col: 29, ch: "·" }] },
  { stars: [{ col: 3, ch: "·" }, { col: 11, ch: "*" }, { col: 24, ch: "*" }, { col: 32, ch: "·" }] },
  {
    stars: [
      { col: 0, ch: "*" },
      { col: 9, ch: "·" },
      { col: 19, ch: "*" },
      { col: 28, ch: "·" },
      { col: 34, ch: "*" },
    ],
  },
]

export function Logo() {
  const { theme } = useTheme()
  const dimensions = useTerminalDimensions()
  const [tick, setTick] = createSignal(0)
  const starColors = [theme.borderActive, theme.textMuted, theme.border, theme.backgroundElement, theme.secondary]
  const width = () => Math.max(1, Math.min(35, dimensions().width - 4))

  onMount(() => {
    const timer = setInterval(() => setTick((current) => current + 1), 900)
    onCleanup(() => clearInterval(timer))
  })

  function renderLine(row: (typeof HERO_ROWS)[number], rowIndex: number) {
    const parts: JSX.Element[] = []
    let cursor = 0
    let starIndex = 0
    let wordmarkPlaced = false
    const lineWidth = width()
    const wordmarkColumn = Math.floor((lineWidth - "TrapGaint".length) / 2)
    const stars =
      lineWidth < 28
        ? []
        : row.stars
            .map((star) => ({ ...star, col: Math.round((star.col / 34) * (lineWidth - 1)) }))
            .filter((star) => row.wordmark === undefined || star.col < wordmarkColumn || star.col > wordmarkColumn + 8)

    for (const star of stars) {
      if (row.wordmark !== undefined && !wordmarkPlaced && star.col > wordmarkColumn) {
        parts.push(" ".repeat(Math.max(0, wordmarkColumn - cursor)))
        parts.push(
          <span style={{ fg: theme.text, bold: true }}>
            TrapGaint
          </span>,
        )
        cursor = wordmarkColumn + "TrapGaint".length
        wordmarkPlaced = true
      }

      parts.push(" ".repeat(Math.max(0, star.col - cursor)))
      parts.push(
        <span
          style={{ fg: starColors[(rowIndex * 7 + starIndex * 3 + tick() * 3 + starIndex * tick()) % starColors.length] }}
        >
          {star.ch}
        </span>,
      )
      cursor = star.col + 1
      starIndex += 1
    }

    if (row.wordmark !== undefined && !wordmarkPlaced) {
      parts.push(" ".repeat(Math.max(0, wordmarkColumn - cursor)))
      parts.push(
        <span style={{ fg: theme.text, bold: true }}>
          TrapGaint
        </span>,
      )
      cursor = wordmarkColumn + "TrapGaint".length
    }

    parts.push(" ".repeat(Math.max(0, lineWidth - cursor)))
    return <text>{parts}</text>
  }

  return (
    <box flexDirection="column" alignItems="center" width={width()}>
      <For each={HERO_ROWS}>{(row, index) => renderLine(row, index())}</For>
    </box>
  )
}
