/*
  One shape for everything the calendar draws, and the sums behind the five views:
  what is on which day, in which order, in which column. Nothing here reads a file
  or touches the page, so it runs in the browser and in the tests.

  A day is the text YYYY-MM-DD. An all-day item has days and no zone; a timed one
  has two instants, and the zone you look from decides its days.
*/
import { addDays, dayIn, weekday } from "../../../src/lib/activity"
import { TIME_ZONE } from "../../../src/lib/time"
import { closes, dayOfMoment, instantIn, isDayOnly, opens, type Saved, wallIn } from "../upcoming/model"
import type { Session } from "./merge"
import type { Row } from "./read"
import { moveMonths } from "./view"

export type ItemType = "comp" | "reg" | "wu" | "practice" | "write" | "solve" | "part" | "published" | "private"
export type Item = {
  id: string
  type: ItemType
  title: string
  /** happened and is counted. everything else is a plan, and is never counted */
  done: boolean
  source: "studio" | "google"
  allDay: boolean
  start?: number
  end?: number
  day?: string
  endDay?: string
  /** the title as google has it */
  original?: string
  /** the saved competition it comes from */
  event?: string
  /** the google event it comes from */
  key?: string
  cancelled?: boolean
  /** called off for now: the old date is not counted down to */
  postponed?: boolean
  recurring?: boolean
  gone?: boolean
  where?: string
  platform?: string
  category?: string
  /** the competition record it is linked to */
  record?: string
  /** that record says you took part, so it is not listed a second time */
  played?: boolean
  draft?: boolean
  /** a clock time written in another zone than the one shown: said, not placed */
  time?: string
  row?: Row
}

export const DONE: ItemType[] = ["solve", "part", "published", "private"]
export const isDeadline = (i: Item) => i.type === "reg" || i.type === "wu"
export const isPoint = (i: Item) => !i.allDay && i.end === i.start

/* ---- what goes on it ---- */

/** start and end as the item keeps them. days stay days */
function span(start: string, end: string | undefined, zone: string) {
  if (isDayOnly(start)) return { allDay: true, day: start, endDay: end ? dayOfMoment(end, zone) : start }
  const from = Date.parse(start)
  return { allDay: false, start: from, end: Math.max(from, end ? closes(end, zone) : from) }
}

export function scheduledItems(events: Saved[], sessions: (Session & { note?: string })[], seen: Record<string, { title: string }>): Item[] {
  const competitions = events.filter((e) => e.status !== "skipped").flatMap((e): Item[] => {
    const zone = e.zone ?? TIME_ZONE
    const make = (type: "comp" | "reg" | "wu", start: string, end: string | undefined, role: "event" | "reg" | "wu", more: Partial<Item> = {}): Item => {
      const key = e.google?.[role]
      const original = key ? seen[key]?.title : undefined
      return {
        id: `${type}:${e.id}`, type, title: e.name, done: false, source: key ? "google" : "studio", event: e.id, ...span(start, end, zone),
        ...(key && { key }), ...(original && original !== e.name && { original }), ...(e.called === "cancelled" && { cancelled: true }), ...(e.called === "postponed" && { postponed: true }),
        ...(e.missing?.includes(role) && { gone: true }), ...more,
      }
    }
    return [
      ...(e.start ? [make("comp", e.start, e.end, "event", { ...(e.location && { where: e.location }), ...(e.competition && { record: e.competition }) })] : []),
      // once you are in, registration has nothing left to say
      ...(e.regDeadline && e.status === "watching" ? [make("reg", e.regDeadline, undefined, "reg")] : []),
      ...(e.writeupDeadline ? [make("wu", e.writeupDeadline, undefined, "wu")] : []),
    ]
  })
  const planned = sessions.map((s): Item => ({
    id: `${s.kind}:${s.key}`, type: s.kind, title: s.name, original: s.title, done: false, source: "google", key: s.key, ...span(s.start, s.end, TIME_ZONE),
    ...(s.cancelled && { cancelled: true }), ...(s.gone && { gone: true }), ...(s.location && { where: s.location }),
  }))
  return [...competitions, ...planned]
}

