/*
  Every statistic, as a pure function of records that were already counted once.
  It reads no file and writes nothing, so a public page could use it one day.

  Three things are kept apart and never added together:
  - solves: one record per challenge, from your practice and competition lists.
    what a platform only gave as a total is one record that stands for n.
  - contributions: what the activity calendar counts on a day. this is what
    days, streaks and activity charts are made of.
  - write-ups.

  Nothing is filled in. A record without a day is in the all-time totals and in
  nothing that needs a day, and every place that leaves something out says how many.
*/
import { addDays, isDay, weekday } from "../../../src/lib/activity"
import { type Category, CATEGORIES, parentOf } from "../../../src/lib/categories"
import { AXES, type Axis, ceiling } from "../../../src/lib/radar"

/** the five axes of the radar. other names for them are in src/lib/categories.ts */
export { AXES, ceiling, type Axis }
const isAxis = (key: string): key is Axis => AXES.some(([axis]) => axis === key)

export const NOT_LISTED = "not listed"
export const UNKNOWN = "no category"

export type Writeup = { id: string; title: string; status: "draft" | "published" }
export type Solve = {
  key: string
  group: "practice" | "competition"
  /** a practice platform, or "ctf" */
  platform: string
  platformName: string
  /** absent for the part of a total nobody listed one by one */
  name?: string
  /** how many solves this record stands for */
  n: number
  /** the site's own category, only when the record says so or the name is a known one */
  category?: Category
  /** the platform's own words, kept as they are */
  topic?: string
  difficulty?: string
  /** this platform, or this kind of record, has difficulties */
  rated: boolean
  tags?: string[]
  day?: string
  points?: number
  event?: string
  eventId?: string
  public: boolean
  writeup?: Writeup
  /** the platform asks for no write-ups, ever */
  restricted?: string
  /** too early to publish, and why */
  hold?: string
  to: string
}
export type Contribution = {
  day: string
  count: number
  kind: "solve" | "room" | "event" | "published"
  group: "practice" | "competition" | "writeup"
  platform: string
  category?: string
  public: boolean
  /** a number without names */
  aggregate?: true
  hand?: true
}
export type Competition = {
  id: string
  name: string
  start?: string
  end?: string
  stage?: string
  team?: string
  rank?: number
  teams?: number
  /** the team's, never yours */
  score?: number
}
export type Article = {
  id: string
  title: string
  status: "draft" | "published"
  category: string
  published?: string
  written?: string
  /** notes are not about a solve */
  notes: boolean
  linked: boolean
}
export type Platform = { id: string; name: string; public: boolean; archive?: boolean; backlog: number; revisit: number; restricted?: boolean }
export type Dataset = {
  today: string
  solves: Solve[]
  contributions: Contribution[]
  competitions: Competition[]
  articles: Article[]
  platforms: Platform[]
}

export const RANGES = ["all", "7", "30", "90", "month", "year", "y", "custom"] as const
export type Filter = {
  range: (typeof RANGES)[number]
  year?: string
  from?: string
  to?: string
  kind?: "practice" | "competition"
  platform?: string
  category?: string
  visibility?: "public" | "private"
  compare?: boolean
  /** 0 sunday, 1 monday */
  weekStart?: 0 | 1
}
export type Period = { from: string; to: string }

const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00Z`)
export const daysBetween = (a: string, b: string) => Math.round((at(b) - at(a)) / DAY)
const monthEnd = (month: string) => addDays(`${nextMonth(month)}-01`, -1)
export const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`
}
const min = (a: string, b: string) => (a < b ? a : b)

/** the days asked for, or nothing for all time */
export function periodOf({ range, year, from, to }: Filter, today: string): Period | undefined {
  if (range === "7" || range === "30" || range === "90") return { from: addDays(today, 1 - Number(range)), to: today }
  if (range === "month") return { from: `${today.slice(0, 7)}-01`, to: today }
  if (range === "year") return { from: `${today.slice(0, 4)}-01-01`, to: today }
  if (range === "y" && /^\d{4}$/.test(year ?? "")) return { from: `${year}-01-01`, to: min(`${year}-12-31`, today) }
  if (range === "custom" && from && to && isDay(from) && isDay(to) && from <= to) return { from, to }
  return undefined
}

