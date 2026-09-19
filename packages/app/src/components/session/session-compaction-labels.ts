import { createMemo } from "solid-js"
import type { useLanguage } from "@/context/language"
import type { CompactionUsage } from "./session-compaction-metrics"

/**
 * The two lines a compaction ring says on hover, shared by the three places one is drawn:
 * the sidebar rows on either layout and the session header.
 *
 * The second line is the reason this exists. The denominator is not always the session
 * provider's own number — a gateway that resells a model routinely publishes no window for
 * it, and the reading is then measured against what the rest of the catalogue publishes for
 * that same model id (see `borrowLimit` in session-compaction-metrics.ts). A percentage
 * standing on a borrowed denominator has to say so, or it reads as a figure the provider
 * stands behind. Naming the budget also makes the number checkable: "4%" says nothing about
 * whether the window it divides by is plausible, and "968,000 token budget" does.
 *
 * A factory rather than a plain function because both formatters are locale-derived, and
 * constructing an `Intl.NumberFormat` per row per render is what the memo it replaces was
 * already avoiding.
 */
export function createCompactionLabels(language: ReturnType<typeof useLanguage>) {
  /* No decimals: the reading itself carries one, which is more precision than a tooltip on a
     12px ring needs. Intl rather than `${n}%` because the sign leads the number in Turkish and
     Persian and several locales use a different digit set. */
  const percentFormat = createMemo(
    () => new Intl.NumberFormat(language.intl(), { style: "percent", maximumFractionDigits: 0 }),
  )
  const tokenFormat = createMemo(() => new Intl.NumberFormat(language.intl()))

  return (usage: CompactionUsage) => {
    const budget = tokenFormat().format(usage.budget)
    return {
      used: language.t("sidebar.session.contextUsed", { percent: percentFormat().format(usage.percent / 100) }),
      budget: usage.borrowed
        ? language.t("sidebar.session.contextBudgetBorrowed", { budget, provider: usage.providerID })
        : language.t("sidebar.session.contextBudget", { budget }),
    }
  }
}
