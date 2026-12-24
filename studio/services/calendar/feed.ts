/*
  Reading a subscribed calendar (the private iCal address of one Google calendar).
  Unlike a file you import once (../upcoming/ics.ts), this one is read again and again,
  so it has to follow repeating events, their exceptions and their cancellations, and
  give the same thing the same key every time.

  Nothing is guessed silently: what studio cannot follow is listed in `problems`.
  Who organizes or attends an event is never read.
*/
import { isTimeZone } from "../../../src/lib/time"
import { instantIn, isoOf } from "../upcoming/model"

export type Kind = "comp" | "reg" | "wu" | "practice" | "write"
export interface Occurrence {
  /** uid, plus the original time for one of a series. the same on every read */
  key: string
  uid: string
  title: string
  name: string
  kind: Kind
  allDay: boolean
  /** an instant, or a day when allDay. the end of an all-day event is its last day */
  start: string
  end?: string
  status: "confirmed" | "tentative" | "cancelled"
  recurring: boolean
  /** this one was changed apart from its series */
  moved: boolean
  location: string
  description: string
  url: string
}

type Property = { value: string; params: Record<string, string> }
type Block = Map<string, Property[]>
/** a clock reading as the event wrote it */
type Wall = { day: string; time: string; zone: string; allDay: boolean }

const DAY = 86_400_000
const MOST_EVENTS = 5000
const MOST_TIMES = 1000
const PREFIXES: Record<string, Kind> = { REG: "reg", WU: "wu", PRACTICE: "practice", WRITE: "write" }
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