/** the stretch just before, as long as this one. months and years keep their calendar shape */
export function previousOf({ range }: Filter, period: Period | undefined): Period | undefined {
  if (!period) return undefined
  const { from, to } = period
  if (range === "month") {
    const month = addDays(from, -1).slice(0, 7)
    return { from: `${month}-01`, to: min(`${month}-${to.slice(8)}`, monthEnd(month)) }
  }
  if (range === "year" || range === "y") {
    const year = Number(from.slice(0, 4)) - 1
    // 29 february has no twin the year before
    const end = `${year}${to.slice(4)}`
    return { from: `${year}-01-01`, to: isDay(end) ? end : `${year}-02-28` }
  }
  const length = daysBetween(from, to) + 1
  return { from: addDays(from, -length), to: addDays(from, -1) }
}

export const inside = (day: string | undefined, period: Period | undefined) => !period || (day !== undefined && day >= period.from && day <= period.to)

/** what a category is called here: the site's word, or the platform's own */
export const labelFor = ({ category, topic }: { category?: string; topic?: string }) =>
  category && Object.hasOwn(CATEGORIES, category) ? CATEGORIES[category as Category] : category || topic?.toLowerCase() || UNKNOWN

/** the group a solve is shown under: its parent when there is a written rule, or itself */
export const groupFor = (r: { platform: string; category?: string; topic?: string }) => {
  const parent = parentOf(r)
  return parent ? CATEGORIES[parent] : labelFor(r)
}
/** a filter for a parent also takes what is under it */
const isIn = (r: { platform: string; category?: string; topic?: string }, wanted: string) => labelFor(r) === wanted || groupFor(r) === wanted

/**
 * Known dated solves per day that has one. Both halves come from the same solve
 * records: a platform's total for a day, or an entry logged by hand, is in neither.
 */
export function solvesPerDay(solves: Solve[], today: string) {
  const dated = solves.filter((s) => s.day && s.day <= today)
  const days = new Set(dated.map((s) => s.day)).size
  return { datedSolves: amount(dated), datedDays: days, perSolveDay: days ? amount(dated) / days : undefined }
}

const matches = (filter: Filter) => (r: { group: string; platform: string; public: boolean }) =>
  (!filter.kind || r.group === filter.kind) &&
  (!filter.platform || r.platform === filter.platform) &&
  (!filter.visibility || r.public === (filter.visibility === "public"))

const sum = <T>(list: T[], of: (item: T) => number) => list.reduce((total, item) => total + of(item), 0)
export const amount = (list: Solve[]) => sum(list, (s) => s.n)

/* days and streaks */

/** runs of days next to each other, oldest first */
export function runs(days: Iterable<string>) {
  const sorted = [...new Set(days)].sort()
  const out: { from: string; to: string; length: number }[] = []
  for (const day of sorted) {
    const last = out.at(-1)
    if (last && addDays(last.to, 1) === day) {
      last.to = day
      last.length++
    } else out.push({ from: day, to: day, length: 1 })
  }
  return out
}

/** today is not over, so a run that reached yesterday is still alive */
export function currentStreak(days: Iterable<string>, today: string) {
  const run = runs([...days].filter((d) => d <= today)).at(-1)
  if (!run || run.to < addDays(today, -1)) return { length: 0, today: false }
  return { length: run.length, today: run.to === today, from: run.from }
}

export const longestStreak = (days: Iterable<string>) =>
  runs(days).reduce((best, run) => (run.length >= best.length ? run : best), { from: "", to: "", length: 0 })

/** the first day of its week */
export const weekOf = (day: string, weekStart: 0 | 1) => addDays(day, -((weekday(day) - weekStart + 7) % 7))

const isSolve = (c: Contribution) => c.kind === "solve" || c.kind === "room"

