import { describe, expect, test } from "bun:test"
import type { Message } from "@trapgaint-ai/sdk/v2/client"
import { getCompactionUsage, usableBeforeCompaction } from "./session-compaction-metrics"

const assistant = (
  id: string,
  tokens: Partial<{ input: number; output: number; reasoning: number; read: number; write: number; total: number }>,
  providerID = "anthropic",
  modelID = "claude-opus-5",
) =>
  ({
    id,
    role: "assistant",
    providerID,
    modelID,
    cost: 0,
    tokens: {
      input: tokens.input ?? 0,
      output: tokens.output ?? 0,
      reasoning: tokens.reasoning ?? 0,
      total: tokens.total,
      cache: { read: tokens.read ?? 0, write: tokens.write ?? 0 },
    },
    time: { created: 1 },
  }) as unknown as Message

const user = (id: string) => ({ id, role: "user", cost: 0, time: { created: 1 } }) as unknown as Message

const catalogue = (limit: { context: number; input?: number; output: number }, name = "Opus 5") =>
  new Map([["anthropic", { models: { "claude-opus-5": { name, limit } } }]])

describe("usableBeforeCompaction", () => {
  test("subtracts the whole output allowance when the model has no separate input limit", () => {
    /* 200k window, 64k output: OUTPUT_TOKEN_MAX caps the reservation at 32k. */
    expect(usableBeforeCompaction({ context: 200_000, output: 64_000 })).toBe(168_000)
  })

  test("subtracts only the compaction buffer when the model publishes an input limit", () => {
    expect(usableBeforeCompaction({ context: 272_000, input: 200_000, output: 64_000 })).toBe(180_000)
  })

  test("a small output allowance shrinks the buffer on the input-limit branch", () => {
    /* min(COMPACTION_BUFFER, maxOutput) — an 8k-output model only gives up 8k. */
    expect(usableBeforeCompaction({ context: 100_000, input: 90_000, output: 8_000 })).toBe(82_000)
  })

  test("an explicit reserved value replaces both defaults", () => {
    expect(usableBeforeCompaction({ context: 200_000, output: 64_000 }, { reserved: 50_000 })).toBe(150_000)
    expect(usableBeforeCompaction({ context: 272_000, input: 200_000, output: 64_000 }, { reserved: 50_000 })).toBe(
      150_000,
    )
  })

  test("never goes negative, and a model with no window has no budget", () => {
    expect(usableBeforeCompaction({ context: 10_000, output: 64_000 })).toBe(0)
    expect(usableBeforeCompaction({ context: 0, output: 64_000 })).toBe(0)
  })
})

describe("getCompactionUsage", () => {
  const providers = catalogue({ context: 200_000, output: 64_000 })

  test("measures against the compaction threshold, not the raw window", () => {
    const usage = getCompactionUsage({
      messages: [assistant("a1", { input: 100_000, output: 4_000 })],
      providers,
    })

    /* 104k of a 168k budget. The same session reads 52% against the raw 200k window, which is
       the number `session-context-metrics.ts` shows — this one is nearly ten points further
       along, because the threshold is what the runtime actually compacts at. */
    expect(usage?.used).toBe(104_000)
    expect(usage?.budget).toBe(168_000)
    expect(usage?.percent).toBe(61.9)
    expect(usage?.modelLabel).toBe("Opus 5")
  })

  test("excludes reasoning tokens, which are billed but never re-sent", () => {
    const usage = getCompactionUsage({
      messages: [assistant("a1", { input: 80_000, output: 4_000, reasoning: 30_000 })],
      providers,
    })

    expect(usage?.used).toBe(84_000)
  })

  test("prefers the provider's own total when it reports one", () => {
    const usage = getCompactionUsage({
      messages: [assistant("a1", { input: 1, output: 1, total: 42_000 })],
      providers,
    })

    expect(usage?.used).toBe(42_000)
  })

  test("counts cache reads and writes, which do occupy the next request", () => {
    const usage = getCompactionUsage({
      messages: [assistant("a1", { input: 2_000, output: 1_000, read: 60_000, write: 21_000 })],
      providers,
    })

    expect(usage?.used).toBe(84_000)
  })
  test("reads the last assistant that reported anything, ignoring the turn in flight", () => {
    const usage = getCompactionUsage({
      messages: [
        assistant("a1", { input: 150_000 }),
        user("u1"),
        assistant("a2", { input: 30_000 }),
        assistant("a3", {}),
        user("u2"),
      ],
      providers,
    })

    /* a3 is the step nothing has billed yet, so a2 is the freshest real occupancy — and
       occupancy goes down after a compaction, so this must not be a running maximum. */
    expect(usage?.used).toBe(30_000)
  })

  test("caps at 100% once a session is past the threshold", () => {
    const usage = getCompactionUsage({
      messages: [assistant("a1", { input: 400_000 })],
      providers,
    })

    expect(usage?.percent).toBe(100)
  })

  test("nothing to show when auto-compaction is off — the request fails instead", () => {
    expect(
      getCompactionUsage({
        messages: [assistant("a1", { input: 100_000 })],
        providers,
        compaction: { auto: false },
      }),
    ).toBeUndefined()
  })

  test("nothing to show without a billed step, a known model, or a published window", () => {
    expect(getCompactionUsage({ messages: [], providers })).toBeUndefined()
    expect(getCompactionUsage({ messages: [user("u1"), assistant("a1", {})], providers })).toBeUndefined()
    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 })] })).toBeUndefined()
    expect(
      getCompactionUsage({
        messages: [assistant("a1", { input: 10 })],
        providers: catalogue({ context: 0, output: 64_000 }),
      }),
    ).toBeUndefined()
  })

  test("falls back to the model id when the catalogue carries no display name", () => {
    const nameless = new Map([
      ["anthropic", { models: { "claude-opus-5": { limit: { context: 200_000, output: 8_000 } } } }],
    ])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 })], providers: nameless })?.modelLabel).toBe(
      "claude-opus-5",
    )
  })

  test("names the provider the reading was taken on, and reports the window as its own", () => {
    const usage = getCompactionUsage({ messages: [assistant("a1", { input: 10 })], providers })

    expect(usage?.providerID).toBe("anthropic")
    expect(usage?.borrowed).toBe(false)
  })
})

