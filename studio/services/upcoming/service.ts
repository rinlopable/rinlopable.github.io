/*
  data/activity/private/upcoming.json: what you watch and what you want to be
  reminded of. Private, in your backups, and read by nothing that builds the website.
  It adds no activity, no solve and no competition record.

  Every change is worked out first, then written whole, and can be taken back.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isDay } from "../../../src/lib/activity"
import { eventSlug } from "../../../src/lib/activity"
import { eventId } from "../../../src/lib/ctfd"
import { shapeProblem } from "../../../src/lib/shapes"
import { TIME_ZONE } from "../../../src/lib/time"
import { Conflict, createStore, sha256, writeAtomic } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"
import { isObject } from "../settings/store"
import { ctfEvents } from "../writeups"
import { readCache } from "./ctftime"
import { fromIcs, type Incoming, isLink } from "./ics"
import {
  changesOf, CHOICES, closes, type Details, instantIn, isDayOnly, isMoment, isZone, LABELS, LINKS, MOMENTS, opens, REMINDED, type Reminder,
  type Saved, SOURCED, type Status, STATUSES, TEXTS, wallIn,
} from "./model"

export const UPCOMING = "data/activity/private/upcoming.json"
type File = { events: Saved[]; done: Record<string, string>; [more: string]: unknown }

export type Op =
  | { type: "add"; fields: Fields }
  | { type: "edit"; id: string; fields: Fields }
  | { type: "delete"; id: string }
  | { type: "discover"; ctftimeId: number }
  | { type: "status"; id: string; status: string }
  | { type: "remind"; id: string; reminders: Reminder[] }
  | { type: "done"; key: string; until: string }
  | { type: "link"; id: string; competition: string }
  | { type: "source"; id: string; take: string[] }
  | { type: "ics"; text: string; take?: Record<string, string[] | boolean> }
export type Fields = Record<string, unknown>

export function readUpcoming(root: string): { data: File; hash: string; problem?: string } {
  const path = join(root, UPCOMING)
  const empty = { events: [], done: {} }
  if (!existsSync(path)) return { data: empty, hash: "" }
  const text = readFileSync(path, "utf8")
  const hash = sha256(text)
  try {
    const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ""))
    if (isObject(data) && !shapeProblem(UPCOMING, data)) {
      return { data: { ...data, events: data.events as Saved[], done: (data.done ?? {}) as Record<string, string> }, hash }
    }
  } catch {}
  return { data: empty, hash, problem: `${UPCOMING} is damaged, so nothing is shown or changed. restore it from a backup, or fix it by hand` }
}

const newId = (prefix: string) => prefix + sha256(crypto.randomUUID()).slice(0, 10)

/** what the form sends, checked. a time without a day is nothing, a day without a time stays a day */
export function cleanFields(input: Fields, warnings: string[]): Details {
  const out: Record<string, unknown> = {}
  const zone = input.zone === undefined || input.zone === "" ? TIME_ZONE : input.zone
  if (!isZone(zone)) throw new Invalid("that is not a time zone")
  for (const [key, value] of Object.entries(input)) {
    if (value === "" || value === null || value === undefined) continue
    if (key in TEXTS) {
      const max = TEXTS[key as keyof typeof TEXTS]
      if (typeof value !== "string" || value.length > max) throw new Invalid(`${LABELS[key]} is too long`)
      const text = value.trim()
      if ((LINKS as readonly string[]).includes(key) && text && !isLink(text)) throw new Invalid(`the ${LABELS[key]} starts with https://`)
      if (text) out[key] = text
    } else if (key in CHOICES) {
      if (!(CHOICES[key as keyof typeof CHOICES] as readonly unknown[]).includes(value)) throw new Invalid(`studio does not know that ${LABELS[key]}`)
      out[key] = value
    } else if ((MOMENTS as readonly string[]).includes(key)) {
      const { day, time } = value as { day?: unknown; time?: unknown }
      if (!day && !time) continue
      if (typeof day !== "string" || !isDay(day)) throw new Invalid(`${LABELS[key]} needs a real date`)
      if (!time) out[key] = day
      else {
        if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Invalid(`${LABELS[key]} needs a time like 18:00`)
        const at = instantIn(day, time, zone)
        if (!at) throw new Invalid(`${LABELS[key]}: clocks in ${zone} jump over ${time} on that day`)
        if (at.twice) warnings.push(`${LABELS[key]}: clocks in ${zone} show ${time} twice that day. the first one is used`)
        out[key] = at.iso
      }
    } else if (key === "hours") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 24 * 90) throw new Invalid("the length is a number of hours")
      out.hours = value
    } else if (key === "ctftimeId") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw new Invalid("the ctftime id is a number")
      out.ctftimeId = value
    } else if (key === "verified") {
      if (typeof value !== "string" || !isDay(value)) throw new Invalid("checked on needs a real date")
      out.verified = value
    } else if (key !== "zone") throw new Invalid(`studio does not set "${key}"`)
  }
  if (typeof out.name !== "string") throw new Invalid("the competition needs a name")
  out.zone = zone
  checkOrder(out as Details)
  return out as Details
}

