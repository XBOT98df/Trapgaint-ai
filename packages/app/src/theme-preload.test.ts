import { beforeEach, describe, expect, test } from "bun:test"

const src = await Bun.file(new URL("../public/oc-theme-preload.js", import.meta.url)).text()

const run = () => Function(src)()

beforeEach(() => {
  document.head.innerHTML = ""
  document.documentElement.removeAttribute("data-theme")
  document.documentElement.removeAttribute("data-color-scheme")
  document.documentElement.removeAttribute("data-platform")
  document.documentElement.removeAttribute("data-native-mobile")
  document.documentElement.removeAttribute("class")
  document.documentElement.removeAttribute("style")
  localStorage.clear()
  Object.defineProperty(window, "matchMedia", {
    value: () =>
      ({
        matches: false,
      }) as MediaQueryList,
    configurable: true,
  })
})

describe("theme preload", () => {
  test("keeps the desktop dark by default even on a light system", () => {
    document.documentElement.dataset.platform = "desktop"

    run()

    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(localStorage.getItem("trapgaint-color-scheme")).toBe("dark")
  })

  test.each(["light", "system"])("preloads the desktop's light tokens for %s preference", (scheme) => {
    document.documentElement.dataset.platform = "desktop"
    document.documentElement.className = "dark"
    localStorage.setItem("trapgaint-theme-id", "nightowl")
    localStorage.setItem("trapgaint-color-scheme", scheme)
    localStorage.setItem("trapgaint-theme-css-light", "--background-base:#fff;")
    localStorage.setItem("trapgaint-theme-css-dark", "--background-base:#000;")

    run()

    expect(document.documentElement.dataset.colorScheme).toBe("light")
    expect(document.documentElement.classList.contains("dark")).toBe(false)
    expect(document.getElementById("oc-theme-preload")?.textContent).toContain("--background-base:#fff;")
    expect(localStorage.getItem("trapgaint-color-scheme")).toBe(scheme)
  })

  test("retains the dark appearance of the web entrypoint", () => {
    localStorage.setItem("trapgaint-color-scheme", "light")

    run()

    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(localStorage.getItem("trapgaint-color-scheme")).toBe("dark")
  })

  test.each([
    [null, false, "system", "light"],
    [null, true, "system", "dark"],
    ["light", true, "light", "light"],
    ["dark", false, "dark", "dark"],
    ["system", false, "system", "light"],
    ["system", true, "system", "dark"],
  ] as const)("preloads the Android preference %s on a system with dark mode %s", (saved, dark, scheme, mode) => {
    const root = document.documentElement
    root.setAttribute("data-native-mobile", "")
    root.style.setProperty("--shell-bg-light", "#f8f8f6")
    root.style.setProperty("--shell-bg-dark", "#1f1e1b")
    document.head.innerHTML = '<meta name="theme-color" content="">'
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: dark }) })
    if (saved) localStorage.setItem("trapgaint-color-scheme", saved)

    run()

    expect(localStorage.getItem("trapgaint-color-scheme")).toBe(scheme)
    expect(root.dataset.colorScheme).toBe(mode)
    expect(root.classList.contains("dark")).toBe(mode === "dark")
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe(
      mode === "dark" ? "#1f1e1b" : "#f8f8f6",
    )
  })

  test("migrates legacy oc-1 to oc-2 before mount", () => {
    localStorage.setItem("trapgaint-theme-id", "oc-1")
    localStorage.setItem("trapgaint-theme-css-light", "--background-base:#fff;")
    localStorage.setItem("trapgaint-theme-css-dark", "--background-base:#000;")

    run()

    expect(document.documentElement.dataset.theme).toBe("oc-2")
    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(localStorage.getItem("trapgaint-theme-id")).toBe("oc-2")
    expect(localStorage.getItem("trapgaint-theme-css-light")).toBeNull()
    expect(localStorage.getItem("trapgaint-theme-css-dark")).toBeNull()
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("keeps cached css for non-default themes", () => {
    localStorage.setItem("trapgaint-theme-id", "nightowl")
    localStorage.setItem("trapgaint-theme-css-dark", "--background-base:#000;")

    run()

    expect(document.documentElement.dataset.theme).toBe("nightowl")
    expect(document.getElementById("oc-theme-preload")?.textContent).toContain("--background-base:#000;")
  })
})
