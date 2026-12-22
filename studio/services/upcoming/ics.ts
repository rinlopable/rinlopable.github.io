/*
  Calendar files (.ics, RFC 5545): one copy made now, not a connection that stays.
  Only what is public about a competition goes out: no notes, no status, no ids of
  studio's own. A file that comes in is only read. what happens with it is reviewed.
*/
import { isDay } from "../../../src/lib/activity"
import { Invalid } from "../backup"
import { type Details, instantIn, isDayOnly, isZone, isoOf, LINKS, nextDay, type Saved, TEXTS } from "./model"

const escape = (text: string) => text.replaceAll("\\", "\\\\").replaceAll(";", "\\;").replaceAll(",", "\\,").replace(/\r?\n/g, "\\n")
const unescape = (text: string) => text.replace(/\\([\\;,nN])/g, (_, c: string) => (c.toLowerCase() === "n" ? "\n" : c))
const stamp = (iso: string) => iso.replaceAll(/[-:]/g, "")
const bytes = new TextEncoder()

/** lines of 75 bytes at most, never through the middle of a character */
function fold(line: string) {
  let out = ""
  let size = 0
  for (const char of line) {
    const more = bytes.encode(char).length
    if (size + more > 75) {
      out += "\r\n "
      size = 1
    }
    out += char
    size += more
  }
  return out
}

const times = (start: string, end?: string) => isDayOnly(start)
  // the end of a day-long entry is the morning after
  ? [`DTSTART;VALUE=DATE:${stamp(start)}`, `DTEND;VALUE=DATE:${stamp(nextDay(end && isDayOnly(end) && end >= start ? end : start))}`]
  : [`DTSTART:${stamp(start)}`, end && !isDayOnly(end) ? `DTEND:${stamp(end)}` : ""]

