/*
  Competitions that are still to come: what is known about one, and everything that
  follows from it and the clock. Nothing here reads a file, so the page uses it too.

  A moment is either a day, "2026-12-25", or an instant in utc, "2026-12-25T08:00:00Z".
  A day stays a day: no clock time is ever made up for it.
*/
import { dayIn, isDay } from "../../../src/lib/activity"
import { isTimeZone } from "../../../src/lib/time"

export const STATUSES = ["watching", "registered", "participating", "participated", "skipped"] as const
export type Status = (typeof STATUSES)[number]
export const REMINDED = ["registration", "start", "end", "writeup"] as const
export type Reminded = (typeof REMINDED)[number]
export const PRESETS = [10080, 4320, 1440, 360, 60] as const

export const TEXTS = {
  name: 160, organizer: 160, website: 500, registrationUrl: 500, platformUrl: 500, ctftimeUrl: 500, format: 80,
  location: 160, teamSize: 80, eligibility: 500, notes: 5000, publishNote: 500,
} as const
export const LINKS = ["website", "registrationUrl", "platformUrl", "ctftimeUrl"] as const
export const CHOICES = { mode: ["online", "onsite", "hybrid"], participation: ["individual", "team"], called: ["cancelled", "postponed"] } as const
export const MOMENTS = ["start", "end", "regDeadline", "writeupDeadline", "embargo"] as const
export type Moment = (typeof MOMENTS)[number]
const FIELD: Record<Reminded, Moment> = { registration: "regDeadline", start: "start", end: "end", writeup: "writeupDeadline" }

export const LABELS: Record<string, string> = {
  name: "name", organizer: "organizer", website: "official website", registrationUrl: "registration page", platformUrl: "ctf platform",
  ctftimeUrl: "ctftime page", ctftimeId: "ctftime id", format: "format", mode: "where", location: "location", participation: "you take part",
  teamSize: "team size", eligibility: "who may join", start: "starts", end: "ends", zone: "its time zone", regDeadline: "registration closes",
  writeupDeadline: "write-ups due", embargo: "do not publish before", publishNote: "publishing rules", hours: "length in hours",
  called: "called off", verified: "checked on", notes: "private notes", status: "your status",
}

export type Reminder = { what: Reminded; before: number }
export type Details = Partial<Record<keyof typeof TEXTS | Moment, string>> & {
  name: string
  mode?: (typeof CHOICES.mode)[number]
  participation?: (typeof CHOICES.participation)[number]
  called?: (typeof CHOICES.called)[number]
  zone?: string
  ctftimeId?: number
  hours?: number
  verified?: string
}
export type Saved = Details & {
  id: string
  /** stays the same in every calendar file, so an import finds it again */
  uid: string
  status: Status
  source: { kind: "manual" | "ctftime" | "ics" | "google"; at: string }
  /** what the source said last, to tell its changes from yours */
  origin?: Partial<Details>
  reminders?: Reminder[]
  /** the competition record it became, by its id */
  competition?: string
  /** the google calendar events it is read from: the competition, [REG] and [WU] */
  google?: { event?: string; reg?: string; wu?: string }
  /** which of those are gone from google. said until you keep or remove them */
  missing?: ("event" | "reg" | "wu")[]
}

export const isDayOnly = (moment: string) => moment.length === 10
const MINUTE = 60_000
export const isoOf = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
export const isInstant = (text: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(text) && isDay(text.slice(0, 10)) && !Number.isNaN(Date.parse(text))
export const isMoment = (text: unknown): text is string => typeof text === "string" && (isDay(text) || isInstant(text))
export const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/* wall clocks */

const formats = new Map<string, Intl.DateTimeFormat>()
/** what a clock in `zone` shows at this instant */
export function wallIn(ms: number, zone: string) {
  let format = formats.get(zone)
  if (!format) formats.set(zone, (format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })))
  const p = Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, ms: Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) }
}

/**
 * The instant a clock in `zone` shows this. Null when it never does, because clocks
 * jumped over it. `twice` when they went back and showed it two times: the first is taken.
 */
