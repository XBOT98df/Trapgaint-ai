import { beforeEach, describe, expect, test } from "bun:test"

const src = await Bun.file(new URL("../public/oc-theme-preload.js", import.meta.url)).text()

const run = () => Function(src)()

const systemMode = (dark: boolean) => {
  Object.defineProperty(window, "matchMedia", {
    value: () => ({ matches: dark }) as MediaQueryList,
    configurable: true,
  })
}

beforeEach(() => {
  document.head.innerHTML = ""
  document.documentElement.removeAttribute("data-theme")
  document.documentElement.removeAttribute("data-color-scheme")
  document.documentElement.classList.add("dark")
  document.documentElement.style.colorScheme = ""
  localStorage.clear()
  systemMode(false)
})

describe("theme preload", () => {
  test("migrates legacy oc-1 to oc-2 before mount", () => {
    localStorage.setItem("trapgaint-theme-id", "oc-1")
    localStorage.setItem("trapgaint-theme-css-light", "--background-base:#fff;")
    localStorage.setItem("trapgaint-theme-css-dark", "--background-base:#000;")
    localStorage.setItem("trapgaint-color-scheme", "light")

    run()

    expect(document.documentElement.dataset.theme).toBe("oc-2")
    expect(document.documentElement.dataset.colorScheme).toBe("light")
    expect(localStorage.getItem("trapgaint-color-scheme")).toBe("light")
    expect(localStorage.getItem("trapgaint-theme-id")).toBe("oc-2")
    expect(localStorage.getItem("trapgaint-theme-css-light")).toBeNull()
    expect(localStorage.getItem("trapgaint-theme-css-dark")).toBeNull()
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("keeps cached css for non-default themes", () => {
    localStorage.setItem("trapgaint-theme-id", "nightowl")
    localStorage.setItem("trapgaint-color-scheme", "dark")
    localStorage.setItem("trapgaint-theme-css-dark", "--background-base:#000;")

    run()

    expect(document.documentElement.dataset.theme).toBe("nightowl")
    expect(document.getElementById("oc-theme-preload")?.textContent).toContain("--background-base:#000;")
  })

  test("preserves a saved Light choice across repeated startup on a dark system", () => {
    systemMode(true)
    localStorage.setItem("trapgaint-theme-id", "ayu")
    localStorage.setItem("trapgaint-color-scheme", "light")
    localStorage.setItem("trapgaint-theme-css-light", "--background-base:#fafafa;--text-base:#202020;")
    localStorage.setItem("trapgaint-theme-css-dark", "--background-base:#080808;--text-base:#eeeeee;")

    for (let restart = 0; restart < 2; restart++) {
      document.head.innerHTML = '<meta name="theme-color" content="#080808">'
      document.documentElement.classList.add("dark")
      run()

      expect(localStorage.getItem("trapgaint-color-scheme")).toBe("light")
      expect(document.documentElement.dataset.theme).toBe("ayu")
      expect(document.documentElement.dataset.colorScheme).toBe("light")
      expect(document.documentElement.style.colorScheme).toBe("light")
      expect(document.documentElement.classList.contains("dark")).toBe(false)
      expect(document.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe("#ffffff")
      expect(document.getElementById("oc-theme-preload")?.textContent).toContain("color-scheme:light")
      expect(document.getElementById("oc-theme-preload")?.textContent).toContain("--background-base:#fafafa;")
      expect(document.getElementById("oc-theme-preload")?.textContent).not.toContain("--background-base:#080808;")
    }
  })

  test("preserves a saved Dark choice on a light system", () => {
    localStorage.setItem("trapgaint-color-scheme", "dark")
    run()
    expect(localStorage.getItem("trapgaint-color-scheme")).toBe("dark")
    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
  })

  for (const dark of [false, true]) {
    test(`resolves System to ${dark ? "dark" : "light"} without replacing the preference`, () => {
      systemMode(dark)
      localStorage.setItem("trapgaint-color-scheme", "system")
      run()
      expect(localStorage.getItem("trapgaint-color-scheme")).toBe("system")
      expect(document.documentElement.dataset.colorScheme).toBe(dark ? "dark" : "light")
      expect(document.documentElement.classList.contains("dark")).toBe(dark)
    })
  }

  test("follows the system before a preference has been saved", () => {
    run()
    expect(localStorage.getItem("trapgaint-color-scheme")).toBeNull()
    expect(document.documentElement.dataset.colorScheme).toBe("light")
  })

  test("ignores invalid stored schemes and continues if local storage is unavailable", () => {
    localStorage.setItem("trapgaint-color-scheme", "invalid")
    run()
    expect(document.documentElement.dataset.colorScheme).toBe("light")
    expect(() =>
      Function(
        "localStorage",
        src,
      )({
        getItem: () => {
          throw new Error("storage unavailable")
        },
      }),
    ).not.toThrow()
    expect(document.documentElement.dataset.colorScheme).toBe("light")
  })
})