const typeOf = (r: Row): ItemType => (r.kind === "draft" || !r.public ? "private" : r.kind === "event" ? "part" : r.kind === "published" ? "published" : "solve")

/** what happened, on the day it is counted on. its clock time only means something in the site's zone */
export function completedItems(rows: Row[], zone: string): Item[] {
  return rows.map((r) => {
    const title = (r.kind === "event" ? r.event : undefined) ?? r.name ?? r.writeup?.title ?? (r.count > 1 ? `${r.count} ${r.label} solves` : `${r.label} solve`)
    const at = r.time && zone === TIME_ZONE ? instantIn(r.day, r.time, zone) : null
    const when = at ? { allDay: false, start: Date.parse(at.iso), end: Date.parse(at.iso) } : { allDay: true, day: r.day, endDay: r.day }
    const category = r.topic ?? r.category?.toLowerCase()
    return { id: `row:${r.id}`, type: typeOf(r), title, done: true, source: "studio" as const, ...when, ...(!at && r.time && { time: r.time }), platform: r.platform, ...(category && { category }), ...(r.kind === "draft" && { draft: true }), row: r }
  })
}

export type SiteDays = Record<string, { lines: { verb?: string; text: string; platform: string }[] }>
const SAID: Record<string, ItemType> = { "competed in": "part", published: "published" }
/** the public preview: the website's own words and nothing else */
export const siteItems = (site: SiteDays): Item[] => Object.entries(site).flatMap(([day, { lines }]) => lines.map((l, n): Item => (
  { id: `site:${day}:${n}`, type: SAID[l.verb ?? ""] ?? "solve", title: [l.verb, l.text].filter(Boolean).join(" "), done: true, source: "studio", allDay: true, day, endDay: day, platform: l.platform }
)))

/** a competition with a record that says you took part is one thing, not two */
export function dedupe(items: Item[], competitions: { id: string; name: string }[]): Item[] {
  const names = new Map(competitions.map((c) => [c.id, c.name.toLowerCase()]))
  const gone = new Set<string>()
  const played = new Set<string>()
  for (const plan of items) {
    if (plan.type !== "comp" || !plan.record) continue
    const [first, last] = daysOfItem(plan, TIME_ZONE)
    for (const i of items) {
      if (i.type !== "part" || i.title.toLowerCase() !== names.get(plan.record)) continue
      const [day] = daysOfItem(i, TIME_ZONE)
      if (day < first || day > last) continue
      gone.add(i.id)
      played.add(plan.id)
    }
  }
  return items.filter((i) => !gone.has(i.id)).map((i) => (played.has(i.id) ? { ...i, played: true } : i))
}

/** sessions you asked to be reminded of, shaped so the same rules as for competitions apply */
export const sessionWatch = (sessions: (Session & { reminder?: number })[]): Saved[] => sessions.flatMap((s) => (s.reminder ? [{
  id: `google:${s.key}`, uid: s.key, name: s.name, status: "watching" as const, source: { kind: "google" as const, at: s.start }, start: s.start,
  reminders: [{ what: "start" as const, before: s.reminder }], ...(s.cancelled && { called: "cancelled" as const }),
}] : []))

/* ---- days and time ---- */

export function daysOfItem(i: Item, zone: string): [string, string] {
  if (i.allDay) return [i.day!, i.endDay!]
  return [dayIn(new Date(i.start!), zone), dayIn(new Date(Math.max(i.start!, i.end! - 1)), zone)]
}
export const covers = (i: Item, day: string, zone: string) => {
  const [first, last] = daysOfItem(i, zone)
  return first <= day && day <= last
}
export const startsAt = (i: Item, zone: string) => (i.allDay ? opens(i.day!, zone) : i.start!)
export const endsAt = (i: Item, zone: string) => (i.allDay ? closes(i.endDay!, zone) : i.end!)
const dayCount = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)
/** all day, or so long that hours would only be noise */
export const isLong = (i: Item) => i.allDay || i.end! - i.start! >= 86_400_000
/** longer than a week: the month marks where it starts and ends, not every day between */
export const isMarathon = (i: Item) => !i.done && (i.allDay ? dayCount(i.day!, i.endDay!) >= 7 : i.end! - i.start! > 7 * 86_400_000)

