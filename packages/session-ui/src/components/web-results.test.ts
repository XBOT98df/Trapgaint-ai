import { describe, expect, test } from "bun:test"
import { searchResults, webUrl } from "./web-results"

describe("web search references", () => {
  test("pairs provider titles with their result URLs and ignores links inside excerpts", () => {
    const output = [
      "Title: Fetch Standard",
      "Published Date: 2026-01-01",
      "URL: https://fetch.spec.whatwg.org/",
      "Text: See https://example.org/other",
      "Title: Fetch API",
      "URL: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API",
    ].join("\r\n")
    expect(searchResults(output).map((item) => [item.title, item.url.hostname])).toEqual([
      ["Fetch Standard", "fetch.spec.whatwg.org"],
      ["Fetch API", "developer.mozilla.org"],
    ])
  })

  test("retains Markdown titles, removes duplicates, and keeps untitled links", () => {
    const results = searchResults("[Example](https://example.com) https://example.com/ and http://example.org/page.")
    expect(results.map((item) => [item.title, item.url.href])).toEqual([
      ["Example", "https://example.com/"],
      ["", "http://example.org/page"],
    ])
  })

  test("keeps every labeled URL even when a title is missing", () => {
    const results = searchResults("Title: One\nURL: https://one.test\nURL: https://two.test\nURL: https://three.test")
    expect(results.map((item) => item.title)).toEqual(["One", "", ""])
  })

  test("reads structured search results, including URLs containing parentheses", () => {
    const url = "https://example.com/a_(b)"
    const results = searchResults(JSON.stringify({ results: [{ url, title: "A" }, { url: "file:///tmp" }] }))
    expect(results.map((item) => [item.title, item.url.href])).toEqual([["A", url]])
  })

  test("ignores malformed and non-web URLs", () => {
    expect(webUrl("javascript:alert(1)")).toBeUndefined()
    expect(webUrl("file:///tmp")).toBeUndefined()
    expect(webUrl("https://user:pass@example.com/")).toBeUndefined()
    expect(searchResults("Nothing here. https://#invalid")).toEqual([])
    expect(searchResults("")).toEqual([])
  })
})