type Bucket = { key: string; practice: number; competition: number; writeup: number; total: number }
const bucket = (key: string): Bucket => ({ key, practice: 0, competition: 0, writeup: 0, total: 0 })
function buckets(list: Contribution[], keys: string[], keyOf: (day: string) => string) {
  const out = new Map(keys.map((key) => [key, bucket(key)]))
  for (const c of list) {
    const found = out.get(keyOf(c.day))
    if (!found) continue
    found[c.group] += c.count
    found.total += c.count
  }
  return [...out.values()]
}

function series(first: string, last: string, step: (key: string) => string) {
  const keys = []
  for (let key = first; key <= last; key = step(key)) keys.push(key)
  return keys
}

export function activityOf(list: Contribution[], period: Period | undefined, today: string, weekStart: 0 | 1) {
  const here = list.filter((c) => c.count > 0 && c.day <= today && inside(c.day, period))
  const days = new Map<string, number>()
  for (const c of here) days.set(c.day, (days.get(c.day) ?? 0) + c.count)
  const solveDays = new Set(here.filter(isSolve).map((c) => c.day))
  const months = new Map<string, number>()
  for (const [day, n] of days) months.set(day.slice(0, 7), (months.get(day.slice(0, 7)) ?? 0) + n)
  const best = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]

  const first = period?.from ?? [...days.keys()].sort()[0]
  const end = period ? min(period.to, today) : today
  const weekly = first ? series(weekOf(first, weekStart), weekOf(end, weekStart), (k) => addDays(k, 7)).slice(-26) : []
  const monthly = first ? series(first.slice(0, 7), end.slice(0, 7), nextMonth).slice(-24) : []
  const yearly = first ? series(first.slice(0, 4), end.slice(0, 4), (k) => String(Number(k) + 1)) : []

  return {
    activeDays: days.size,
    solveDays: solveDays.size,
    activeWeeks: new Set([...days.keys()].map((d) => weekOf(d, weekStart))).size,
    contributions: sum(here, (c) => c.count),
    bestDay: best(days) && { day: best(days)![0], count: best(days)![1] },
    bestMonth: best(months) && { month: best(months)![0], count: best(months)![1] },
    longest: longestStreak(days.keys()),
    longestSolve: longestStreak(solveDays),
    weekly: buckets(here, weekly, (d) => weekOf(d, weekStart)),
    monthly: buckets(here, monthly, (d) => d.slice(0, 7)),
    yearly: buckets(here, yearly, (d) => d.slice(0, 4)),
    byHand: sum(here.filter((c) => c.hand), (c) => c.count),
    handDays: new Set(here.filter((c) => c.hand).map((c) => c.day)).size,
    aggregate: sum(here.filter((c) => c.aggregate), (c) => c.count),
  }
}

/**
 * How many dated solves there are by the end of each month, or of each day for a
 * short stretch when `fine`. Undated ones are not on the line.
 */
export function cumulative(solves: Solve[], period: Period | undefined, today: string, fine = false) {
  const dated = solves.filter((s) => s.day && s.day <= today && inside(s.day, period))
  const first = dated.map((s) => s.day!).sort()[0]
  if (!first) return []
  const end = period ? min(period.to, today) : today
  const start = period?.from ?? first
  const keys = fine && daysBetween(start, end) <= 92
    ? series(start, end, (day) => addDays(day, 1))
    : series(first.slice(0, 7), end.slice(0, 7), nextMonth)
  let total = 0
  return keys.map((key) => {
    const added = amount(dated.filter((s) => s.day!.startsWith(key)))
    total += added
    return { key, added, total }
  })
}

/* the radar */

/** what a parent group is made of. empty when nothing was put under it */
function childrenOf(label: string, list: Solve[]) {
  if (!list.some((s) => s.name && parentOf(s))) return []
  return [...Map.groupBy(list, (s) => (parentOf(s) ? labelFor(s) : `${label}, no topic`))]
    .map(([child, mine]) => ({ label: child, n: amount(mine) }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
}

export function radarOf(solves: Solve[]) {
  const zero = () => ({ practice: 0, competition: 0 })
  const axes = Object.fromEntries(AXES.map(([key]) => [key, zero()])) as Record<Axis, ReturnType<typeof zero>>
  const rest: Solve[] = []
  for (const s of solves) {
    if (s.category && isAxis(s.category)) axes[s.category][s.group] += s.n
    else rest.push(s)
  }
  return {
    axes: AXES.map(([key, name]) => ({ key, name, ...axes[key] })),
    outside: [...Map.groupBy(rest, (s) => (!s.name ? NOT_LISTED : groupFor(s)))]
      .map(([label, list]) => ({ label, n: amount(list), children: childrenOf(label, list) }))
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)),
  }
}


