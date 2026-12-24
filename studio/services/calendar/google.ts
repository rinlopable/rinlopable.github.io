/*
  One google calendar, read into studio. One way: studio only ever fetches the feed,
  so nothing in Google can be changed or deleted from here.

  The secret address lives in Windows Credential Manager and nowhere else. What was
  read is kept in data/activity/private/google-calendar.json (private, in your backups,
  without the address), so it is there when you are offline.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { TIME_ZONE } from "../../../src/lib/time"
import { sha256, writeAtomic } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"
import { isObject } from "../settings/store"
import { isMoment, PRESETS, type Saved } from "../upcoming/model"
import { readUpcoming, write } from "../upcoming/service"
import { calendarIdOf, checkAddress, download, linksOf, Told } from "./address"
import { readFeed, type Kind } from "./feed"
import { type Ask, type Choice, FIELD, merge, ROLES, type Session, untouched } from "./merge"
import { vault, type SecretStore } from "./vault"

export const GOOGLE = "data/activity/private/google-calendar.json"
const DAY = 86_400_000
/** opening studio, another tab and coming back online can ask at once */
const REST_MS = 60_000
const KINDS = ["comp", "reg", "wu", "practice", "write", "hide"]

type Seen = { uid: string; start: string; title: string; kind: Kind | "hide"; description: string; url: string; recurring: boolean }
type Cache = {
  synced?: string; tried?: string; error?: string; calendar?: string; problems: string[]
  seen: Record<string, Seen>; sessions: Session[]; choices: Record<string, Choice>; notes: Record<string, string>; review: Ask[]
  /** your reminders for practice and writing: minutes before, and what you answered to each */
  reminders: Record<string, number>; done: Record<string, string>
}
const empty = (): Cache => ({ problems: [], seen: {}, sessions: [], choices: {}, notes: {}, review: [], reminders: {}, done: {} })

export type Act =
  | { type: "choose"; key: string; with: string }
  | { type: "kind"; key: string; kind: string }
  | { type: "note"; key: string; text: string }
  | { type: "remind"; key: string; before: number | null }
  | { type: "done"; key: string; until: string }
  | { type: "keep" | "remove"; id?: string; key?: string }
  | { type: "clear" }