export function toIcs(events: Saved[], { deadlines, now }: { deadlines: boolean; now: Date }) {
  const made = stamp(isoOf(now.getTime()))
  const skipped: string[] = []
  let entries = 0
  const entry = (uid: string, summary: string, when: string[], more: (string | false | undefined)[]) => {
    entries++
    return ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${made}`, ...when, `SUMMARY:${escape(summary)}`, ...more, "END:VEVENT"]
  }
  const body = events.flatMap((e) => {
    const about = [e.organizer && `organized by: ${e.organizer}`, e.format && `format: ${e.format}`, e.ctftimeUrl && `ctftime: ${e.ctftimeUrl}`, e.registrationUrl && `register: ${e.registrationUrl}`, e.platformUrl && `platform: ${e.platformUrl}`].filter(Boolean).join("\n")
    const common = [e.website && `URL:${e.website}`, e.location && `LOCATION:${escape(e.location)}`]
    const out = e.start
      ? entry(e.uid, e.name, times(e.start, e.end), [...common, about && `DESCRIPTION:${escape(about)}`, `STATUS:${e.called === "cancelled" ? "CANCELLED" : e.called === "postponed" ? "TENTATIVE" : "CONFIRMED"}`])
      : []
    if (!e.start) skipped.push(e.name)
    if (deadlines) {
      for (const [kind, at, words] of [["registration", e.regDeadline, "registration closes"], ["writeup", e.writeupDeadline, "write-ups due"]] as const) {
        if (at) out.push(...entry(`${e.uid}-${kind}`, `${words}: ${e.name}`, times(at), [...common, `X-RINVERSE-DEADLINE:${kind}`, e.called === "cancelled" && "STATUS:CANCELLED"]))
      }
    }
    return out
  })
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//rinverse//studio//EN", "CALSCALE:GREGORIAN", ...body, "END:VCALENDAR"]
  return { text: lines.filter(Boolean).map((l) => fold(l as string)).join("\r\n") + "\r\n", entries, skipped }
}

export type Incoming = { uid: string; fields: Partial<Details> }

type Property = { value: string; params: Record<string, string> }
const MOST = 500

const hostOf = (url: string) => { try { return new URL(url).hostname } catch { return "" } }
export const isLink = (text: string) => /^https?:\/\/[^\s<>"]+$/i.test(text) && hostOf(text) !== ""

export function fromIcs(text: string, fallback: string) {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new Invalid("that is not a calendar file (.ics)")
  const warnings: string[] = []
  const blocks: Map<string, Property>[] = []
  let block: Map<string, Property> | undefined
  let inner = 0
  // a line that starts with a space belongs to the one before it
  for (const line of text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const upper = line.trim().toUpperCase()
    if (upper === "BEGIN:VEVENT") block = new Map()
    else if (upper === "END:VEVENT" && block) {
      blocks.push(block)
      block = undefined
    } else if (!block) continue
    // alarms and the like inside an event are not the event
    else if (upper.startsWith("BEGIN:")) inner++
    else if (upper.startsWith("END:")) inner--
    else if (!inner) {
      const match = /^([A-Z0-9-]+)((?:;[A-Z0-9-]+=(?:"[^"]*"|[^;:]*))*):(.*)$/i.exec(line)
      if (!match) continue
      const params = Object.fromEntries([...match[2].matchAll(/;([^=]+)=("[^"]*"|[^;]*)/g)].map((m) => [m[1].toUpperCase(), m[2].replace(/^"|"$/g, "")]))
      block.set(match[1].toUpperCase(), { value: match[3], params })
    }
    if (blocks.length > MOST) throw new Invalid(`that file has more than ${MOST} entries`)
  }

  let floating = false
  const moment = (p: Property | undefined, end: boolean): string | undefined => {
    if (!p) return undefined
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(p.value.trim())
    if (!m) return undefined
    const day = `${m[1]}-${m[2]}-${m[3]}`
    if (!isDay(day)) return undefined
    // a day-long end names the morning after
    if (!m[4]) return end ? new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : day
    if (m[7]) return `${day}T${m[4]}:${m[5]}:${m[6] ?? "00"}Z`
    const zone = p.params.TZID
    if (!zone || !isZone(zone)) floating = true
    return instantIn(day, `${m[4]}:${m[5]}`, zone && isZone(zone) ? zone : fallback)?.iso
  }

  const events = new Map<string, Incoming>()
  const deadlines: [uid: string, kind: string, at: string][] = []
  let repeating = 0
  for (const b of blocks) {
    const read = (name: string) => unescape(b.get(name)?.value ?? "").trim()
    const uid = read("UID").slice(0, 200)
    if (!uid) continue
    if (b.has("RRULE") || b.has("RECURRENCE-ID")) {
      repeating++
      continue
    }
    const start = moment(b.get("DTSTART"), false)
    const kind = read("X-RINVERSE-DEADLINE")
    if (kind) {
      if (start) deadlines.push([uid.slice(0, -(kind.length + 1)), kind, start])
      continue
    }
    let end = moment(b.get("DTEND"), true)
    const lasts = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(read("DURATION"))
    if (!end && lasts && start && !isDayOnly(start)) end = isoOf(Date.parse(start) + ((+lasts[1] || 0) * 1440 + (+lasts[2] || 0) * 60 + (+lasts[3] || 0)) * 60_000)
    const fields: Partial<Details> = {}
    const put = (key: keyof typeof TEXTS, value: string) => { if (value) fields[key] = value.slice(0, TEXTS[key]) }
    let name = read("SUMMARY").replace(/\s+/g, " ")
    const format = /\s+\((Jeopardy|Attack-Defense|Attack-Defence|Hack quest)\)$/i.exec(name)
    if (format) {
      name = name.slice(0, format.index)
      put("format", format[1])
    }
    put("name", name)
    put("location", read("LOCATION").replace(/\s+/g, " "))
    put("website", read("URL"))
    for (const line of read("DESCRIPTION").split("\n")) {
      const said = /^(organized by|format|ctftime|register|platform): (.+)$/.exec(line.trim())
      if (said) put(({ "organized by": "organizer", format: "format", ctftime: "ctftimeUrl", register: "registrationUrl", platform: "platformUrl" } as const)[said[1] as "format"], said[2])
    }
    const ctftime = /^(\d+)@ctftime\.org$/.exec(uid)?.[1] ?? /^https:\/\/ctftime\.org\/event\/(\d+)\/?$/.exec(fields.ctftimeUrl ?? "")?.[1]
    if (ctftime) {
      fields.ctftimeId = Number(ctftime)
      fields.ctftimeUrl = `https://ctftime.org/event/${ctftime}/`
    }
    // only real web addresses are kept, so nothing else can ever be clicked
    for (const key of LINKS) if (fields[key] && !isLink(fields[key])) delete fields[key]
    if (start) fields.start = start
    if (end && start && end >= start) fields.end = end
    const status = read("STATUS").toUpperCase()
    if (status === "CANCELLED") fields.called = "cancelled"
    if (events.has(uid)) warnings.push(`“${fields.name ?? uid}” is in the file twice. the later one is used`)
    events.set(uid, { uid, fields })
  }
  for (const [uid, kind, at] of deadlines) {
    const event = events.get(uid)
    if (event) event.fields[kind === "registration" ? "regDeadline" : "writeupDeadline"] = at
  }
  if (repeating) warnings.push(`${repeating} repeating ${repeating === 1 ? "entry is" : "entries are"} left out. studio keeps single competitions`)
  if (floating) warnings.push(`some times name no zone studio knows. they are read as ${fallback}: check them`)
  const all = [...events.values()].filter((e) => e.fields.name)
  if (!all.length) throw new Invalid("there is no competition in that file")
  return { events: all, warnings }
}
