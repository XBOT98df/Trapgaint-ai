import { describe, expect, it } from "bun:test"
import { Cron } from "@/tool/cron"

/** Dates are built with the local-time constructor on purpose: cron here is local
 *  time, and a UTC literal would move the expected answer with the test machine. */
function at(year: number, month: number, day: number, hour = 0, minute = 0, second = 0) {
  return new Date(year, month - 1, day, hour, minute, second)
}

describe("Cron.parse", () => {
  it("rejects anything that is not five fields", () => {
    expect(() => Cron.parse("* * * *")).toThrow(/5 fields/)
    expect(() => Cron.parse("0 0 * * * *")).toThrow(/5 fields/)
  })

  it("rejects values outside a field's range", () => {
    expect(() => Cron.parse("60 * * * *")).toThrow(/minute must be 0-59/)
    expect(() => Cron.parse("* 24 * * *")).toThrow(/hour must be 0-23/)
    expect(() => Cron.parse("* * 0 * *")).toThrow(/day of month must be 1-31/)
  })

  it("rejects backwards ranges, empty lists and bad steps", () => {
    expect(() => Cron.parse("* 9-5 * * *")).toThrow(/runs backwards/)
    expect(() => Cron.parse("1,,2 * * * *")).toThrow(/empty minute/)
    expect(() => Cron.parse("*/0 * * * *")).toThrow(/positive integer/)
  })

  it("expands stars, steps, ranges and lists", () => {
    expect(Cron.parse("*/15 * * * *").minute).toEqual(new Set([0, 15, 30, 45]))
    expect(Cron.parse("5/10 * * * *").minute).toEqual(new Set([5, 15, 25, 35, 45, 55]))
    expect(Cron.parse("0 9-11 * * *").hour).toEqual(new Set([9, 10, 11]))
    expect(Cron.parse("0 0 1,15 * *").dayOfMonth).toEqual(new Set([1, 15]))
    expect(Cron.parse("* * * * *").hour.size).toBe(24)
  })

  it("takes month and day names", () => {
    expect(Cron.parse("0 9 * mar *").month).toEqual(new Set([3]))
    expect(Cron.parse("0 9 * * mon-fri").dayOfWeek).toEqual(new Set([1, 2, 3, 4, 5]))
  })

  it("treats 7 and 0 as the same Sunday", () => {
    expect(Cron.parse("0 9 * * 7").dayOfWeek).toEqual(new Set([0, 7]))
    expect(Cron.matches(Cron.parse("0 9 * * 7"), at(2026, 8, 16, 9, 0))).toBe(true)
  })

  // `Number("")` is 0, so an empty range endpoint used to pass the range check as a
  // legitimate zero: "-1" split into ["", "1"] and parsed as the range 0-1. A schedule the
  // user never wrote then ran at 00:00 and 00:01, and `explain` called the expression
  // valid. Same class: "1-2-3" quietly dropped the trailing part and became 1-2.
  it("rejects malformed ranges instead of reading them as zero", () => {
    expect(() => Cron.parse("-1 * * * *")).toThrow(/minute/)
    expect(() => Cron.parse("* -5 * * *")).toThrow(/hour/)
    expect(() => Cron.parse("0 9 * * -3")).toThrow(/day of week/)
    expect(() => Cron.parse("1- * * * *")).toThrow(/minute/)
    expect(() => Cron.parse("1-2-3 * * * *")).toThrow(/minute/)
    expect(Cron.safeParse("-1 * * * *")).toBeUndefined()
  })

  it("safeParse and explain replace the throw", () => {
    expect(Cron.safeParse("nope")).toBeUndefined()
    expect(Cron.safeParse("0 9 * * *")?.source).toBe("0 9 * * *")
    expect(Cron.explain("0 9 * * *")).toContain("valid cron")
    expect(Cron.explain("70 * * * *")).toContain("minute must be 0-59")
  })
})

describe("Cron.next", () => {
  it("lands on the next matching minute, strictly after `from`", () => {
    const every15 = Cron.parse("*/15 * * * *")
    expect(Cron.next(every15, at(2026, 8, 15, 10, 7, 30))).toEqual(at(2026, 8, 15, 10, 15))
    // Already on a match: the next one, not this one.
    expect(Cron.next(every15, at(2026, 8, 15, 10, 15, 0))).toEqual(at(2026, 8, 15, 10, 30))
  })

  it("rolls forward across days, months and years", () => {
    expect(Cron.next(Cron.parse("0 9 * * *"), at(2026, 8, 15, 10, 0))).toEqual(at(2026, 8, 16, 9, 0))
    expect(Cron.next(Cron.parse("0 0 1 * *"), at(2026, 8, 15, 10, 0))).toEqual(at(2026, 9, 1, 0, 0))
    expect(Cron.next(Cron.parse("0 0 1 1 *"), at(2026, 8, 15, 10, 0))).toEqual(at(2027, 1, 1, 0, 0))
  })

  it("skips the weekend for a weekday schedule", () => {
    // 2026-08-15 is a Saturday.
    expect(Cron.next(Cron.parse("0 9 * * 1-5"), at(2026, 8, 15, 10, 0))).toEqual(at(2026, 8, 17, 9, 0))
  })

  it("reaches Feb 29 on a leap year", () => {
    expect(Cron.next(Cron.parse("0 12 29 2 *"), at(2026, 8, 15))).toEqual(at(2028, 2, 29, 12, 0))
  })

  it("returns undefined for a date that never happens", () => {
    expect(Cron.next(Cron.parse("0 0 30 2 *"), at(2026, 8, 15))).toBeUndefined()
    expect(Cron.next(Cron.parse("0 0 31 4 *"), at(2026, 8, 15))).toBeUndefined()
  })

  it("ORs the two day fields when both are restricted", () => {
    // 2026-09-01 is a Tuesday, so the day-of-month arm is what matches.
    const expr = Cron.parse("0 0 1 * sun")
    expect(Cron.next(expr, at(2026, 8, 31, 12, 0))).toEqual(at(2026, 9, 1, 0, 0))
    // ...and the next Sunday matches even though it is not the 1st.
    expect(Cron.next(expr, at(2026, 9, 1, 0, 0))).toEqual(at(2026, 9, 6, 0, 0))
  })
})

describe("Cron.matches", () => {
  it("agrees with next() on the minute it returns", () => {
    for (const source of ["*/15 * * * *", "0 9 * * 1-5", "30 14 5 3 *", "0 0 1 * sun"]) {
      const expr = Cron.parse(source)
      const fire = Cron.next(expr, at(2026, 8, 15, 10, 7))!
      expect(Cron.matches(expr, fire)).toBe(true)
    }
  })

  it("does not match a minute the expression excludes", () => {
    expect(Cron.matches(Cron.parse("0 9 * * *"), at(2026, 8, 15, 9, 1))).toBe(false)
  })
})

describe("Cron.until", () => {
  const now = at(2026, 8, 15, 10, 0)
  it("phrases the wait the way the user reads it", () => {
    expect(Cron.until(at(2026, 8, 15, 10, 4), now)).toBe("in 4m")
    expect(Cron.until(at(2026, 8, 15, 12, 10), now)).toBe("in 2h 10m")
    expect(Cron.until(at(2026, 8, 15, 13, 0), now)).toBe("in 3h")
    expect(Cron.until(at(2026, 8, 17, 10, 0), now)).toBe("in 2d")
    expect(Cron.until(at(2026, 8, 17, 15, 0), now)).toBe("in 2d 5h")
    expect(Cron.until(at(2026, 8, 15, 9, 0), now)).toBe("now")
  })
})