export function createGoogle(root: string, now: () => Date, { store, fetcher = fetch }: { store?: SecretStore; fetcher?: typeof fetch }) {
  const safe = store && vault(store)
  /** grows with every connect and disconnect, so an answer that is still on its way is dropped */
  let generation = 0
  let running: Promise<void> | undefined

  function read(): { cache: Cache; problem?: string } {
    const path = join(root, GOOGLE)
    if (!existsSync(path)) return { cache: empty() }
    try {
      const data: unknown = JSON.parse(readFileSync(path, "utf8"))
      if (isObject(data)) return { cache: { ...empty(), ...(data as Partial<Cache>) } }
    } catch {}
    return { cache: empty(), problem: `${GOOGLE} is damaged, so it is left alone. restore it from a backup, or delete it` }
  }
  const keep = (cache: Cache) => {
    requireIgnored(root, [GOOGLE])
    writeAtomic(join(root, GOOGLE), `${JSON.stringify(cache, null, 2)}\n`)
  }
  function usable() {
    const { cache, problem } = read()
    if (problem) throw new Invalid(problem)
    return cache
  }
  const address = async () => (safe ? safe.read().catch(() => null) : null)
  function needStore() {
    if (!safe) throw new Invalid("google calendar needs Windows Credential Manager, which this studio has not been given")
    return safe
  }

  function upcoming() {
    const found = readUpcoming(root)
    if (found.problem) throw new Told(found.problem)
    return found
  }
  function writeEvents(hash: string, data: ReturnType<typeof upcoming>["data"], events: Saved[]) {
    if (JSON.stringify(events) !== JSON.stringify(data.events)) write(root, hash, { ...data, events }, now())
  }

  /** a downloaded calendar, merged. no await in here: nothing changes in between */
  function take(text: string) {
    const cache = usable()
    const time = now()
    const span = { from: new Date(time.getTime() - 90 * DAY).toISOString(), to: new Date(time.getTime() + 365 * DAY).toISOString() }
    const feed = readFeed(text, { ...span, zone: TIME_ZONE })
    const { data, hash } = upcoming()
    const merged = merge({
      ...span, events: data.events, occurrences: feed.events, sessions: cache.sessions, choices: cache.choices, notes: cache.notes,
      now: time.toISOString(), zone: TIME_ZONE, newId: (prefix) => prefix + sha256(crypto.randomUUID()).slice(0, 10),
    })
    // what a gone item was stays known, so its links still work
    const seen: Cache["seen"] = {}
    for (const key of [...merged.sessions.map((s) => s.key), ...merged.events.flatMap((e) => Object.values(e.google ?? {}))]) if (cache.seen[key]) seen[key] = cache.seen[key]
    for (const o of feed.events) seen[o.key] = { uid: o.uid, start: o.start, title: o.title, kind: cache.choices[o.uid]?.kind ?? o.kind, description: o.description, url: o.url, recurring: o.recurring }
    // your list first: cut off after it, the next sync finds it there and doubles nothing
    writeEvents(hash, data, merged.events)
    const { error: _, ...rest } = cache
    keep({ ...rest, synced: time.toISOString(), tried: time.toISOString(), calendar: /^X-WR-CALNAME:(.*)$/m.exec(text)?.[1].trim().slice(0, 100) || "calendar", problems: feed.problems, seen, sessions: merged.sessions, review: merged.review })
  }

  /** only words of our own are kept: nothing else can carry the address */
  const saying = (error: unknown) => (error instanceof Told || error instanceof Invalid || /^(that |the calendar)/.test((error as Error).message) ? (error as Error).message : "something went wrong while reading the calendar")

  async function refresh(secret: string) {
    const mine = generation
    try {
      const { text } = await download(secret, fetcher)
      if (mine === generation) take(text)
    } catch (error) {
      const { cache, problem } = read()
      if (mine === generation && !problem) keep({ ...cache, tried: now().toISOString(), error: saying(error) })
    }
  }

  async function view() {
    const { cache, problem } = read()
    const secret = await address()
    const calendar = secret ? calendarIdOf(secret) : undefined
    const { synced, tried, error, problems, sessions, review, seen, notes, reminders, done } = cache
    return {
      available: Boolean(safe), connected: Boolean(secret), calendar: cache.calendar, synced, tried, error: problem ?? error, problems, review,
      sessions: sessions.map((s) => ({ ...s, ...(notes[s.key] && { note: notes[s.key] }), ...(reminders[s.key] && { reminder: reminders[s.key] }) })),
      done,
      events: Object.fromEntries(Object.entries(seen).map(([key, { uid: _, ...more }]) => [key, { ...more, ...(cache.choices[key]?.hidden && { hidden: true }) }])),
      links: Object.fromEntries(Object.entries(seen).map(([key, s]) => [key, linksOf({ key, uid: s.uid, start: s.start }, calendar)])),
    }
  }

  async function connect(text: unknown) {
    const safe = needStore()
    try {
      const secret = checkAddress(String(text ?? ""))
      usable()
      upcoming()
      // tried before it is kept, so a wrong one never gets saved
      const { text: feed } = await download(secret, fetcher)
      readFeed(feed, { from: now().toISOString(), to: now().toISOString(), zone: TIME_ZONE })
      await safe.save(secret)
      generation++
      take(feed)
    } catch (error) {
      throw error instanceof Invalid ? error : new Invalid(/^Windows Credential Manager/.test((error as Error).message) ? (error as Error).message : saying(error))
    }
    return view()
  }

  async function disconnect() {
    generation++
    await needStore().forget()
    return view()
  }

  /** `manual` asks now. otherwise it is left alone when google was asked a moment ago */
  async function sync(manual: boolean) {
    needStore()
    const secret = await address()
    if (!secret) throw new Invalid("google calendar is not connected")
    const { cache } = read()
    const recent = cache.tried && now().getTime() - Date.parse(cache.tried) < REST_MS
    if (manual || !recent) {
      running ??= refresh(secret).finally(() => (running = undefined))
      await running
    }
    return view()
  }

  /** removed in studio: not made again. taking the removal back brings it back */
  function hide(keys: string[]) {
    const { cache, problem } = read()
    if (problem || !keys.length) return
    for (const key of keys) cache.choices[key] = { ...cache.choices[key], hidden: true }
    keep(cache)
  }

  async function act(op: Act) {
    needStore()
    const cache = usable()
    const known = (key: unknown) => {
      if (typeof key !== "string" || !Object.hasOwn(cache.seen, key)) throw new Invalid("that event is not there any more")
      return key
    }
    switch (op?.type) {
      case "choose": {
        const key = known(op.key)
        if (typeof op.with !== "string" || op.with.length > 40) throw new Invalid("choose which one it is")
        cache.choices[key] = { ...cache.choices[key], with: op.with }
        cache.review = cache.review.filter((r) => r.key !== key)
        break
      }
      case "kind": {
        const key = known(op.key)
        if (!KINDS.includes(op.kind)) throw new Invalid("studio does not know that kind of event")
        const { uid } = cache.seen[key]
        cache.choices[uid] = { ...cache.choices[uid], kind: op.kind as Kind }
        delete cache.choices[key]?.hidden
        cache.seen[key].kind = op.kind as Kind
        break
      }
      case "note": {
        const key = known(op.key)
        if (typeof op.text !== "string" || op.text.length > 2000) throw new Invalid("that note is too long")
        if (op.text.trim()) cache.notes[key] = op.text.trim()
        else delete cache.notes[key]
        break
      }
      case "remind": {
        const key = known(op.key)
        if (!cache.sessions.some((s) => s.key === key)) throw new Invalid("reminders here are for practice and writing")
        if (op.before === null) delete cache.reminders[key]
        else if ((PRESETS as readonly number[]).includes(op.before)) cache.reminders[key] = op.before
        else throw new Invalid("studio does not remind that long before")
        break
      }
      case "done": {
        if (typeof op.key !== "string" || op.key.length > 400 || !cache.sessions.some((s) => op.key.startsWith(`google:${s.key}|start|`))) throw new Invalid("that is not a reminder")
        if (op.until !== "dismissed" && !isMoment(op.until)) throw new Invalid("until when?")
        cache.done[op.key] = op.until
        break
      }
      case "keep":
      case "remove": {
        if (op.id !== undefined) settle(op.type, op.id, cache)
        else {
          const key = known(op.key)
          if (op.type === "keep") cache.sessions = cache.sessions.map((s) => (s.key === key ? (({ gone: _, ...rest }) => ({ ...rest, kept: true }))(s) : s))
          else {
            cache.sessions = cache.sessions.filter((s) => s.key !== key)
            cache.choices[key] = { ...cache.choices[key], hidden: true }
          }
        }
        break
      }
      case "clear": {
        if (await address()) throw new Invalid("disconnect first: a connected calendar would bring them back")
        const { data, hash } = upcoming()
        writeEvents(hash, data, data.events.flatMap((e) => {
          if (!e.google) return [e]
          if (e.source.kind === "google" && untouched(e)) return []
          const { google: _, missing: __, ...rest } = e
          return [{ ...rest, source: { ...e.source, kind: "manual" as const } }]
        }))
        cache.sessions = []
        cache.review = []
        cache.seen = {}
        delete cache.synced
        delete cache.tried
        delete cache.error
        break
      }
      default:
        throw new Invalid("studio does not know that change")
    }
    keep(cache)
    return view()
  }

  /** a competition with something gone from google: keep it as yours, or remove what is gone */
  function settle(how: "keep" | "remove", id: string, cache: Cache) {
    const { data, hash } = upcoming()
    const old = data.events.find((e) => e.id === id)
    if (!old?.missing?.length || !old.google) throw new Invalid("nothing about that one is gone from google")
    const next: Saved = { ...old, google: { ...old.google } }
    const gone = ROLES.filter((r) => old.missing!.includes(r))
    for (const role of gone) delete next.google![role]
    delete next.missing
    const left = Object.keys(next.google!).length > 0
    if (!left) {
      delete next.google
      next.source = { ...next.source, kind: "manual" }
    }
    let drop = false
    if (how === "remove") {
      for (const role of gone) cache.choices[old.google[role]!] = { ...cache.choices[old.google[role]!], hidden: true }
      drop = !left
      if (left) for (const role of gone) if (role !== "event") delete next[FIELD[role]]
    }
    writeEvents(hash, data, data.events.flatMap((e) => (e.id !== id ? [e] : drop ? [] : [next])))
  }

  return { view, connect, disconnect, sync, act, hide }
}

export function googleRoutes(google: ReturnType<typeof createGoogle>, reply: (status: number, body: unknown) => Response) {
  return async (request: Request, { pathname }: URL) => {
    if (request.method === "GET") return pathname === "/api/google" ? reply(200, await google.view()) : reply(404, { error: "not found" })
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    switch (pathname) {
      case "/api/google/connect":
        return reply(200, await google.connect(input.address))
      case "/api/google/disconnect":
        return reply(200, await google.disconnect())
      case "/api/google/sync":
        return reply(200, await google.sync(input.manual === true))
      case "/api/google/act":
        return reply(200, await google.act(input as Parameters<typeof google.act>[0]))
      default:
        return reply(404, { error: "not found" })
    }
  }
}
