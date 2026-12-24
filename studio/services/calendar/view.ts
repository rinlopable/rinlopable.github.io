/*
  What the three views share: filters, sums and moving between days. Runs in the
  browser and in the tests. A day is always the text YYYY-MM-DD: it is never turned
  into a moment and back, so no time zone can move it.
*/
import { addDays, daysOfYear, weekday } from "../../../src/lib/activity"
import type { Row } from "./read"

export const FRESH = { query: "", platform: "all", topic: "all", kind: "all", seen: "all", from: "", to: "" }
export type Filters = typeof FRESH

/** the site's category, or the platform's own word when there is none like it */
export const topicOf = (r: Pick<Row, "topic" | "category">) => r.topic ?? r.category?.toLowerCase()

/**
 * The rows that match, and the ones that cannot be judged: a number without names
 * has no category and nothing to search in. Those are left out and said so.
 */
export function pick(rows: Row[], f: Filters) {
  const query = f.query.trim().toLowerCase()
  const out: Row[] = []
  const blind: Row[] = []
  for (const r of rows) {
    if (f.from && r.day < f.from) continue
    if (f.to && r.day > f.to) continue
    if (f.platform !== "all" && r.platform !== f.platform) continue
    if (f.seen !== "all" && r.public !== (f.seen === "public")) continue
    if (f.kind === "hand" ? !r.hand : f.kind !== "all" && r.group !== f.kind) continue
    const text = [r.name, r.event, r.category, r.label, r.writeup?.title].filter(Boolean).join(" ").toLowerCase()
    if (query && !text.includes(query)) {
      if (!r.name) blind.push(r)
      continue
    }
    if (f.topic !== "all" && topicOf(r) !== f.topic) {
      if (!topicOf(r)) blind.push(r)
      continue
    }
    out.push(r)
  }
  return { rows: out, blind }
}

export const byDay = (rows: Row[]) => Map.groupBy(rows, (r) => r.day)

export function sums(rows: Row[]) {
  const add = (is: (r: Row) => boolean) => rows.filter(is).reduce((n, r) => n + r.count, 0)
  const solved = (r: Row) => r.kind === "solve" || r.kind === "room"
  return {
    all: add(() => true),
    public: add((r) => r.public),
    solves: add(solved),
    practice: add((r) => solved(r) && r.group === "practice"),
    competition: add((r) => solved(r) && r.group === "competition"),
    events: add((r) => r.kind === "event"),
    published: add((r) => r.kind === "published"),
    drafts: rows.filter((r) => r.kind === "draft").length,
  }
}

/** the year in four numbers, from what happened only. `rows` already has the filters applied */
export function yearSummary(rows: Row[], year: number) {
  const mine = rows.filter((r) => r.day.startsWith(`${year}-`))
  const s = sums(mine)
  return { all: s.all, active: new Set(mine.filter((r) => r.count).map((r) => r.day)).size, solves: s.solves, played: s.events, published: s.published }
}

const n = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`
/** a day in a few words, for the hint and for screen readers */
export function inWords(rows: Row[]) {
  const s = sums(rows)
  const parts = [s.practice && `${s.practice} practice`, s.competition && `${s.competition} competition`, s.events && `${n(s.events, "competition")} joined`, s.published && `${n(s.published, "write-up")} published`, s.all > s.public && `${s.all - s.public} private`, s.drafts && n(s.drafts, "draft")].filter(Boolean)
  const total = s.all ? `${s.all} ${s.all === 1 ? "activity" : "activities"}` : "no activity"
  return parts.length ? `${total}: ${parts.join(", ")}` : total
}

/* moving around */

const pad = (x: number) => String(x).padStart(2, "0")
/** the same day of another month, or its last day when that month is shorter */
export function moveMonths(day: string, months: number) {
  const [y, m, d] = day.split("-").map(Number)
  const at = y * 12 + m - 1 + months
  const [year, month] = [Math.floor(at / 12), (at % 12) + 1]
  const first = `${year}-${pad(month)}-01`
  const last = Number(addDays(`${month === 12 ? year + 1 : year}-${pad((month % 12) + 1)}-01`, -1).slice(8))
  return `${first.slice(0, 8)}${pad(Math.min(d, last))}`
}

/** whole weeks with the days around the month. sunday first like on the website, or monday with `start` 1 */
export function monthDays(day: string, start = 0) {
  const first = `${day.slice(0, 8)}01`
  const last = addDays(moveMonths(first, 1), -1)
  const days = []
  for (let at = addDays(first, -((weekday(first) + 7 - start) % 7)); at <= addDays(last, (6 - weekday(last) + start) % 7); at = addDays(at, 1)) days.push(at)
  return days
}

export const yearDays = (year: number, start = 0) => ({ days: daysOfYear(year), offset: (weekday(`${year}-01-01`) + 7 - start) % 7 })

/** where a key takes you: in the year a column is a week, in the month a row is */
export function keyMove(day: string, key: string, view: "year" | "month", shift = false) {
  const [across, down] = view === "year" ? [7, 1] : [1, 7]
  switch (key) {
    case "ArrowLeft": return addDays(day, -across)
    case "ArrowRight": return addDays(day, across)
    case "ArrowUp": return addDays(day, -down)
    case "ArrowDown": return addDays(day, down)
    case "PageUp": return moveMonths(day, shift ? -12 : -1)
    case "PageDown": return moveMonths(day, shift ? 12 : 1)
    case "Home": return `${day.slice(0, 8)}01`
    case "End": return addDays(moveMonths(`${day.slice(0, 8)}01`, 1), -1)
    default: return undefined
  }
}