function checkOrder(e: Partial<Details>) {
  if (e.start && e.end && closes(e.end, e.zone ?? TIME_ZONE) < opens(e.start, e.zone ?? TIME_ZONE)) throw new Invalid("it cannot end before it starts")
}

const shown = (key: string, value: unknown, zone: string) => {
  if (value === undefined || value === "") return "—"
  if (typeof value === "string" && (MOMENTS as readonly string[]).includes(key) && !isDayOnly(value)) {
    const at = wallIn(Date.parse(value), zone)
    return `${at.day} ${at.time} (${zone})`
  }
  return key === "notes" ? `${String(value).slice(0, 80)}${String(value).length > 80 ? "…" : ""}` : String(value)
}
const differences = (before: Partial<Details>, after: Partial<Details>, zone: string) => Object.keys(LABELS).flatMap((key) => {
  const [was, now] = [before[key as keyof Details], after[key as keyof Details]]
  return was === now ? [] : [{ label: LABELS[key], before: shown(key, was, zone), after: shown(key, now, zone) }]
})

export type Line = { label: string; before: string; after: string }
export type Item = { key: string; name: string; kind: "new" | "changed" | "same"; lines: (Line & { field: string; yours: boolean; take: boolean })[]; take: boolean }
export type Preview = { lines: Line[]; items: Item[]; warnings: string[]; infos: string[] }

/** what google says is changed in google. anything else in the form is yours */
function keepGoogle(old: Saved, fields: Details, infos: string[]) {
  if (!old.google) return
  const owned = [...(old.google.event ? (["name", "start", "end", "zone", "location", "called"] as const) : []), ...(old.google.reg ? (["regDeadline"] as const) : []), ...(old.google.wu ? (["writeupDeadline"] as const) : [])]
  const next = fields as Record<string, unknown>
  let held = false
  for (const key of owned) {
    if (next[key] !== old[key] && key !== "zone") held = true
    if (old[key] === undefined) delete next[key]
    else next[key] = old[key]
  }
  if (held) infos.push("the name, times and place come from google calendar. change those there")
}

/** the incoming one that belongs to a saved one: the same calendar id, or the same ctftime event */
const match = (events: Saved[], incoming: Incoming) =>
  events.find((e) => e.uid === incoming.uid) ?? events.find((e) => incoming.fields.ctftimeId !== undefined && e.ctftimeId === incoming.fields.ctftimeId)

/** takes over chosen fields, and remembers what the source said either way */
function takeOver(saved: Saved, incoming: Partial<Details>, take: string[]): Saved {
  const next: Record<string, unknown> = { ...saved }
  const origin: Record<string, unknown> = { ...saved.origin }
  for (const field of SOURCED) {
    if (incoming[field] === undefined) continue
    origin[field] = incoming[field]
    if (take.includes(field)) next[field] = incoming[field]
  }
  checkOrder(next as Saved)
  return { ...(next as Saved), origin: origin as Partial<Details> }
}

const added = (incoming: Incoming, kind: "ctftime" | "ics", now: Date): Saved => ({
  ...(incoming.fields as Details), id: newId("u"), uid: incoming.uid, status: "watching", zone: TIME_ZONE,
  source: { kind, at: now.toISOString() }, origin: incoming.fields,
})

