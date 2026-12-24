/*
  Putting what google says next to what you have. Nothing here reads or writes a file.

  A competition from google lives in Upcoming like any other, so your status, notes,
  reminders and linked record work as usual. `google` on it holds the keys of up to
  three events: the competition itself, [REG] and [WU]. google owns the name, times
  and place; everything else stays yours. Practice and writing sessions are kept apart,
  in the cache. Running it twice on the same calendar changes nothing the second time.
*/
import type { Saved } from "../upcoming/model"
import type { Kind, Occurrence } from "./feed"

export type Role = "event" | "reg" | "wu"
export const ROLES: Role[] = ["event", "reg", "wu"]
export const FIELD = { event: "start", reg: "regDeadline", wu: "writeupDeadline" } as const

export type Session = { key: string; uid: string; name: string; title: string; kind: "practice" | "write"; start: string; end?: string; allDay: boolean; location: string; cancelled?: boolean; gone?: string; kept?: boolean }
export type Choice = { kind?: Kind | "hide"; with?: string; hidden?: boolean }
export type Ask = { key: string; name: string; kind: Kind; start: string; candidates: { id: string; name: string; start?: string }[] }

export type Window = { from: string; to: string }
export type MergeInput = Window & { events: Saved[]; occurrences: Occurrence[]; sessions: Session[]; choices: Record<string, Choice>; notes: Record<string, string>; now: string; zone: string; newId: (prefix: string) => string }

const DAY = 86_400_000
const at = (moment: string) => Date.parse(moment.length === 10 ? `${moment}T00:00:00Z` : moment)
const apart = (a: string, b: string) => Math.abs(at(a) - at(b)) / DAY
const plain = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim()
export const inWindow = (moment: string, { from, to }: Window) => moment.slice(0, 10) >= from.slice(0, 10) && moment.slice(0, 10) < to.slice(0, 10)

/** nothing of yours on it: it can go again without losing anything */
export const untouched = (e: Saved) => e.status === "watching" && !e.notes && !e.reminders && !e.competition && !e.publishNote && !e.embargo

/** an event studio exported into google comes back with its own uid */
function echo(uid: string) {
  const m = /^(.*)-(registration|writeup)$/.exec(uid)
  return m ? { uid: m[1], role: (m[2] === "registration" ? "reg" : "wu") as Role } : { uid }
}

export const kindOf = (o: Occurrence, choices: Record<string, Choice>): Kind | "hide" => choices[o.uid]?.kind ?? (echo(o.uid).role as Kind | undefined) ?? o.kind
const roleOf = (kind: Kind | "hide"): Role | undefined => (kind === "comp" ? "event" : kind === "reg" || kind === "wu" ? kind : undefined)