/** long ones first, then by when they start */
export const byStart = (zone: string) => (a: Item, b: Item) => Number(isLong(b)) - Number(isLong(a)) || startsAt(a, zone) - startsAt(b, zone) || a.title.localeCompare(b.title)
export const onDay = (items: Item[], day: string, zone: string) => items.filter((i) => covers(i, day, zone)).sort(byStart(zone))

export const ongoing = (i: Item, now: number, zone: string) => !i.done && !i.cancelled && !i.postponed && !isPoint(i) && startsAt(i, zone) <= now && now < endsAt(i, zone)

const lasts = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  return minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} days`
}
/** only competitions and deadlines count down */
export function countdown(i: Item, now: number, zone: string) {
  if (i.done || i.cancelled || i.postponed || !(i.type === "comp" || isDeadline(i))) return ""
  const running = ongoing(i, now, zone)
  if (i.allDay) {
    const today = wallIn(now, zone).day
    const left = dayCount(today, running ? i.endDay! : i.day!)
    if (left < 0) return ""
    const word = running ? "ends " : ""
    return left === 0 ? `${word || "is "}today` : left === 1 ? `${word}tomorrow` : `${word}in ${left} days`
  }
  if (running) return `ends in ${lasts(i.end! - now)}`
  return i.start! > now ? `in ${lasts(i.start! - now)}` : ""
}

export const weekOf = (day: string, weekStart: number) => {
  const first = addDays(day, -((weekday(day) - weekStart + 7) % 7))
  return Array.from({ length: 7 }, (_, n) => addDays(first, n))
}

export type View = "year" | "month" | "week" | "day" | "agenda"
export function step(view: View, day: string, by: number) {
  if (view === "month" || view === "year") return moveMonths(day, view === "year" ? 12 * by : by)
  return addDays(day, by * (view === "day" ? 1 : 7))
}

/* ---- the agenda ---- */

/**
 * Days with what starts on them, in the order things really start. Something that
 * began earlier and is still on is listed once, on the day you are looking from.
 * `backwards` is for what is done: the newest day first.
 */
export function agendaDays(items: Item[], { from, zone, backwards = false }: { from: string; zone: string; backwards?: boolean }) {
  const days = new Map<string, Item[]>()
  for (const i of items) {
    const [first, last] = daysOfItem(i, zone)
    const at = !backwards && first < from && last >= from ? from : first
    days.set(at, [...(days.get(at) ?? []), i])
  }
  // at the same moment, what takes the whole day comes first
  const order = (a: Item, b: Item) => startsAt(a, zone) - startsAt(b, zone) || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title)
  const all = [...days].map(([day, list]) => [day, list.sort(order)] as [string, Item[]]).sort(([a], [b]) => a.localeCompare(b))
  if (backwards) return { days: all.filter(([day]) => day <= from).reverse(), earlier: all.filter(([day]) => day > from) }
  return { days: all.filter(([day]) => day >= from), earlier: all.filter(([day]) => day < from) }
}

/* ---- the month ---- */

export type Bar = { item: Item; from: number; to: number; lane: number; edge?: "starts" | "ends" }

/** one week of the month: which lane every bar takes, and how many do not fit per day */
export function monthWeek(items: Item[], days: string[], lanes: number, zone: string) {
  const sorted = byStart(zone)
  const found = items.flatMap((item) => {
    const [first, last] = daysOfItem(item, zone)
    if (!isMarathon(item)) return first <= days[6] && last >= days[0] ? [{ item, first, last }] : []
    return ([["starts", first], ["ends", last]] as const).filter(([, day]) => days.includes(day)).map(([edge, day]) => ({ item, edge, first: day, last: day }))
  }).sort((a, b) => Number(isDeadline(b.item)) - Number(isDeadline(a.item)) || sorted(a.item, b.item))

  const taken: boolean[][] = []
  const hidden = days.map(() => 0)
  const bars: (Bar & { first: string; last: string })[] = []
  for (let n = 0; n < found.length; n++) {
    const { item, first, last, ...more } = found[n]
    const from = Math.max(0, dayCount(days[0], first))
    const to = Math.min(6, dayCount(days[0], last))
    let lane = 0
    while (taken[lane]?.slice(from, to + 1).some(Boolean)) lane++
    if (lane >= lanes) {
      // a bar that does not fit whole is cut into days, so a free day still shows it
      if (from < to) found.splice(n + 1, 0, ...days.slice(from, to + 1).map((day) => ({ item, first: day, last: day })))
      else hidden[from]++
      continue
    }
    taken[lane] ??= Array(7).fill(false)
    taken[lane].fill(true, from, to + 1)
    bars.push({ item, from, to, lane, first, last, ...more })
  }
  return { bars, hidden }
}

/* ---- hours ---- */

/** in minutes. a moment still gets a block you can read and press */
export const POINT_MINUTES = 28
export type Block = { item: Item; from: number; to: number; column: number; columns: number; before: boolean; after: boolean }

/** one day's timed items, side by side where they overlap */
export function timedBlocks(items: Item[], day: string, zone: string): Block[] {
  const blocks = items.filter((i) => !isLong(i) && covers(i, day, zone)).map((item): Block => {
    const [a, b] = [wallIn(item.start!, zone), wallIn(item.end!, zone)]
    const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
    const from = Math.min(a.day < day ? 0 : minute(a.time), 1440 - POINT_MINUTES)
    const until = isPoint(item) ? from : b.day > day ? 1440 : minute(b.time)
    return { item, from, to: Math.min(1440, Math.max(until, from + POINT_MINUTES)), column: 0, columns: 1, before: a.day < day, after: !isPoint(item) && b.day > day && minute(b.time) > 0 }
  }).sort((a, b) => a.from - b.from || b.to - a.to)

  let group: Block[] = []
  let edge = -1
  const close = () => {
    const columns = Math.max(0, ...group.map((b) => b.column + 1))
    for (const b of group) b.columns = columns
  }
  for (const block of blocks) {
    if (block.from >= edge) {
      close()
      group = []
    }
    while (group.some((o) => o.column === block.column && o.to > block.from)) block.column++
    group.push(block)
    edge = Math.max(edge, block.to)
  }
  close()
  return blocks
}

/**
 * A week column is narrow. Up to `most` sit side by side; past that, the ones without a column of their own become
 * one box with a list, placed over exactly the hours they take. Nothing shown ever looks shorter than it is.
 */
export function fit(blocks: Block[], most: number) {
  const hidden = blocks.filter((b) => b.columns > most && b.column >= most - 1)
  const more: { from: number; to: number; column: number; columns: number; hidden: Block[] }[] = []
  for (const b of hidden) {
    const open = more.at(-1)
    if (open && b.from < open.to) {
      open.hidden.push(b)
      open.to = Math.max(open.to, b.to)
    } else more.push({ from: b.from, to: b.to, column: most - 1, columns: most, hidden: [b] })
  }
  return { blocks: blocks.filter((b) => !hidden.includes(b)).map((b) => (b.columns > most ? { ...b, columns: most } : b)), more }
}

/* ---- in a few words ---- */

const GROUPED: [string, (i: Item) => boolean][] = [["deadline", isDeadline], ["competition", (i) => i.type === "comp"], ["session", (i) => i.type === "practice" || i.type === "write"], ["done", (i) => i.done && !i.draft]]
export const summary = (items: Item[]) => GROUPED.flatMap(([word, is]) => {
  const n = items.filter((i) => !i.cancelled && is(i)).length
  return n ? [`${n} ${n > 1 && word !== "done" ? `${word}s` : word}`] : []
}).join(" · ")