export function apply(root: string, data: File, op: Op, now: Date) {
  const preview: Preview = { lines: [], items: [], warnings: [], infos: [] }
  let events = [...data.events]
  let done = data.done
  const find = (id: unknown) => events.find((e) => e.id === id) ?? (() => { throw new Invalid("that competition is not saved any more") })()
  const put = (next: Saved) => (events = events.map((e) => (e.id === next.id ? next : e)))
  const twin = (e: Saved) => events.find((x) => x.id !== e.id && x.name.toLowerCase() === e.name.toLowerCase() && x.start?.slice(0, 10) === e.start?.slice(0, 10))

  switch (op?.type) {
    case "add": {
      const fields = cleanFields(op.fields ?? {}, preview.warnings)
      const next: Saved = { ...fields, id: newId("u"), uid: `${newId("rv")}@rinverse`, status: "watching", source: { kind: "manual", at: now.toISOString() } }
      if (twin(next)) preview.warnings.push("you already saved one with this name on this day")
      events.push(next)
      preview.lines = differences({}, fields, fields.zone!)
      break
    }
    case "edit": {
      const old = find(op.id)
      const fields = cleanFields(op.fields ?? {}, preview.warnings)
      keepGoogle(old, fields, preview.infos)
      // the form holds everything about the competition. what is yours alone stays
      const { id, uid, status, source, origin, reminders, competition, google, missing } = old
      const next: Saved = { ...fields, id, uid, status, source, ...(origin && { origin }), ...(reminders && { reminders }), ...(competition && { competition }), ...(google && { google }), ...(missing && { missing }) }
      put(next)
      preview.lines = differences(old, next, fields.zone!)
      break
    }
    case "delete": {
      const old = find(op.id)
      events = events.filter((e) => e !== old)
      done = Object.fromEntries(Object.entries(done).filter(([key]) => !key.startsWith(`${old.id}|`)))
      preview.lines = [{ label: "saved competition", before: old.name, after: "—" }]
      if (old.competition) preview.infos.push("the competition record it is linked to stays")
      if (old.google) preview.infos.push("it stays in google calendar. studio just stops showing it")
      break
    }
    case "discover": {
      const found = readCache(root).events.find((e) => e.fields.ctftimeId === op.ctftimeId)
      if (!found) throw new Invalid("that one is not in the list from ctftime any more")
      if (match(events, found)) throw new Invalid("you saved that one already")
      events.push(added(found, "ctftime", now))
      preview.lines = [{ label: "saved competition", before: "—", after: found.fields.name! }]
      break
    }
    case "status": {
      const old = find(op.id)
      if (!(STATUSES as readonly string[]).includes(op.status)) throw new Invalid("studio does not know that status")
      put({ ...old, status: op.status as Status })
      preview.lines = [{ label: "your status", before: old.status, after: op.status }]
      break
    }
    case "remind": {
      const old = find(op.id)
      const list = Array.isArray(op.reminders) ? op.reminders : []
      const clean = new Map(list.map((r) => {
        if (!REMINDED.includes(r?.what) || !Number.isInteger(r.before) || r.before < 1 || r.before > 525_600) throw new Invalid("a reminder is a number of minutes before something")
        return [`${r.what}|${r.before}`, { what: r.what, before: r.before }]
      }))
      if (clean.size > 24) throw new Invalid("that is a lot of reminders")
      const { reminders: _, ...rest } = old
      put({ ...rest, ...(clean.size > 0 && { reminders: [...clean.values()] }) })
      break
    }
    case "done": {
      if (typeof op.key !== "string" || op.key.length > 200) throw new Invalid("that is not a reminder")
      find(op.key.split("|")[0])
      if (op.until !== "dismissed" && !isMoment(op.until)) throw new Invalid("until when?")
      done = { ...done, [op.key]: op.until }
      break
    }
    case "link": {
      const old = find(op.id)
      if (op.competition && !ctfEvents(root).some((e) => eventId(e) === op.competition)) throw new Invalid("that competition record is not there")
      const { competition: _, ...rest } = old
      put({ ...rest, ...(op.competition && { competition: op.competition }) })
      preview.lines = [{ label: "competition record", before: old.competition ?? "—", after: op.competition || "—" }]
      break
    }
    case "source": {
      const old = find(op.id)
      const found = readCache(root).events.find((e) => match([old], e))
      if (!found) throw new Invalid("ctftime does not list it any more. what you saved stays")
      const next = takeOver(old, found.fields, Array.isArray(op.take) ? op.take : [])
      put(next)
      preview.lines = differences(old, next, old.zone ?? TIME_ZONE)
      break
    }
    case "ics": {
      if (typeof op.text !== "string" || op.text.length > 1_000_000) throw new Invalid("that calendar file is too large")
      const file = fromIcs(op.text, TIME_ZONE)
      preview.warnings.push(...file.warnings)
      for (const incoming of file.events) {
        const old = match(events, incoming)
        const chosen = op.take?.[incoming.uid]
        if (!old) {
          const take = chosen !== false
          preview.items.push({ key: incoming.uid, name: incoming.fields.name!, kind: "new", take, lines: [] })
          if (take) events.push(added(incoming, "ics", now))
          continue
        }
        const changes = changesOf(old, incoming.fields)
        if (!changes.length) {
          preview.items.push({ key: incoming.uid, name: old.name, kind: "same", take: false, lines: [] })
          continue
        }
        // what you typed yourself is only replaced when you say so
        const fields = Array.isArray(chosen) ? chosen : chosen === false ? [] : changes.filter((c) => !c.yours).map((c) => c.field)
        preview.items.push({
          key: incoming.uid, name: old.name, kind: "changed", take: fields.length > 0,
          lines: changes.map((c) => ({ field: c.field, label: LABELS[c.field], before: shown(c.field, c.before, old.zone ?? TIME_ZONE), after: shown(c.field, c.after, old.zone ?? TIME_ZONE), yours: c.yours, take: fields.includes(c.field) })),
        })
        put(takeOver(old, incoming.fields, fields))
      }
      break
    }
    default:
      throw new Invalid("studio does not know that change")
  }
  return { next: { ...data, events, done }, preview }
}