/* A gateway that resells a model usually lists it with `{ context: 0, output: 0 }` — it never
   filled the field in. That is what a real session hit: the ring drew nothing at all, because the
   provider the session runs on publishes no window even though 16 others in the same catalogue
   publish one for that exact model id. */
describe("a model whose own provider publishes no window", () => {
  const resold = (own: { context: number; output: number }, others: Array<{ context: number; output: number }>) =>
    new Map([
      ["kenf", { models: { "claude-opus-5": { name: "claude-opus-5", limit: own } } }],
      ...others.map(
        (limit, index) => [`gateway-${index}`, { models: { "claude-opus-5": { name: "Opus 5", limit } } }] as const,
      ),
    ])

  test("borrows the window the rest of the catalogue agrees on", () => {
    const providers = resold({ context: 0, output: 0 }, [
      { context: 1_000_000, output: 128_000 },
      { context: 1_000_000, output: 128_000 },
    ])

    const usage = getCompactionUsage({ messages: [assistant("a1", { total: 42_558 }, "kenf")], providers })

    /* 1M minus the 32k output reservation, which is what the session will really be compacted at. */
    expect(usage?.budget).toBe(968_000)
    expect(usage?.used).toBe(42_558)
    expect(usage?.percent).toBe(4.4)
  })

  test("keeps the label from the session's own provider entry, not the donor's", () => {
    const providers = resold({ context: 0, output: 0 }, [{ context: 1_000_000, output: 128_000 }])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })?.modelLabel).toBe(
      "claude-opus-5",
    )
  })

  test("agreement wins, so one gateway cannot redefine the model", () => {
    const providers = resold({ context: 0, output: 0 }, [
      { context: 200_000, output: 64_000 },
      { context: 200_000, output: 64_000 },
      { context: 5_000_000, output: 64_000 },
    ])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })?.budget).toBe(168_000)
  })

  test("the largest window breaks a tie", () => {
    const providers = resold({ context: 0, output: 0 }, [
      { context: 200_000, output: 64_000 },
      { context: 1_000_000, output: 64_000 },
    ])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })?.budget).toBe(968_000)
  })

  test("its own numbers are preferred whenever it publishes any", () => {
    const providers = resold({ context: 200_000, output: 64_000 }, [{ context: 1_000_000, output: 128_000 }])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })?.budget).toBe(168_000)
  })

  /* The percentage is only honest if the denominator is visible, so a borrowed window has to be
     flagged and its provider named — that pair is what the tooltip's second line is built from. */
  test("says the window was borrowed, and on which provider", () => {
    const providers = resold({ context: 0, output: 0 }, [{ context: 1_000_000, output: 128_000 }])

    const usage = getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })
    expect(usage?.borrowed).toBe(true)
    expect(usage?.providerID).toBe("kenf")
  })

  test("does not claim a borrow when the provider published the window itself", () => {
    const providers = resold({ context: 200_000, output: 64_000 }, [{ context: 1_000_000, output: 128_000 }])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })?.borrowed).toBe(false)
  })

  test("nothing to show when no provider in the catalogue publishes a window", () => {
    const providers = resold({ context: 0, output: 0 }, [{ context: 0, output: 0 }])

    expect(getCompactionUsage({ messages: [assistant("a1", { input: 10 }, "kenf")], providers })).toBeUndefined()
  })
})

/* This module hardcodes two numbers that live in the runtime, because the rule is applied
   server-side and nothing on the wire reports it. Neither constant is going to change often,
   which is exactly why a change would go unnoticed: the ring would keep drawing, just against
   the wrong denominator. These read the runtime source and fail loudly instead. */
describe("the constants mirrored from the runtime", () => {
  const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text()

  test("COMPACTION_BUFFER still matches session/overflow.ts", async () => {
    expect(await read("../../../../trapgaint/src/session/overflow.ts")).toContain("COMPACTION_BUFFER = 20_000")
  })

  test("OUTPUT_TOKEN_MAX still matches provider/transform.ts", async () => {
    expect(await read("../../../../trapgaint/src/provider/transform.ts")).toContain("OUTPUT_TOKEN_MAX = 32_000")
  })
})
