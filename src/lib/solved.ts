/* Public solve statistics and dates. Only counts leave the private lists, never names. */
import { addDays, isDay, type Entry } from "./activity"

export const LEVELS = {
  picoctf: ["Easy", "Medium", "Hard"],
  portswigger: ["Apprentice", "Practitioner", "Expert"],
  tryhackme: ["Info", "Easy", "Medium", "Hard", "Insane"],
  htb: ["Very Easy", "Easy", "Medium", "Hard", "Insane"],
} as const

export type SolvedPlatform = keyof typeof LEVELS
export type Count = [name: string, count: number]
export type Stats = { total: number; categories: Count[]; difficulty: Count[] }

/** a solve nobody wrote a difficulty down for, and one that is only part of a total */
export const UNRATED = "Unrated"
export const UNLISTED = "Not listed"

/** those two, and the group for everything without a topic, in words for a visitor */
const PLAIN = new Map([[UNRATED, "without a difficulty"], [UNLISTED, "not sorted yet"], ["Other", "other topics"]])
export const labelOf = (name: string) => PLAIN.get(name) ?? name.toLowerCase()
/** said once, and only where something is not sorted */
export const unsortedNote = ({ categories }: Pick<Stats, "categories">) =>
  categories.some(([name]) => name === UNLISTED) ? "not sorted yet: solved, but i haven't noted which ones they were." : undefined

export const solveKey = (name: string, category: string) =>
  `${category.trim()}/${name.trim()}`.toLowerCase()

type Linked = { uid?: string; linked?: boolean; writeup?: string }
/** ids and addresses of published write-ups */
type Live = { has(key: string): boolean }

/** what ties a solve to its write-up, and only while that write-up is public */
export const linkOf = ({ uid, linked, writeup }: Linked, live: Live) => ({
  ...(linked && uid && live.has(`practice:${uid}`) && { uid: `practice:${uid}` }),
  ...(writeup && live.has(writeup) && { writeup }),
})

/**
 * One nameless calendar record per dated solve; undated ones stay off the calendar.
 * A solve with a published write-up carries what ties the two together, so that the
 * article is not counted as a second solve that day.
 */
export function calendarEntries(platform: SolvedPlatform, input: ({ day?: string } & Linked)[], live: Live = new Set<string>()): Entry[] {
  const seen = new Map<string, number>()
  return input
    .flatMap(({ day, ...item }) => (day === undefined ? [] : [{ ...item, day }]))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .map(({ day, ...item }) => {
      if (!isDay(day)) throw new Error(`bad date: ${day}`)
      const nth = (seen.get(day) ?? 0) + 1
      seen.set(day, nth)
      // count 1 each, so a number typed with activity:add on the same day absorbs them
      const id = `${platform}-solved-${day}-${nth}`
      const kind = platform === "tryhackme" ? "room" : "solve"
      return { id, day, source: platform, kind, count: 1, ...linkOf(item, live), origin: "import" }
    })
}

/**
 * Days where more solves are dated than the platform's own heatmap shows. Usually
 * the date is off by one, which would count the solve on two days.
 */
export function datesToCheck(dated: Entry[], heatmap: Entry[]) {
  if (!heatmap.length) return []
  const shown = new Map(heatmap.map((e) => [e.day, e.count]))
  const last = [...shown.keys()].sort().at(-1)!
  const mine = new Map<string, number>()
  for (const e of dated) mine.set(e.day, (mine.get(e.day) ?? 0) + e.count)
  // days well after the file was taken cannot be compared yet
  return [...mine]
    .filter(([day, count]) => day <= addDays(last, 1) && count > (shown.get(day) ?? 0))
    .map(([day, count]) => ({ day, dated: count, shown: shown.get(day) ?? 0 }))
}

export function summarize(input: unknown, levels: readonly string[]): Stats {
  if (!Array.isArray(input)) throw new Error("expected a list of solved challenges")
  const seen = new Map<unknown, { category: string; difficulty: string }>()
  const order = [...levels, UNRATED]
  for (const raw of input as Record<string, unknown>[]) {
    const { category, difficulty = UNRATED } = raw ?? {}
    const name = raw?.name ?? raw?.title
    if (typeof name !== "string" || !name.trim() || typeof category !== "string" || !category.trim()) {
      throw new Error("every challenge needs a name and a category")
    }
    if (typeof difficulty !== "string" || !order.includes(difficulty)) {
      throw new Error(`unknown difficulty for ${name}`)
    }
    // the same challenge twice is one solve
    seen.set(solveKey(name, category), { category, difficulty })
  }

  const list = [...seen.values()]
  const count = (key: "category" | "difficulty"): Count[] =>
    [...Map.groupBy(list, (c) => c[key])].map(([name, items]) => [name, items.length])

  return {
    total: list.length,
    categories: count("category").sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    difficulty: count("difficulty").sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])),
  }
}

/**
 * A list, and the platform's own number if you wrote one down. The number already
 * includes the listed solves, except the ones marked `extra`: those came after it.
 */
export function platformStats(items: { extra?: boolean }[], levels: readonly string[], total?: number): Stats {
  const stats = summarize(items, levels)
  const missing = total === undefined ? 0 : total + items.filter((i) => i.extra).length - stats.total
  if (missing <= 0) return stats
  return {
    total: stats.total + missing,
    categories: [...stats.categories, [UNLISTED, missing]],
    difficulty: [...stats.difficulty, [UNLISTED, missing]],
  }
}