const unescape = (text: string) => text.replace(/\\([\\;,nN])/g, (_, c: string) => (c.toLowerCase() === "n" ? "\n" : c))
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`)
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
const plus = (day: string, days: number) => dayOf(ms(day) + days * DAY)
const weekday = (day: string) => new Date(ms(day)).getUTCDay()

function blocksOf(text: string) {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/)
  if (!/^\s*BEGIN:VCALENDAR/i.test(lines[0] ?? "")) throw new Error("that is not a calendar feed")
  // half a calendar would look like deleted events
  if (!lines.some((l) => l.trim().toUpperCase() === "END:VCALENDAR")) throw new Error("the calendar was cut off, so nothing of it is used")
  const blocks: Block[] = []
  let block: Block | undefined
  let inner = 0
  let zone = ""
  for (const line of lines) {
    const upper = line.trim().toUpperCase()
    if (upper === "BEGIN:VEVENT") block = new Map()
    else if (upper === "END:VEVENT" && block) {
      blocks.push(block)
      block = undefined
      if (blocks.length > MOST_EVENTS) throw new Error(`that calendar has more than ${MOST_EVENTS} entries`)
    } else if (!block) {
      if (upper.startsWith("X-WR-TIMEZONE:")) zone = line.slice(line.indexOf(":") + 1).trim()
    } else if (upper.startsWith("BEGIN:")) inner++
    else if (upper.startsWith("END:")) inner--
    else if (!inner) {
      const match = /^([A-Z0-9-]+)((?:;[A-Z0-9-]+=(?:"[^"]*"|[^;:]*))*):(.*)$/i.exec(line)
      if (!match) continue
      const params = Object.fromEntries([...match[2].matchAll(/;([^=]+)=("[^"]*"|[^;]*)/g)].map((m) => [m[1].toUpperCase(), m[2].replace(/^"|"$/g, "")]))
      const name = match[1].toUpperCase()
      block.set(name, [...(block.get(name) ?? []), { value: match[3], params }])
    }
  }
  return { blocks, zone }
}

export function readFeed(text: string, { from, to, zone }: { from: string; to: string; zone: string }) {
  const { blocks, zone: said } = blocksOf(text)
  const home = isTimeZone(said) ? said : zone
  const problems = new Set<string>()

  const wall = (value: string, params: Record<string, string> = {}): Wall | undefined => {
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d*(Z)?)?$/.exec(value.trim())
    if (!m) return undefined
    const day = `${m[1]}-${m[2]}-${m[3]}`
    if (Number.isNaN(ms(day)) || dayOf(ms(day)) !== day) return undefined
    if (!m[4]) return { day, time: "00:00", zone: "UTC", allDay: true }
    if (m[6]) return { day, time: `${m[4]}:${m[5]}`, zone: "UTC", allDay: false }
    const named = params.TZID
    if (named && !isTimeZone(named)) problems.add(`the time zone “${named}” is unknown. read as ${home}`)
    return { day, time: `${m[4]}:${m[5]}`, zone: named && isTimeZone(named) ? named : home, allDay: false }
  }

  /** a time the clocks jumped over is read with the offset from before the jump */
  const instant = (w: Wall) => {
    const found = instantIn(w.day, w.time, w.zone)
    if (found) return Date.parse(found.iso)
    return Date.parse(instantIn(plus(w.day, -1), w.time, w.zone)!.iso) + DAY
  }
  const stamp = (w: Wall) => (w.allDay ? w.day : isoOf(instant(w)))

  const read = (b: Block, name: string) => unescape(b.get(name)?.[0]?.value ?? "").trim()
  const moment = (b: Block, name: string) => { const p = b.get(name)?.[0]; return p && wall(p.value, p.params) }
  const list = (b: Block, name: string) => (b.get(name) ?? []).flatMap((p) => p.value.split(",").map((v) => wall(v, p.params)).filter((w) => w !== undefined))

  /** how long it lasts: days for all-day ones, milliseconds otherwise */
  const lengthOf = (b: Block, start: Wall) => {
    const end = moment(b, "DTEND")
    if (end) return start.allDay ? Math.max(0, (ms(end.day) - ms(start.day)) / DAY - 1) : Math.max(0, instant(end) - instant(start))
    const d = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(read(b, "DURATION"))
    if (!d) return 0
    const minutes = (+(d[1] ?? 0) * 7 + +(d[2] ?? 0)) * 1440 + +(d[3] ?? 0) * 60 + +(d[4] ?? 0)
    return start.allDay ? Math.max(0, minutes / 1440 - 1) : minutes * 60_000
  }

  const occurrence = (b: Block, start: Wall, length: number, key: string, recurring: boolean, moved: boolean): Occurrence => {
    const title = read(b, "SUMMARY").replace(/\s+/g, " ").slice(0, 200) || "(no title)"
    const prefix = /^\[(REG|WU|PRACTICE|WRITE)\]\s*/i.exec(title)
    const status = read(b, "STATUS").toUpperCase()
    const at = start.allDay ? undefined : instant(start)
    return {
      key, uid: read(b, "UID"), title,
      name: prefix ? title.slice(prefix[0].length) : title,
      kind: prefix ? PREFIXES[prefix[1].toUpperCase()] : "comp",
      allDay: start.allDay,
      start: stamp(start),
      end: at === undefined ? plus(start.day, length) : length ? isoOf(at + length) : undefined,
      status: status === "CANCELLED" ? "cancelled" : status === "TENTATIVE" ? "tentative" : "confirmed",
      recurring, moved,
      location: read(b, "LOCATION").slice(0, 300),
      description: read(b, "DESCRIPTION").slice(0, 4000),
      url: /^https?:\/\/[^\s<>"]+$/i.test(read(b, "URL")) ? read(b, "URL") : "",
    }
  }

  // one copy of each thing: the newest, by its revision number and then its stamp
  const version = (b: Block) => `${read(b, "SEQUENCE").padStart(9, "0")} ${read(b, "LAST-MODIFIED") || read(b, "DTSTAMP")}`
  const series = new Map<string, { main?: Block; changes: Map<string, Block> }>()
  for (const b of blocks) {
    const uid = read(b, "UID")
    if (!uid || !moment(b, "DTSTART") && !moment(b, "RECURRENCE-ID")) continue
    const one = series.get(uid) ?? { changes: new Map<string, Block>() }
    series.set(uid, one)
    const of = moment(b, "RECURRENCE-ID")
    if (b.get("RECURRENCE-ID")?.[0].params.RANGE) problems.add(`“${read(b, "SUMMARY")}” changes a whole tail of a series. only that one time is changed here`)
    const id = of && stamp(of)
    const old = id === undefined ? one.main : one.changes.get(id)
    if (old && version(old) >= version(b)) continue
    if (id === undefined) one.main = b
    else one.changes.set(id, b)
  }

  const events: Occurrence[] = []
  const inRange = (e: Occurrence) => (e.allDay ? e.end! >= from.slice(0, 10) && e.start < to.slice(0, 10) : (e.end ?? e.start) >= from && e.start < to)
  const keep = (e: Occurrence) => { if (inRange(e)) events.push(e) }

  for (const [uid, { main, changes }] of series) {
    const start = main && moment(main, "DTSTART")
    if (main && start) {
      const length = lengthOf(main, start)
      const rule = read(main, "RRULE")
      const extra = list(main, "RDATE")
      const repeats = Boolean(rule) || extra.length > 0
      if (!repeats) keep(occurrence(main, start, length, uid, false, false))
      else {
        const skipped = new Set(list(main, "EXDATE").map(stamp))
        const times = new Map<string, Wall>()
        for (const day of daysOfRule(rule, start, plus(from.slice(0, 10), -366 - (start.allDay ? length : Math.ceil(length / DAY))), to.slice(0, 10), instant, problems, read(main, "SUMMARY"))) times.set(stamp({ ...start, day }), { ...start, day })
        for (const w of extra) times.set(stamp(w), w)
        for (const [id, w] of times) if (!skipped.has(id) && !changes.has(id)) keep(occurrence(main, w, length, `${uid}/${id}`, true, false))
      }
    }
    for (const [id, b] of changes) {
      // a cancelled one may carry nothing but the time it cancels
      const when = moment(b, "DTSTART") ?? moment(b, "RECURRENCE-ID")!
      const own = moment(b, "DTSTART") && (b.has("DTEND") || b.has("DURATION"))
      const source = read(b, "SUMMARY") || !main ? b : new Map([...b, ["SUMMARY", main.get("SUMMARY") ?? []]])
      const length = own ? lengthOf(b, when) : main && moment(main, "DTSTART") ? lengthOf(main, moment(main, "DTSTART")!) : 0
      keep(occurrence(source, when, length, `${uid}/${id}`, true, read(b, "STATUS").toUpperCase() !== "CANCELLED" && stamp(when) !== id))
    }
  }
  events.sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key))
  return { events, problems: [...problems], zone: home }
}

/** the days a rule lands on between `floor` and `last`. earlier ones still count towards COUNT */
function daysOfRule(rule: string, start: Wall, floor: string, last: string, instant: (w: Wall) => number, problems: Set<string>, title: string) {
  if (!rule) return [start.day]
  const part = Object.fromEntries(rule.split(";").map((p) => p.split("=") as [string, string]))
  const known = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]
  const odd = Object.keys(part).find((k) => !known.includes(k))
  const yearlyDays = part.FREQ === "YEARLY" && part.BYDAY && !part.BYMONTH
  if (odd || yearlyDays || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(part.FREQ)) {
    problems.add(`“${title}” repeats in a way studio cannot follow (${odd ?? part.FREQ}). only its first time is shown`)
    return [start.day]
  }
  const interval = Math.max(1, Number(part.INTERVAL) || 1)
  const count = Number(part.COUNT) || Number.POSITIVE_INFINITY
  const numbers = (name: string) => part[name]?.split(",").map(Number)
  const months = numbers("BYMONTH")
  const dates = numbers("BYMONTHDAY")
  const by = part.BYDAY?.split(",").map((d) => ({ nth: Number(d.slice(0, -2)) || 0, day: WEEKDAYS.indexOf(d.slice(-2)) }))
  const spots = numbers("BYSETPOS")
  const until = part.UNTIL
  const ended = (day: string) => {
    if (!until) return false
    const compact = day.replaceAll("-", "")
    if (!until.includes("T")) return compact > until
    const limit = Date.parse(until.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z?$/, "$1-$2-$3T$4:$5:$6Z"))
    return instant({ ...start, day }) > limit
  }

  /** every day of one month the rule names */
  const inMonth = (year: number, month: number) => {
    const size = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const all = Array.from({ length: size }, (_, i) => `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`)
    if (!by && !dates) return all.filter((d) => d.slice(8) === start.day.slice(8))
    return all.filter((day, i) => {
      const date = !dates || dates.includes(i + 1) || dates.includes(i - size)
      const named = !by || by.some((b) => b.day === weekday(day) && (!b.nth || b.nth === Math.floor(i / 7) + 1 || b.nth === -Math.floor((size - 1 - i) / 7) - 1))
      return date && named
    })
  }

  const first = start.day
  const year = Number(first.slice(0, 4))
  const month = Number(first.slice(5, 7))
  const weekStart = Math.max(0, WEEKDAYS.indexOf(part.WKST ?? "MO"))
  const monday = plus(first, -((weekday(first) - weekStart + 7) % 7))
  const period = (n: number): { days: string[]; from: string } => {
    if (part.FREQ === "DAILY") {
      const day = plus(first, n * interval)
      const fits = (!by || by.some((b) => b.day === weekday(day))) && (!months || months.includes(Number(day.slice(5, 7)))) && (!dates || dates.includes(Number(day.slice(8))))
      return { days: fits ? [day] : [], from: day }
    }
    if (part.FREQ === "WEEKLY") {
      const begin = plus(monday, n * interval * 7)
      const wanted = by?.map((b) => b.day) ?? [weekday(first)]
      const days = Array.from({ length: 7 }, (_, i) => plus(begin, i)).filter((d) => wanted.includes(weekday(d)) && (!months || months.includes(Number(d.slice(5, 7)))))
      return { days, from: begin }
    }
    if (part.FREQ === "MONTHLY") {
      const at = month - 1 + n * interval
      const [y, m] = [year + Math.floor(at / 12), (at % 12) + 1]
      return { days: !months || months.includes(m) ? inMonth(y, m) : [], from: `${y}-${String(m).padStart(2, "0")}-01` }
    }
    const y = year + n * interval
    return { days: (months ?? [month]).flatMap((m) => inMonth(y, m)), from: `${y}-01-01` }
  }

  // the first time is always one of them
  const out = [first]
  let seen = 1
  for (let n = 0; n < 40_000 && seen < count && out.length < MOST_TIMES; n++) {
    const { days, from } = period(n)
    if (from > last) break
    const chosen = spots ? spots.map((s) => days.at(s > 0 ? s - 1 : s)).filter((d): d is string => d !== undefined).sort() : days
    for (const day of chosen) {
      if (day <= first) continue
      if (ended(day) || seen >= count || day > last) return out
      if (day >= floor) out.push(day)
      seen++
    }
  }
  if (out.length >= MOST_TIMES) problems.add(`“${title}” repeats more than ${MOST_TIMES} times. the later ones are left out`)
  return out
}
