import { describe, expect, test } from "bun:test"
import { DESKTOP_NATIVE_LOCALES } from "./desktop-native"
import { dict } from "./fr"
import { withWorkbench, workbenchEnglish } from "./workbench"

describe("Agents window translations", () => {
  test("each app locale exposes every label and preserves its placeholders", async () => {
    const placeholders = (text: string) => [...text.matchAll(/{{\s*([^}]+?)\s*}}/g)].map((match) => match[1]).sort()
    for (const locale of DESKTOP_NATIVE_LOCALES) {
      const module: { dict: Record<string, string> } = await import(`./${locale}.ts`)
      for (const [key, source] of Object.entries(workbenchEnglish)) {
        const value = module.dict[key]
        expect(value?.trim(), `${locale}: ${key}`).toBeTruthy()
        expect(placeholders(value), `${locale}: ${key}`).toEqual(placeholders(source))
      }
    }
  })

  test("applies English fallbacks, existing local terms and specific translations in that order", () => {
    expect(withWorkbench({})).toEqual(workbenchEnglish)
    expect(withWorkbench({ "desktop.menu.copy": dict["desktop.menu.copy"] })["workbench.chat.copy"]).toBe(
      dict["desktop.menu.copy"],
    )
    expect(
      withWorkbench({ "desktop.menu.copy": "Copy", "workbench.chat.copy": dict["workbench.chat.copy"] })[
        "workbench.chat.copy"
      ],
    ).toBe(dict["workbench.chat.copy"])
  })
})
