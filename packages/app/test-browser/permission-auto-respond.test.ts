import { expect, test } from "bun:test"
import type { PermissionRequest, Session } from "@trapgaint-ai/sdk/v2/client"
import { createMemo, createRoot } from "solid-js"
import { createPermissionReplies } from "@/context/permission-auto-respond"
import { sessionPermissionRequest } from "@/pages/session/composer/session-request-tree"

test("the composer shows a pending approval again as soon as an automatic reply fails", async () => {
  await createRoot(async (dispose) => {
    const pending = { id: "req", sessionID: "child" } as PermissionRequest
    const child = { id: "child", parentID: "root" } as Session
    const replies = createPermissionReplies()
    const visible = createMemo(() =>
      sessionPermissionRequest([child], { child: [pending] }, "root", (request) => !replies.active(request.id)),
    )
    expect(visible()).toBe(pending)
    const attempt = Promise.withResolvers<void>()
    const reply = replies.run(pending.id, () => attempt.promise)
    expect(visible()).toBeUndefined()
    attempt.reject(new Error("offline"))
    await expect(reply).rejects.toThrow("offline")
    expect(visible()).toBe(pending)
    dispose()
  })
})
