/*
  Everything the activity calendar knows about counting. Pure functions, shared
  by the site, the `activity:*` commands and the tests.
*/
import { TIME_ZONE } from "./time"

export const SOURCES = {
  picoctf: "picoctf",
  pwncollege: "pwn.college",
  cryptohack: "cryptohack",
  tryhackme: "tryhackme",
  htb: "hack the box",
  rootme: "root-me",
  portswigger: "portswigger",
  ctf: "ctf",
  other: "other",
  writeups: "writeups",
} as const

export type Source = keyof typeof SOURCES

/** what can be logged by hand; "published" comes from write-ups only */
export const KINDS = ["solve", "room", "event"] as const
export type Kind = (typeof KINDS)[number] | "published"

/** smallest count for levels 1, 2, 3 and 4 */
export const LEVELS = [1, 2, 3, 5]
export const levelOf = (count: number) => LEVELS.filter((min) => count >= min).length

/** your ruling on an imported solve that meets an unnamed count on the same day */
export type Overlap = "included" | "additional"

export type Entry = {
  id: string
  /** YYYY-MM-DD, already in local time: never converted again */
  day: string
  source: Source
  kind: Kind
  count: number
  title?: string
  category?: string
  event?: string
  /** stable identifier, such as "cryptohack:rsa/name" */
  uid?: string
  /** content id of the write-up about this solve */
  writeup?: string
  /** absent means typed in by hand */
  origin?: "import" | "writeup"
  /** absent means not reviewed yet */
  overlap?: Overlap
  /** the platform's own count for the whole day, not one solve */
  total?: boolean
}

export type Activity = Entry & { href?: string }

export type WriteupSource = {
  id: string
  href: string
  title: string
  group: { slug: string; name: string; kind: string }
  category: string
  uid?: string
  /** both as YYYY-MM-DD */
  solved?: string
  published?: string
  /** from the ctf archive: practice, not the competition its folder is named after */
  archive?: boolean
}

export const dayIn = (date: Date, timeZone: string = TIME_ZONE) =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(date)

