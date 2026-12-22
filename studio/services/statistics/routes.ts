/* The statistics page asks one question, and it only ever reads. */
import { isDay } from "../../../src/lib/activity"
import { TIME_ZONE } from "../../../src/lib/time"
import { collectStatistics } from "./collect"
import { AXES, type Filter, labelFor, RANGES, report } from "./engine"

export function filterFrom(query: URLSearchParams): Filter {
  const one = <T extends string>(key: string, allowed: readonly T[]) => allowed.find((v) => v === query.get(key))
  const text = (key: string) => query.get(key)?.slice(0, 80) || undefined
  const day = (key: string) => (isDay(query.get(key) ?? "") ? query.get(key)! : undefined)
  return {
    range: one("range", RANGES) ?? "all",
    year: /^\d{4}$/.test(query.get("year") ?? "") ? query.get("year")! : undefined,
    from: day("from"),
    to: day("to"),
    kind: one("kind", ["practice", "competition"] as const),
    platform: text("platform"),
    category: text("category"),
    visibility: one("visibility", ["public", "private"] as const),
    compare: query.get("compare") === "1",
    weekStart: query.get("week") === "0" ? 0 : 1,
  }
}

export function statisticsView(root: string, now: Date, query: URLSearchParams) {
  const { data, quality } = collectStatistics(root, now)
  const filter = filterFrom(query)
  const years = new Set([...data.contributions.map((c) => c.day.slice(0, 4)), ...data.solves.flatMap((s) => (s.day ? [s.day.slice(0, 4)] : [])), data.today.slice(0, 4)])
  return {
    zone: TIME_ZONE,
    filter,
    axes: AXES,
    ...report(data, filter),
    quality,
    options: {
      years: [...years].sort().reverse(),
      platforms: [...data.platforms.map((p) => [p.id, p.name]), ["ctf", "competitions"]],
      categories: [...new Set(data.solves.filter((s) => s.name).map(labelFor))].sort(),
    },
    /** nothing has been recorded at all, whatever the filters */
    empty: !data.solves.length && !data.contributions.length && !data.articles.length && !data.competitions.length,
  }
}
export type StatisticsView = ReturnType<typeof statisticsView>