/* write-ups */

export const coverageOf = (solves: Solve[]) => {
  const unnamed = amount(solves.filter((s) => !s.name))
  const restricted = amount(solves.filter((s) => s.name && s.restricted))
  const counted = solves.filter((s) => s.name && !s.restricted)
  const published = amount(counted.filter((s) => s.writeup?.status === "published"))
  const draft = amount(counted.filter((s) => s.writeup?.status === "draft"))
  const of = amount(counted)
  return { published, draft, none: of - published - draft, of, unnamed, restricted, percent: of ? (published / of) * 100 : undefined }
}

const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2
}

function publishingOf(solves: Solve[], articles: Article[], period: Period | undefined) {
  const published = articles.filter((a) => a.status === "published" && inside(a.published, period))
  const dates = new Map(articles.flatMap((a) => (a.status === "published" && a.published ? [[a.id, a.published]] : [])))
  const waits: number[] = []
  let before = 0
  let unknown = 0
  for (const s of solves) {
    if (s.writeup?.status !== "published") continue
    const day = dates.get(s.writeup.id)
    if (!s.day || !day) unknown++
    else if (day < s.day) before++
    else waits.push(daysBetween(s.day, day))
  }
  const dated = published.filter((a) => a.published).map((a) => a.published!).sort()
  const timeline = dated.length
    ? series(dated[0].slice(0, 7), dated.at(-1)!.slice(0, 7), nextMonth).map((key) => ({ key, total: dated.filter((d) => d.startsWith(key)).length }))
    : []
  return {
    wait: waits.length ? { of: waits.length, average: sum(waits, (w) => w) / waits.length, median: median(waits) } : undefined,
    waitUnknown: unknown,
    waitBefore: before,
    timeline,
  }
}

/* the whole report */