export function instantIn(day: string, time: string, zone: string) {
  const wall = Date.parse(`${day}T${time}:00Z`)
  const offset = (ms: number) => wallIn(ms, zone).ms - ms
  const found = [...new Set([wall - offset(wall - 86_400_000), wall - offset(wall + 86_400_000)])].filter((ms) => ms + offset(ms) === wall).sort((a, b) => a - b)
  return found.length ? { iso: isoOf(found[0]), twice: found.length > 1 } : null
}

/** where a day begins in a zone. a few places skip midnight, and then the day begins at one */
const dayStart = (day: string, zone: string) => Date.parse((instantIn(day, "00:00", zone) ?? instantIn(day, "01:00", zone))?.iso ?? `${day}T00:00:00Z`)

/** the first and last instant a moment covers, seen from `zone` */
export const opens = (moment: string, zone: string) => (isDayOnly(moment) ? dayStart(moment, zone) : Date.parse(moment))
export const closes = (moment: string, zone: string) => (isDayOnly(moment) ? dayStart(nextDay(moment), zone) : Date.parse(moment))
export const dayOfMoment = (moment: string, zone: string) => (isDayOnly(moment) ? moment : dayIn(new Date(moment), zone))

/* what follows from the clock */

export type State = "upcoming" | "live" | "ended" | "started" | "unknown" | "cancelled" | "postponed"
export function stateOf(e: Details, now: number, zone: string): State {
  if (e.called) return e.called
  if (!e.start) return e.end && now >= closes(e.end, zone) ? "ended" : "unknown"
  if (now < opens(e.start, zone)) return "upcoming"
  if (e.end) return now < closes(e.end, zone) ? "live" : "ended"
  // without an end nobody can say whether it is over
  return "started"
}

export const passed = (moment: string, now: number, zone: string) => now >= closes(moment, zone)
export const registrationOf = (e: Details, now: number, zone: string) => (!e.regDeadline ? "unknown" : passed(e.regDeadline, now, zone) ? "closed" : "open")

/** hours, from start and end. what you typed only counts when one of them is missing */
export function hoursOf(e: Details, zone: string) {
  if (e.start && e.end) return Math.round((closes(e.end, zone) - opens(e.start, zone)) / 3_600_000)
  return e.hours
}

/** the days it covers, seen from `zone`. an end on the stroke of midnight does not count the next day */
export function daysOf(e: Details, zone: string) {
  if (!e.start) return []
  const first = dayOfMoment(e.start, zone)
  const last = !e.end ? first : isDayOnly(e.end) ? e.end : dayIn(new Date(Math.max(opens(e.start, zone), Date.parse(e.end) - 1000)), zone)
  const days = [first]
  while (days.at(-1)! < last && days.length < 62) days.push(nextDay(days.at(-1)!))
  return days
}
export const onWeekend = (e: Details, zone: string) => daysOf(e, zone).some((d) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))

/** `ms` is how long both run, and is only there when both have clock times */
export type Conflict = { a: string; b: string; maybe: boolean; ms?: number }
/** saturday and sunday of this week's weekend, or of the one after. on a sunday, this one is still on */
export function weekendOf(today: string, ahead = 0): [string, string] {
  const day = new Date(`${today}T00:00:00Z`)
  const saturday = day.getTime() + ((day.getUTCDay() === 0 ? -1 : 6 - day.getUTCDay()) + 7 * ahead) * 86_400_000
  const on = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  return [on(saturday), on(saturday + 86_400_000)]
}

/** 90_000_000 is "1 day 1 hour": the two largest parts that are not nothing */
export function lasting(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const parts = ([[Math.floor(minutes / 1440), "day"], [Math.floor((minutes % 1440) / 60), "hour"], [minutes % 60, "minute"]] as const).filter(([n]) => n > 0)
  return parts.slice(0, 2).map(([n, unit]) => `${n} ${unit}${n === 1 ? "" : "s"}`).join(" ")
}