const DAY_MS = 86_400_000
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`)
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(utc(value)) &&
  isoDay(utc(value)) === value

export const addDays = (day: string, n: number) => isoDay(utc(day) + n * DAY_MS)

/** 0 is sunday */
export const weekday = (day: string) => new Date(utc(day)).getUTCDay()

export function daysOfYear(year: number) {
  const days = []
  for (let day = `${year}-01-01`; day.startsWith(`${year}-`); day = addDays(day, 1)) {
    days.push(day)
  }
  return days
}

/** "", "today", "yesterday", "-3" or YYYY-MM-DD; nothing in the future */
export function parseDay(input: string, today: string) {
  const text = input.trim().toLowerCase()
  const day =
    text === "" || text === "today"
      ? today
      : text === "yesterday"
        ? addDays(today, -1)
        : /^-\d{1,4}$/.test(text)
          ? addDays(today, Number(text))
          : text
  return isDay(day) && day <= today ? day : undefined
}

const FIELDS = [
  "id", "day", "source", "kind", "count",
  "title", "category", "event", "uid", "writeup", "origin", "overlap", "total",
]

/** matches an event name to its write-up folder: "Demo CTF 2026" is demo-ctf-2026 */
export const eventSlug = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

export const looksLikeFlag =(text: string) => /[\w-]{2,}\{[^}]*\}/.test(text)

/** why an entry may not go into the public data file */
export function problemWith(entry: Record<string, unknown>): string | undefined {
  const unknown = Object.keys(entry).filter((key) => !FIELDS.includes(key))
  if (unknown.length) return `field not allowed in public data: ${unknown.join(", ")}`
  const { id, day, source, kind, count, uid } = entry
  if (typeof id !== "string" || !id) return "missing id"
  if (typeof day !== "string" || !isDay(day)) return `bad day: ${day}`
  if (typeof source !== "string" || !Object.hasOwn(SOURCES, source) || source === "writeups") {
    return `bad source: ${source}`
  }
  if (!KINDS.includes(kind as never)) return `bad kind: ${kind}`
  if (!Number.isInteger(count) || (count as number) < 1) return `bad count: ${count}`
  if (![undefined, true].includes(entry.total as true)) return "bad total"
  if (![undefined, "included", "additional"].includes(entry.overlap as string)) return "bad overlap"
  for (const key of ["title", "category", "event", "uid", "writeup"]) {
    const value = entry[key]
    if (value === undefined) continue
    if (typeof value !== "string" || !value.trim()) return `bad ${key}`
    if (looksLikeFlag(value)) return `${key} looks like a flag`
  }
  // timestamps and long numbers reveal when, or who
  if (uid !== undefined && /\d{2}:\d{2}|\d{8,}/.test(uid as string)) {
    return "uid must not contain a timestamp or account number"
  }
}

export function parseEntries(data: unknown): Entry[] {
  if (!Array.isArray(data)) throw new Error("activity data must be a list")
  return data.map((entry, i) => {
    const problem = problemWith(entry)
    if (problem) throw new Error(`activity entry ${i + 1}: ${problem}`)
    return entry as Entry
  })
}

/** its id names a solve on a practice platform, so it is that solve and never a competition one */
export const ofPractice = (uid?: string) => /^(practice|cryptohack|pwncollege):/.test(uid ?? "")

const sourceOfWriteup = ({ uid, group, archive }: WriteupSource): Source => {
  if (archive) return "other"
  for (const name of [uid?.split(":")[0], group.slug]) {
    if (name && name !== "writeups" && Object.hasOwn(SOURCES, name)) return name as Source
  }
  return group.kind === "competition" && !ofPractice(uid) ? "ctf" : "other"
}

function fromWriteup(item: WriteupSource): Activity[] {
  const shared = { count: 1, title: item.title, href: item.href, category: item.category }
  const event = item.group.kind === "competition" && !item.archive && !ofPractice(item.uid) ? item.group.name : undefined
  return [
    // notes are not about a solve
    ...(item.solved && item.category !== "notes"
      ? [{
          ...shared, event,
          id: `solve:${item.id}`,
          day: item.solved,
          source: sourceOfWriteup(item),
          kind: "solve" as const,
          uid: item.uid,
          writeup: item.id,
          origin: "writeup" as const,
        }]
      : []),
    ...(item.published
      ? [{
          ...shared,
          id: `published:${item.id}`,
          day: item.published,
          source: "writeups" as const,
          kind: "published" as const,
          origin: "writeup" as const,
        }]
      : []),
  ]
}

/** why something counts the way it does. for studio; the website only needs the result */
export type Note =
  | { kind: "merged"; into: string; gone: string; days?: { kept: string; other: string; event: boolean } }
  | { kind: "unlinked"; writeup: string; record: string }
  | { kind: "inside"; into: string; ids: string[]; open: string[] }
  | { kind: "total"; id: string; said: number; known: number }
  | { kind: "twins"; ids: string[] }

const describeRecord = (r: Activity) =>
  `${r.day} ${SOURCES[r.source]} ${r.title ?? `(${r.count} unnamed)`}`

/**
 * Turns everything into one list in which each activity is counted once.
 * Anything uncertain is kept and reported in `warnings` for you to look at.
 */
export function collect(entries: Entry[], writeups: WriteupSource[], today: string) {
  const warnings: string[] = []
  const notes: Note[] = []
  const hrefs = new Map(writeups.map((w) => [w.id, w.href]))

  const all: Activity[] = [
    ...writeups.flatMap(fromWriteup),
    ...entries.map((e) => ({ ...e, href: e.writeup ? hrefs.get(e.writeup) : undefined })),
  ].filter((r) => r.day <= today)

  // 1. one record per identity: same id, same uid, or same linked write-up
  const seen = new Map<string, Activity>()
  const records: Activity[] = []
  for (const record of all) {
    const keys = [
      `id:${record.id}`,
      // a room is a solve too, so a write-up about one finds it
      record.kind !== "published" && record.uid && `uid:${record.kind === "room" ? "solve" : record.kind}:${record.uid}`,
      record.kind !== "published" && record.writeup && `writeup:${record.writeup}`,
    ].filter(Boolean) as string[]
    const kept = keys.map((key) => seen.get(key)).find(Boolean)

    if (!kept) {
      const copy = { ...record }
      records.push(copy)
      for (const key of keys) seen.set(key, copy)
      continue
    }
    // the event's own timestamp beats a date typed into a write-up
    const fromEvent = record.origin === "import" && record.source === "ctf"
    const note: Note = { kind: "merged", into: kept.id, gone: record.id }
    notes.push(note)
    if (kept.day !== record.day) {
      const days = [kept.day, record.day].sort()
      const day = fromEvent ? record.day : days[0]
      note.days = { kept: day, other: days.find((d) => d !== day)!, event: fromEvent }
      const rule = fromEvent ? "used the event's time" : "kept the earliest"
      warnings.push(`same solve on two days, ${rule}: ${describeRecord(kept)} / ${record.day}`)
      if (fromEvent || record.day < kept.day) kept.day = record.day
    }
    if (fromEvent) {
      kept.source = "ctf"
      // it is that recorded solve now, not a loose write-up
      kept.origin = "import"
      kept.event ??= record.event
    }
    kept.href ??= record.href
    kept.title ??= record.title
    kept.overlap ??= record.overlap
    for (const key of keys) seen.set(key, kept)
  }

  // a write-up about a competition with recorded solves may be one of them,
  // even when nobody linked the two yet: never count both
  const recorded = records.filter((r) => r.source === "ctf" && r.origin === "import" && !r.writeup)
  const practised = new Set(writeups.filter((w) => w.archive || ofPractice(w.uid)).map((w) => w.id))
  for (const r of [...records]) {
    if (r.origin !== "writeup" || r.kind !== "solve" || !r.writeup || practised.has(r.writeup)) continue
    const slugs = [r.writeup.split("/")[0], eventSlug(r.event ?? "")]
    const at = recorded.findIndex(
      (c) => (slugs.includes(eventSlug(c.event ?? "")) || c.id.startsWith(`ctf-${slugs[0]}-${c.day}-`)) && c.category === r.category,
    )
    if (at < 0) continue
    const [match] = recorded.splice(at, 1)
    records.splice(records.indexOf(r), 1)
    notes.push({ kind: "unlinked", writeup: r.id, record: match.id })
    warnings.push(`write-up not linked to its solve, run \`bun run activity:ctfd\`: ${r.writeup}`)
  }

  // 2. an unnamed count already includes dated solves known from elsewhere
  const isAggregate = (r: Activity) => !r.origin && !r.title && !r.uid && !r.writeup
  const covered = new Set<Activity>()
  for (const total of records.filter(isAggregate)) {
    const overlap = records.filter(
      (r) =>
        r.origin && !r.total && r.overlap !== "additional" && !covered.has(r) &&
        r.day === total.day && r.source === total.source && r.kind === total.kind &&
        !(r.event && total.event && r.event.toLowerCase() !== total.event.toLowerCase()),
    ).slice(0, total.count)
    if (!overlap.length) continue
    for (const r of overlap) covered.add(r)
    total.count -= overlap.length
    const open = overlap.filter((r) => r.overlap !== "included").map((r) => r.id)
    notes.push({ kind: "inside", into: total.id, ids: overlap.map((r) => r.id), open })
    const unreviewed = open.length
    if (unreviewed) {
      warnings.push(
        `please review: ${unreviewed} detailed solve(s) on ${total.day} ${SOURCES[total.source]} are counted as part of your unnamed count for now`,
      )
    }
  }

  // a platform's daily total already includes every solve known for that day
  for (const day of records.filter((r) => r.total)) {
    const known = records
      .filter((r) => !r.total && r.day === day.day && r.source === day.source && r.kind === day.kind)
      .filter((r) => !(day.overlap === "additional" && !r.origin && isAggregate(r)))
      .reduce((sum, r) => sum + r.count, 0)
    if (known) notes.push({ kind: "total", id: day.id, said: day.count, known })
    day.count = Math.max(0, day.count - known)
  }

  // 3. look-alikes are only reported
  const titles = new Map<string, string[]>()
  for (const r of records) {
    if (!r.title) continue
    const key = `${r.day} ${SOURCES[r.source]} ${r.kind} "${r.title.toLowerCase()}"`
    titles.set(key, [...(titles.get(key) ?? []), r.id])
  }
  for (const [key, ids] of titles) {
    if (ids.length < 2) continue
    notes.push({ kind: "twins", ids })
    warnings.push(`possible duplicate (${ids.length}x), please check: ${key}`)
  }

  return {
    records: records.filter((r) => r.count > 0).sort((a, b) => a.day.localeCompare(b.day)),
    warnings,
    /** the same, before what adds nothing was left out */
    all: records,
    notes,
  }
}

export function byDay(records: Activity[]) {
  const days = new Map<string, { total: number; records: Activity[] }>()
  for (const record of records) {
    const day = days.get(record.day) ?? { total: 0, records: [] }
    day.total += record.count
    day.records.push(record)
    days.set(record.day, day)
  }
  return days
}

export const activeDays = (records: Activity[], year?: number) =>
  [...byDay(records).keys()].filter((day) => !year || day.startsWith(`${year}-`))