export function report(data: Dataset, filter: Filter) {
  const { today } = data
  const period = periodOf(filter, today)
  const before = filter.compare ? previousOf(filter, period) : undefined
  const weekStart = filter.weekStart ?? 1

  const fits = matches(filter)
  const chosen = (s: Solve) => fits(s) && (!filter.category || isIn(s, filter.category))
  /** everything the filters other than the period allow */
  const everSolves = data.solves.filter(chosen)
  const everDays = data.contributions.filter((c) => fits(c) && (!filter.category || isIn(c, filter.category)) && c.count > 0 && c.day <= today)
  const solvesIn = (p: Period | undefined) => everSolves.filter((s) => inside(s.day, p))
  const solves = solvesIn(period)

  const activity = { ...activityOf(everDays, period, today, weekStart), ...solvesPerDay(solves, today) }
  const solveDaysEver = everDays.filter(isSolve).map((c) => c.day)

  const takenPart = (list: Solve[]) => {
    const withSolves = new Set(list.filter((s) => s.group === "competition").map((s) => s.eventId ?? s.event))
    return data.competitions.filter((c) => {
      if (c.start && c.start > today) return false
      if (withSolves.has(c.id)) return true
      // a place or a score says you were there, also with no solve of your own
      const there = c.rank !== undefined || c.score !== undefined
      const narrowed = filter.platform || filter.category || filter.kind === "practice" || filter.visibility === "private"
      return there && !narrowed && inside(c.end ?? c.start, period)
    })
  }
  const published = (p: Period | undefined) => data.articles.filter((a) => a.status === "published" && inside(a.published, p)).length

  const figures = (p: Period | undefined, list: Solve[], days: ReturnType<typeof activityOf>) => ({
    total: amount(list),
    practice: amount(list.filter((s) => s.group === "practice")),
    competition: amount(list.filter((s) => s.group === "competition")),
    competitions: takenPart(list).length,
    activeDays: days.activeDays,
    published: published(p),
  })

  const coverage = coverageOf(solves)
  const events = takenPart(solves).map((c) => {
    const mine = solves.filter((s) => s.group === "competition" && (s.eventId ?? s.event) === c.id)
    const points = mine.filter((s) => s.points !== undefined)
    return {
      ...c,
      solves: amount(mine),
      categories: [...Map.groupBy(mine, labelFor)].map(([label, list]) => ({ label, n: amount(list) })).sort((a, b) => b.n - a.n),
      points: points.length ? { sum: sum(points, (s) => s.points!), of: points.length } : undefined,
      coverage: coverageOf(mine),
    }
  }).sort((a, b) => (b.start ?? "").localeCompare(a.start ?? "") || a.name.localeCompare(b.name))

  const platforms = data.platforms
    .filter((p) => (!filter.platform || p.id === filter.platform) && filter.kind !== "competition" && (!filter.visibility || p.public === (filter.visibility === "public")))
    .map((p) => {
      const mine = solves.filter((s) => s.group === "practice" && s.platform === p.id)
      const days = everDays.filter((c) => c.platform === p.id && inside(c.day, period))
      const last = days.map((c) => c.day).sort().at(-1)
      return {
        ...p,
        total: amount(mine),
        dated: amount(mine.filter((s) => s.day)),
        activeDays: new Set(days.map((c) => c.day)).size,
        last,
        difficulty: [...Map.groupBy(mine.filter((s) => s.rated), (s) => s.difficulty ?? "unrated")].map(([label, list]) => ({ label, n: amount(list) })),
        categories: [...Map.groupBy(mine, (s) => (!s.name ? NOT_LISTED : s.topic?.toLowerCase() || labelFor(s)))].map(([label, list]) => ({ label, n: amount(list) })).sort((a, b) => b.n - a.n),
        coverage: coverageOf(mine),
      }
    })

  const under = (s: Solve) => (!s.name ? NOT_LISTED : groupFor(s))
  const categories = [...Map.groupBy(solves, under)].map(([label, list]) => {
    const months = cumulative(everSolves.filter((s) => under(s) === label), period, today)
    const dated = list.flatMap((s) => (s.day ? [s.day] : [])).sort()
    return {
      label,
      children: childrenOf(label, list),
      key: list.find((s) => s.category)?.category,
      n: amount(list),
      practice: amount(list.filter((s) => s.group === "practice")),
      competition: amount(list.filter((s) => s.group === "competition")),
      last: dated.at(-1),
      undated: amount(list.filter((s) => !s.day)),
      months: months.slice(-12).map(({ key, added }) => ({ key, total: added })),
      coverage: coverageOf(list),
    }
  }).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))

  return {
    today,
    period,
    before,
    weekStart,
    figures: figures(period, solves, activity),
    previous: before && figures(before, solvesIn(before), activityOf(everDays, before, today, weekStart)),
    /** always about today, whatever period is shown */
    streaks: {
      current: currentStreak(everDays.map((c) => c.day), today),
      currentSolve: currentStreak(solveDaysEver, today),
      longest: activity.longest,
      longestSolve: activity.longestSolve,
    },
    coverage,
    radar: radarOf(solves),
    radarBefore: before && radarOf(solvesIn(before)),
    activity,
    cumulative: cumulative(everSolves, period, today, true),
    undated: amount(everSolves.filter((s) => !s.day)),
    solves,
    categories,
    platforms,
    competitions: events,
    writeups: {
      published: published(period),
      drafts: data.articles.filter((a) => a.status === "draft").length,
      /** oldest first by the day written down in them. without one, how old a draft is is not known */
      unfinished: data.articles.filter((a) => a.status === "draft").map(({ id, title, written }) => ({ id, title, written }))
        .sort((a, b) => (a.written ?? "~").localeCompare(b.written ?? "~") || a.title.localeCompare(b.title)),
      notes: data.articles.filter((a) => a.notes && a.status === "published" && inside(a.published, period)).length,
      coverage,
      ...publishingOf(solves, data.articles, period),
    },
  }
}
export type Report = ReturnType<typeof report>