export function merge({ events: before, occurrences, sessions: known, choices, notes, now, from, to, zone, newId }: MergeInput) {
  let events = before.map((e) => ({ ...e, ...(e.google && { google: { ...e.google } }) }))
  const review: Ask[] = []
  const seen = new Set<string>()
  const roles = new Map(occurrences.map((o) => [o.key, roleOf(kindOf(o, choices))]))

  // an event that is something else now lets go of the place it had
  events = events.filter((e) => {
    let released = false
    for (const role of ROLES) {
      const key = e.google?.[role]
      if (!key || !roles.has(key) || roles.get(key) === role) continue
      delete e.google![role]
      released = true
    }
    if (!released || Object.keys(e.google!).length) return true
    delete e.google
    delete e.missing
    return !(e.source.kind === "google" && untouched(e))
  })

  const free = (e: Saved, role: Role) => !e.google?.[role] || Boolean(e.missing?.includes(role))

  const put = (target: Saved, role: Role, o: Occurrence, name: string) => {
    target.google = { ...target.google, [role]: o.key }
    if (target.missing) {
      target.missing = target.missing.filter((r) => r !== role)
      if (!target.missing.length) delete target.missing
    }
    if (role !== "event") {
      target[FIELD[role]] = o.start
      return
    }
    target.name = name
    target.start = o.start
    target.zone = zone
    if (o.end) target.end = o.end
    else delete target.end
    if (o.location) target.location = o.location
    else delete target.location
    if (o.status === "cancelled") target.called = "cancelled"
    else if (target.origin?.called === "cancelled") delete target.called
    target.origin = { name, start: o.start, ...(o.end && { end: o.end }), ...(o.location && { location: o.location }), ...(o.status === "cancelled" && { called: "cancelled" as const }) }
  }

  // competitions first, so that a deadline finds the one it belongs to
  const items = occurrences.flatMap((o) => {
    const role = roleOf(kindOf(o, choices))
    return role ? [{ o, role }] : []
  }).sort((a, b) => Number(a.role !== "event") - Number(b.role !== "event") || a.o.start.localeCompare(b.o.start))

  for (const { o, role } of items) {
    const exported = echo(o.uid)
    // the title studio gave its own deadline entries
    const name = exported.role ? o.name.replace(/^(registration closes|write-ups due): /, "") : o.name
    // a cancelled deadline is no deadline
    if (role !== "event" && o.status === "cancelled") continue
    seen.add(o.key)
    const holder = events.find((e) => e.google?.[role] === o.key)
    if (holder) {
      put(holder, role, o, name)
      continue
    }
    const choice = choices[o.key]
    if (choice?.hidden || o.status === "cancelled") continue

    const own = events.find((e) => e.uid === exported.uid)
    if (own) {
      if (free(own, role)) put(own, role, o, name)
      continue
    }
    let target = choice?.with && choice.with !== "new" ? events.find((e) => e.id === choice.with && free(e, role)) : undefined
    if (!target && choice?.with !== "new") {
      const same = events.filter((e) => free(e, role) && plain(e.name) === plain(name) && (!e.start || apart(e.start, o.start) <= 90))
      const exact = role === "event" ? same.filter((e) => !e.start || apart(e.start, o.start) <= 1) : same
      if (exact.length === 1) target = exact[0]
      // one time of a series is its own competition. anything else with a close date is asked about
      else if (exact.length > 1 || (same.length > 0 && !o.recurring)) {
        review.push({ key: o.key, name, kind: kindOf(o, choices) as Kind, start: o.start, candidates: same.map((e) => ({ id: e.id, name: e.name, ...(e.start && { start: e.start }) })) })
        continue
      }
    }
    if (!target) {
      target = { id: newId("u"), uid: `${newId("rv")}@rinverse`, name, status: "watching", zone, source: { kind: "google", at: now } }
      events.push(target)
    }
    put(target, role, o, name)
  }

  // gone from google: said, never removed
  for (const e of events) {
    const missing = ROLES.filter((role) => {
      const key = e.google?.[role]
      const when = e[FIELD[role]]
      return key && !seen.has(key) && (e.missing?.includes(role) || (when && inWindow(when, { from, to })))
    })
    if (missing.length) e.missing = missing
  }

  const found = new Map<string, Session>()
  for (const o of occurrences) {
    const kind = kindOf(o, choices)
    if ((kind !== "practice" && kind !== "write") || choices[o.key]?.hidden) continue
    if (o.status === "cancelled" && !known.some((s) => s.key === o.key)) continue
    found.set(o.key, { key: o.key, uid: o.uid, name: o.name, title: o.title, kind, start: o.start, ...(o.end && { end: o.end }), allDay: o.allDay, location: o.location, ...(o.status === "cancelled" && { cancelled: true }) })
  }
  for (const old of known) {
    if (found.has(old.key)) continue
    // turned into something else: it is not a session any more
    const kind = roles.has(old.key) ? undefined : (choices[old.uid]?.kind ?? old.kind)
    if (kind !== "practice" && kind !== "write") continue
    if (old.kept || notes[old.key] || inWindow(old.start, { from, to })) found.set(old.key, old.kept || !inWindow(old.start, { from, to }) ? old : { ...old, kind, gone: old.gone ?? now })
  }
  return { events, review, sessions: [...found.values()].sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key)) }
}
