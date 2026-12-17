import { describe, expect, test } from "bun:test"
import { OauthCallbackPage } from "../src/oauth/page"

describe("OauthCallbackPage", () => {
  test("uses the desktop TrapGaint mark on every standalone sign-in page", async () => {
    const svg = await Bun.file(new URL("../../app/public/Trapgaint.svg", import.meta.url)).text()
    const path = svg.match(/ d="([^"]+)"/)?.[1]
    expect(path).toBeTruthy()
    const pages = [
      OauthCallbackPage.success({ provider: "MCP" }),
      OauthCallbackPage.error("Canceled"),
      OauthCallbackPage.bootstrap({ tokenPath: "/token" }),
    ]
    for (const html of pages) {
      expect(html).toContain(`d="${path}"`)
      expect(html).toMatch(/<\/svg>\s*TrapGaint\s*<\/div>/)
      expect(html).toContain('href="data:image/svg+xml,')
      expect(html).not.toContain('viewBox="0 0 234 42"')
    }
  })

  test("escapes bootstrap options embedded in the inline script", () => {
    const html = OauthCallbackPage.bootstrap({
      provider: `xAI</script><script>alert("provider")</script>`,
      tokenPath: `/token</script><script>alert("path")</script>`,
    })

    expect(html.match(/<\/script>/g)).toHaveLength(1)
    expect(html).toContain(`xAI\\u003c/script>\\u003cscript>alert(\\\"provider\\\")\\u003c/script>`)
    expect(html).toContain(`/token\\u003c/script>\\u003cscript>alert(\\\"path\\\")\\u003c/script>`)
  })
})