/** two that you have not skipped, running at the same time. without an end to compare, nothing is claimed */
export function conflictsOf(events: Saved[], now: number, zone: string): Conflict[] {
  const spans = events.flatMap((e) => {
    const end = e.end ?? (e.start && isDayOnly(e.start) ? e.start : undefined)
    if (e.status === "skipped" || e.called || !e.start || !end) return []
    const [from, to] = [opens(e.start, zone), closes(end, zone)]
    return to > now ? [{ id: e.id, from, to, vague: isDayOnly(e.start) || isDayOnly(end) }] : []
  }).sort((a, b) => a.from - b.from)
  return spans.flatMap((a, i) => spans.slice(i + 1).filter((b) => b.from < a.to).map((b) => {
    const maybe = a.vague || b.vague
    return { a: a.id, b: b.id, maybe, ...(!maybe && { ms: Math.min(a.to, b.to) - b.from }) }
  }))
}

/** the next thing that happens to it, to sort by */
export function nextDeadline(e: Saved, now: number, zone: string) {
  const open = e.status === "watching"
  return [open && e.regDeadline, e.start, e.status !== "skipped" && e.writeupDeadline]
    .flatMap((m) => (m && !passed(m, now, zone) ? [closes(m, zone)] : [])).sort((a, b) => a - b)[0]
}

/* reminders */

export type Due = { key: string; id: string; name: string; what: Reminded; before: number; at: string; target: number; fire: number; missed: boolean }
/** long gone ones stop asking for attention */
const FORGET_MS = 30 * 86_400_000

/**
 * What to remind you of now, and what is next. Of several reminders for one thing
 * only the latest that is due speaks, so nothing is said twice. Moving the date
 * makes a new key, so it is reminded again.
 */
export function remindersOf(events: Saved[], done: Record<string, string>, now: number, zone: string) {
  const due: Due[] = []
  const later: Due[] = []
  for (const e of events) {
    if (e.status === "skipped" || e.called) continue
    for (const what of REMINDED) {
      const at = e[FIELD[what]]
      // once you are in, registration has nothing left to say
      if (!at || (what === "registration" && e.status !== "watching")) continue
      const target = what === "start" ? opens(at, e.zone ?? zone) : closes(at, e.zone ?? zone)
      const all = [...new Set((e.reminders ?? []).filter((r) => r.what === what).map((r) => r.before))]
        .map((before) => ({ key: `${e.id}|${what}|${before}|${at}`, id: e.id, name: e.name, what, before, at, target, fire: target - before * MINUTE, missed: now >= target }))
        .sort((a, b) => a.fire - b.fire)
      const last = all.filter((r) => r.fire <= now).at(-1)
      const next = all.find((r) => r.fire > now)
      if (next) later.push(next)
      if (!last || now - target > FORGET_MS) continue
      const answer = done[last.key]
      if (answer === "dismissed" || (answer && Date.parse(answer) > now)) continue
      due.push(last)
    }
  }
  return { due: due.sort((a, b) => a.target - b.target), later: later.sort((a, b) => a.fire - b.fire) }
}

export function beforeWords(minutes: number) {
  const [n, unit] = minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"]
  return `${n} ${unit}${n === 1 ? "" : "s"} before`
}

/* what a source says, against what you have */

export const SOURCED = ["name", "organizer", "website", "registrationUrl", "platformUrl", "ctftimeUrl", "ctftimeId", "format", "mode", "location", "eligibility", "start", "end", "regDeadline", "writeupDeadline", "called"] as const
export type Change = { field: (typeof SOURCED)[number]; before?: string | number; after: string | number; yours: boolean }

/**
 * What the source says differently now. Something it said before and you changed or
 * declined is not asked again. `yours` marks values the source did not put there.
 */
export function changesOf(saved: Saved, incoming: Partial<Details>): Change[] {
  return SOURCED.flatMap((field) => {
    const after = incoming[field]
    const before = saved[field]
    if (after === undefined || after === "" || after === before || after === saved.origin?.[field]) return []
    return [{ field, before, after, yours: before !== undefined && before !== saved.origin?.[field] }]
  })
}

export const isZone = isTimeZone