const same = (a: File, b: File) => JSON.stringify(a) === JSON.stringify(b)
const tokenOf = (base: string, op: Op) => sha256(JSON.stringify([base, op]))

function current(root: string, base: unknown) {
  const read = readUpcoming(root)
  if (read.problem) throw new Invalid(read.problem)
  if (read.hash !== base) throw new Conflict("your saved competitions changed in another tab or program. nothing was written")
  return read
}

export function write(root: string, hash: string, next: File, now: Date) {
  requireIgnored(root, [UPCOMING, ".studio/"])
  // the version before, so it can be taken back
  let undo = ""
  if (hash) {
    const store = createStore(root)
    store.snapshot(UPCOMING, now)
    undo = store.snapshots(UPCOMING).find((name) => name.split(".")[0].endsWith(`-${hash.slice(0, 12)}`))!
  }
  writeAtomic(join(root, UPCOMING), `${JSON.stringify(next, null, 2)}\n`)
  return { base: readUpcoming(root).hash, undo: { version: undo } }
}

export function planUpcoming(root: string, op: Op, base: unknown, now: Date) {
  const { data, hash } = current(root, base)
  const { next, preview } = apply(root, data, op, now)
  return { preview, token: tokenOf(hash, op), empty: same(data, next) }
}

/** `token` is given for changes you looked at. small ones, like a bookmark, go without */
export function saveUpcoming(root: string, op: Op, base: unknown, now: Date, token?: unknown) {
  const { data, hash } = current(root, base)
  if (token !== undefined && token !== tokenOf(hash, op)) throw new Conflict("something changed since you looked at this. look at it again")
  const { next } = apply(root, data, op, now)
  return same(data, next) ? { base: hash } : write(root, hash, next, now)
}

/** brings one of the earlier versions back. "" is the time before anything was saved */
export function undoUpcoming(root: string, version: unknown, base: unknown, now: Date) {
  const { hash } = current(root, base)
  if (typeof version !== "string") throw new Invalid("which version?")
  const next = version === "" ? { events: [], done: {} } : (JSON.parse(createStore(root).readSnapshot(UPCOMING, version).toString("utf8")) as File)
  return write(root, hash, next, now)
}

/**
 * What a saved competition says about publishing a write-up in `folder` now: the
 * record it is linked to, or else its name, ties the two together.
 */
export function publishingRules(root: string, folder: string, competition: string | undefined, now: Date) {
  const { data } = readUpcoming(root)
  const linked = competition ? data.events.filter((e) => e.competition === competition) : []
  const found = linked.length ? linked : data.events.filter((e) => !e.competition && eventSlug(e.name) === folder)
  const warnings: string[] = []
  /** an end to the minute says more than the day in the competition record */
  let endKnown = false
  const said = (moment: string) => {
    if (isDayOnly(moment)) return moment
    const at = wallIn(Date.parse(moment), TIME_ZONE)
    return `${at.day} ${at.time} (${TIME_ZONE})`
  }
  for (const e of found) {
    if (e.called === "cancelled") continue
    if (e.embargo && now.getTime() < opens(e.embargo, e.zone ?? TIME_ZONE)) warnings.push(`you noted: do not publish anything about “${e.name}” before ${said(e.embargo)}`)
    if (e.end && !isDayOnly(e.end)) {
      endKnown = true
      if (now.getTime() < Date.parse(e.end)) warnings.push(`“${e.name}” is not over: it ends ${said(e.end)}. write-ups are usually not allowed before that`)
    }
    if (e.publishNote) warnings.push(`your publishing note for “${e.name}”: ${e.publishNote}`)
  }
  return { warnings, endKnown }
}
