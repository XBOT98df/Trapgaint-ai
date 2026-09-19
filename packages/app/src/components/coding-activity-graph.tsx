import { For, Show, createMemo } from "solid-js"
import { createQuery } from "@tanstack/solid-query"
import { useSDK } from "@/context/sdk"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"

const WEEKS_COUNT = 52
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

type DayData = {
  date: Date
  dateString: string
  displayDate: string
  count: number
  level: 0 | 1 | 2 | 3 | 4
  isFuture: boolean
  isToday: boolean
  isTopActive: boolean
  isBottomActive: boolean
  isLeftActive: boolean
  isRightActive: boolean
}

type WeekData = {
  days: DayData[]
  monthLabel?: string
}

export function CodingActivityGraph() {
  const sdk = useSDK()

  const sessionsQuery = createQuery(() => ({
    queryKey: ["allSessionsActivity", sdk().directory],
    queryFn: async () => {
      try {
        const res = await sdk().client.session.list({ limit: 200 })
        return res.data ?? []
      } catch {
        return []
      }
    },
    refetchInterval: 30000,
  }))

  const activity = createMemo(() => {
    const sessions = sessionsQuery.data ?? []
    const realCounts = new Map<string, number>()

    for (const s of sessions) {
      const time = s.time?.created
      if (!time) continue
      const d = typeof time === "number" ? new Date(time) : new Date(time)
      if (isNaN(d.getTime())) continue
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
      realCounts.set(key, (realCounts.get(key) ?? 0) + 1)
    }

    const today = new Date()
    today.setHours(23, 59, 59, 999)
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`

    // End on the Saturday of the current week
    const end = new Date(today)
    end.setDate(end.getDate() + (6 - end.getDay()))

    // Total days: WEEKS_COUNT * 7
    const totalDays = WEEKS_COUNT * 7
    const start = new Date(end)
    start.setDate(start.getDate() - totalDays + 1)
    start.setHours(0, 0, 0, 0)

    const rawWeeks: { days: DayData[]; dayOne: Date | null }[] = []
    const cur = new Date(start)

    for (let w = 0; w < WEEKS_COUNT; w++) {
      const currentWeek: DayData[] = []
      let dayOne: Date | null = null

      for (let d = 0; d < 7; d++) {
        const dateCopy = new Date(cur)
        const isFuture = dateCopy.getTime() > today.getTime()
        const key = `${dateCopy.getFullYear()}-${String(dateCopy.getMonth() + 1).padStart(2, "0")}-${String(dateCopy.getDate()).padStart(2, "0")}`

        if (dateCopy.getDate() === 1) {
          dayOne = dateCopy
        }

        let count = 0
        if (!isFuture) {
          const real = realCounts.get(key)
          if (real !== undefined && real > 0) {
            count = real
          }
        }

        let level: 0 | 1 | 2 | 3 | 4 = 0
        if (count >= 5) level = 4
        else if (count >= 3) level = 3
        else if (count >= 2) level = 2
        else if (count >= 1) level = 1

        const displayDate = dateCopy.toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        })

        currentWeek.push({
          date: dateCopy,
          dateString: key,
          displayDate,
          count,
          level,
          isFuture,
          isToday: key === todayKey,
          isTopActive: false,
          isBottomActive: false,
          isLeftActive: false,
          isRightActive: false,
        })

        cur.setDate(cur.getDate() + 1)
      }

      rawWeeks.push({ days: currentWeek, dayOne })
    }

    for (let w = 0; w < WEEKS_COUNT; w++) {
      for (let d = 0; d < 7; d++) {
        const day = rawWeeks[w].days[d]
        if (day.level > 0) {
          day.isTopActive = d > 0 && rawWeeks[w].days[d - 1].level > 0
          day.isBottomActive = d < 6 && rawWeeks[w].days[d + 1].level > 0
          day.isLeftActive = w > 0 && rawWeeks[w - 1].days[d].level > 0
          day.isRightActive = w < WEEKS_COUNT - 1 && rawWeeks[w + 1].days[d].level > 0
        }
      }
    }

    const weeks: WeekData[] = []
    for (let w = 0; w < WEEKS_COUNT; w++) {
      const week = rawWeeks[w]
      let monthLabel: string | undefined

      if (week.dayOne && WEEKS_COUNT - w >= 2) {
        monthLabel = MONTH_NAMES[week.dayOne.getMonth()]
      } else if (w === 0) {
        const hasUpcomingFirst = rawWeeks.slice(0, 3).some((wk) => wk.dayOne !== null)
        if (!hasUpcomingFirst) {
          monthLabel = MONTH_NAMES[week.days[0].date.getMonth()]
        }
      }

      weeks.push({
        days: week.days,
        monthLabel,
      })
    }

    return { weeks }
  })

  return (
    <div class="w-full rounded-[10px] border border-v2-border-border-base bg-transparent p-3.5 sm:p-4 select-none">
      {/* Header */}
      <div class="flex items-center justify-between mb-2.5">
        <h3 class="text-[15px] font-semibold tracking-[-0.2px] text-v2-text-text-base">
          Active Tasks
        </h3>
        <span class="text-[13px] font-normal text-v2-text-text-muted">
          Daily
        </span>
      </div>

      {/* Month labels along the top */}
      <div class="flex w-full text-[11px] text-v2-text-text-muted select-none mb-1.5 h-4 relative">
        <For each={activity().weeks}>
          {(week) => (
            <div class="flex-1 min-w-0 relative">
              <Show when={week.monthLabel}>
                <span class="absolute left-0 top-0 whitespace-nowrap">
                  {week.monthLabel}
                </span>
              </Show>
            </div>
          )}
        </For>
      </div>

      {/* Hexagonal honeycomb heatmap */}
      <div class="w-full flex items-start">
        {/* Shared glass-sheen gradient, defined once */}
        <svg width="0" height="0" class="absolute">
          <defs>
            <linearGradient id="hexGlass" x1="4.189" x2="19.811" y1="4.189" y2="19.811" gradientUnits="userSpaceOnUse">
              <stop offset="0" stop-color="#fff" stop-opacity=".55" />
              <stop offset=".5" stop-color="#fff" stop-opacity="0" />
              <stop offset="1" stop-color="#fff" stop-opacity=".2" />
            </linearGradient>
          </defs>
        </svg>
        <For each={activity().weeks}>
          {(week, i) => (
            <div class="flex-1 min-w-0 flex flex-col">
              {/* Half-cell vertical offset on alternate columns for the honeycomb interlock */}
              <Show when={i() % 2 === 1}>
                <div class="w-full aspect-[2/1]" />
              </Show>
              <For each={week.days}>
                {(day) => (
                  <TooltipV2
                    class="w-full flex"
                    value={
                      <div class="flex flex-col gap-0.5 text-left py-0.5">
                        <span class="font-medium text-[12px] text-v2-text-text-base">
                          {day.count === 0
                            ? "No activity"
                            : `${day.count} ${day.count === 1 ? "session" : "sessions"}`}
                        </span>
                        <span class="text-[11px] text-v2-text-text-muted">{day.displayDate}</span>
                      </div>
                    }
                    placement="top"
                  >
                    <div class="w-[116%] shrink-0 aspect-square -my-[7%] cursor-pointer select-none group">
                      <svg
                        viewBox="0 0 24 24"
                        class="w-full h-full overflow-visible transition-all duration-150 group-hover:brightness-125 group-hover:z-10"
                      >
                        {/* Base hexagon: level color, or transparent with hairline stroke when empty */}
                        <path
                          d="M17,22H7c-0.556,0-1.066-0.307-1.326-0.798l-4.5-8.5c-0.232-0.439-0.232-0.964,0-1.403l4.5-8.5C5.934,2.307,6.444,2,7,2h10c0.556,0,1.066,0.307,1.326,0.798l4.5,8.5c0.232,0.439,0.232,0.964,0,1.403l-4.5,8.5C18.066,21.693,17.556,22,17,22z"
                          classList={{
                            "fill-transparent stroke-v2-border-border-muted/20": day.isFuture,
                            // The active (today) empty hex wears a darker, always-on
                            // outline so it stands out against the faint grid.
                            "fill-transparent stroke-v2-text-text-muted": !day.isFuture && day.level === 0 && day.isToday,
                            "fill-transparent stroke-v2-border-border-muted/50 group-hover:stroke-v2-border-border-strong": !day.isFuture && day.level === 0 && !day.isToday,
                            // A filled today hex keeps its colour but gains the same outline ring.
                            "fill-[#FE7BBF]": day.level === 1,
                            "fill-[#EC2B7A]": day.level === 2,
                            "fill-[#A8D419]": day.level === 3,
                            "fill-[#CEFF32]": day.level === 4,
                            "stroke-transparent": day.level > 0 && !day.isToday,
                            "stroke-v2-text-text-muted": day.level > 0 && day.isToday,
                          }}
                          stroke-width={day.isToday ? "1.5" : "1"}
                          vector-effect="non-scaling-stroke"
                        />
                        {/* Glass sheen overlay, only on filled hexes */}
                        <Show when={day.level > 0}>
                          <path
                            d="M17,22H7c-0.556,0-1.066-0.307-1.326-0.798l-4.5-8.5c-0.232-0.439-0.232-0.964,0-1.403l4.5-8.5C5.934,2.307,6.444,2,7,2h10c0.556,0,1.066,0.307,1.326,0.798l4.5,8.5c0.232,0.439,0.232,0.964,0,1.403l-4.5,8.5C18.066,21.693,17.556,22,17,22z"
                            fill="url(#hexGlass)"
                          />
                        </Show>
                      </svg>
                    </div>
                  </TooltipV2>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
    </div>
  )
}
