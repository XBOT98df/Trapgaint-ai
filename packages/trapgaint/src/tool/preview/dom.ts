import type { Page } from "./page"

/**
 * The selector-driven half of a page: reading structure and text, and driving
 * real input at it.
 *
 * Clicks go through `Input.dispatchMouseEvent` at the element's coordinates
 * rather than `element.click()`, because a component library that listens for
 * pointer events, or one that opens on `mousedown`, does not respond to a
 * synthetic `click` — and a preview that "clicked" without the UI reacting is a
 * false pass. `fill` is the inverse case: the value has to be set on the node
 * and then announced, since typing character by character into a controlled
 * input is both slower and easier to get wrong.
 */

/** Escapes a selector for embedding in a JS string literal. */
function literal(value: string) {
  return JSON.stringify(value)
}

const NOT_FOUND = "__trapgaint_not_found__"

export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Scrolls the element into view and returns its viewport box, or undefined when absent. */
export async function locate(page: Page, selector: string): Promise<Box | undefined> {
  const result = await page.evaluate(`(() => {
    const el = document.querySelector(${literal(selector)})
    if (!el) return ${literal(NOT_FOUND)}
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" })
    const rect = el.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })()`)
  if (result === NOT_FOUND || result === undefined) return undefined
  return result as Box
}

export function missing(selector: string) {
  return new Error(
    `No element matches ${selector}. Take a preview_snapshot to see what is actually on the page before retrying.`,
  )
}

export async function click(page: Page, selector: string, doubleClick = false) {
  const box = await locate(page, selector)
  if (!box) throw missing(selector)
  if (box.width === 0 && box.height === 0) {
    throw new Error(`${selector} matched an element with no size, so there is nothing to click.`)
  }
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const clickCount = doubleClick ? 2 : 1
  await page.surface.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 })
  for (let index = 1; index <= clickCount; index += 1) {
    await page.surface.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: index,
    })
    await page.surface.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      buttons: 0,
      clickCount: index,
    })
  }
  return { x, y }
}

/**
 * Sets the value and fires `input` and `change`. `<select>` matches by option
 * value first and visible text second, which is the order a person reading the
 * markup would try.
 */
export async function fill(page: Page, selector: string, value: string) {
  const outcome = await page.evaluate(`(() => {
    const el = document.querySelector(${literal(selector)})
    if (!el) return ${literal(NOT_FOUND)}
    const value = ${literal(value)}
    const tag = el.tagName.toLowerCase()
    if (tag === "select") {
      const options = Array.from(el.options)
      const match =
        options.find((option) => option.value === value) ??
        options.find((option) => (option.textContent || "").trim() === value)
      if (!match) return { ok: false, reason: "no option matched", options: options.map((o) => o.value) }
      el.value = match.value
    } else if (tag === "input" && (el.type === "checkbox" || el.type === "radio")) {
      el.checked = value !== "false" && value !== ""
    } else if (tag === "input" || tag === "textarea") {
      el.focus()
      el.value = value
    } else if (el.isContentEditable) {
      el.focus()
      el.textContent = value
    } else {
      return { ok: false, reason: tag + " is not a fillable element" }
    }
    el.dispatchEvent(new Event("input", { bubbles: true }))
    el.dispatchEvent(new Event("change", { bubbles: true }))
    return { ok: true, tag }
  })()`)
  if (outcome === NOT_FOUND) throw missing(selector)
  const result = outcome as { ok: boolean; reason?: string; options?: string[]; tag?: string }
  if (!result.ok) {
    const options = result.options?.length ? ` Available values: ${result.options.join(", ")}.` : ""
    throw new Error(`Could not fill ${selector}: ${result.reason}.${options}`)
  }
  return result.tag ?? "element"
}

const DEFAULT_STYLES = [
  "display",
  "position",
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "margin",
  "padding",
  "border",
  "width",
  "height",
]

export type Inspected = {
  readonly tagName: string
  readonly id: string
  readonly className: string
  readonly text: string
  readonly box: Box
  readonly styles: Record<string, string>
  readonly count: number
}

/**
 * Computed styles, not the stylesheet: the question `preview_inspect` answers is
 * "what colour is this actually", and a class list cannot answer it once a theme,
 * a media query, or a cascade layer is involved.
 */
export async function inspect(page: Page, selector: string, styles?: ReadonlyArray<string>) {
  const wanted = styles?.length ? styles : DEFAULT_STYLES
  const result = await page.evaluate(`(() => {
    const all = document.querySelectorAll(${literal(selector)})
    const el = all[0]
    if (!el) return ${literal(NOT_FOUND)}
    const computed = getComputedStyle(el)
    const styles = {}
    for (const name of ${JSON.stringify(wanted)}) styles[name] = computed.getPropertyValue(name).trim()
    const rect = el.getBoundingClientRect()
    const text = (el.textContent || "").replace(/\\s+/g, " ").trim()
    return {
      tagName: el.tagName.toLowerCase(),
      id: el.id || "",
      className: typeof el.className === "string" ? el.className : "",
      text: text.length > 400 ? text.slice(0, 399) + "\\u2026" : text,
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      styles,
      count: all.length,
    }
  })()`)
  if (result === NOT_FOUND || result === undefined) throw missing(selector)
  return result as Inspected
}

type AXNode = {
  nodeId: string
  ignored?: boolean
  role?: { value?: string }
  name?: { value?: string }
  value?: { value?: unknown }
  childIds?: string[]
}

const SNAPSHOT_MAX_NODES = 400

/**
 * The accessibility tree, indented.
 *
 * Preferred over a screenshot for anything textual: it carries the exact strings,
 * the roles, and the structure, none of which survive a JPEG, and it costs a few
 * hundred tokens instead of an image. Ignored nodes are dropped — they are
 * presentational wrappers, and keeping them buries the real content.
 */
export async function snapshot(page: Page) {
  await page.surface.send("Accessibility.enable").catch(() => {})
  const result = await page.surface.send<{ nodes: AXNode[] }>("Accessibility.getFullAXTree")
  const byID = new Map(result.nodes.map((node) => [node.nodeId, node]))
  const root = result.nodes[0]
  if (!root) return "(the page exposes no accessibility tree)"

  const lines: string[] = []
  let truncated = false
  const walk = (node: AXNode, depth: number) => {
    if (lines.length >= SNAPSHOT_MAX_NODES) {
      truncated = true
      return
    }
    const role = node.role?.value
    const skip = node.ignored === true || role === undefined || role === "none" || role === "generic"
    const nextDepth = skip ? depth : depth + 1
    if (!skip) {
      const name = node.name?.value
      const value = node.value?.value
      const parts = [`${"  ".repeat(depth)}- ${role}`]
      if (name) parts.push(` ${JSON.stringify(name)}`)
      if (value !== undefined && value !== "") parts.push(` value=${JSON.stringify(String(value))}`)
      parts.push(` [uid=${node.nodeId}]`)
      lines.push(parts.join(""))
    }
    for (const childID of node.childIds ?? []) {
      const child = byID.get(childID)
      if (child) walk(child, nextDepth)
    }
  }
  walk(root, 0)
  if (truncated) lines.push(`  … tree truncated at ${SNAPSHOT_MAX_NODES} nodes`)
  return lines.join("\n")
}

export * as PreviewDom from "./dom"
