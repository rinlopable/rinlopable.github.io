/*
  Settings that touch your records or the website: which account a platform belongs
  to, the time zone solves are counted in, and picoCTF's daily numbers. They are saved
  like every practice change: looked at first, backup, journal, undo.

  data/activity/private/accounts.json is the same file `bun run activity:setup` uses.
  Usernames only, never a way to sign in. When saved solves belong to another account
  than the one you enter, that account is remembered as a hash, and nothing is synced
  into those solves.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { dayIn, type Entry, isDay, parseEntries } from "../../../src/lib/activity"
import { parseDailyCounts } from "../../../src/lib/picoctf"
import { dojoId, type Ledger } from "../../../src/lib/pwncollege"
import { datesToCheck } from "../../../src/lib/solved"
import { accountMark, isMixed, askedAs } from "../../../src/lib/sync"
import { readSync } from "../sync/history"
import { DEFAULT_ZONE, isTimeZone, useTimeZone, zoneLabel } from "../../../src/lib/time"
import { Conflict, createStore, sha256 } from "../../server/store"
import { Invalid } from "../backup"
import type { Changes } from "../journal"
import { json, listPath, MANUAL, PRIVATE, readFile, same, SYNCED, type Synced } from "../practice/files"
import { distinct, type Preview, readState, readSynced, write } from "../practice/service"
import { measure, unmeasured } from "../preview"
import { ctfEvents } from "../writeups"
import { nameOf } from "../sync/platforms"

export const ACCOUNTS = `${PRIVATE}/accounts.json`
export const SITE = "data/site.json"
export const PICO = "data/activity/picoctf.json"
const PICO_EXPORT = `${PRIVATE}/exports/picoctf.json`
const KEPT = [ACCOUNTS, SITE, PICO, PICO_EXPORT]

export type Account = { username?: string; enabled?: boolean; showNames?: boolean; dojos?: string[]; recordsOf?: string }
type Accounts = Record<string, Account>
type Site = { timeZone?: string; earlier?: string[] }
export type Op =
  | { type: "account"; platform: Synced; username: string; enabled: boolean; showNames: boolean; dojos?: string[]; owner?: "" | "same" | "other" }
  | { type: "forget"; platform: Synced }
  | { type: "zone"; zone: string }
  | { type: "picoctf"; text: string; lower?: "keep" | "take" }
  | { type: "restore"; files: Record<string, string> }

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
export const accountsOf = (root: string) => readFile<Accounts>(root, ACCOUNTS, {})
export const baseOf = (root: string) => sha256(JSON.stringify(KEPT.map((path) => createStore(root).hash(path))))

/* the time zone */

export function siteZone(root: string): { zone: string; changed: boolean; problem?: string } {
  const file = join(root, SITE)
  if (!existsSync(file)) return { zone: DEFAULT_ZONE, changed: false }
  try {
    const { timeZone = DEFAULT_ZONE, earlier } = JSON.parse(readFileSync(file, "utf8")) as Site
    if (isTimeZone(timeZone)) return { zone: timeZone, changed: Array.isArray(earlier) && earlier.length > 0 }
  } catch {}
  return { zone: DEFAULT_ZONE, changed: false, problem: `${SITE} is damaged. studio counts in ${DEFAULT_ZONE} for now, and the website will not build until it is fixed. choose a time zone here, or bring the file back from a backup` }
}
/** studio counts like the project it has open */
export const applyZone = (root: string) => useTimeZone(siteZone(root).zone)

const clockAt = (date: Date, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)
/** when the next day starts there, in UTC */
export function midnight(zone: string, now: Date) {
  const today = dayIn(now, zone)
  let [low, high] = [now.getTime(), now.getTime() + 27 * 3_600_000]
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2)
    if (dayIn(new Date(middle), zone) === today) low = middle
    else high = middle
  }
  return clockAt(new Date(Math.round(high / 60_000) * 60_000), "UTC")
}

/* what is planned */

export function planConnection(root: string, op: Op, base: string, now: Date) {
  if (baseOf(root) !== base) throw new Conflict("these settings changed in another tab or program. nothing was written")
  const changes: Changes = new Map()
  const out: Preview = { rows: [], errors: [], warnings: [], infos: [], added: [], changed: [], removed: [], links: [], platforms: [], ...unmeasured() }
  const must = (platform: unknown) => {
    if (!SYNCED.includes(platform as Synced)) throw new Invalid("that platform has no connection")
    return platform as Synced
  }
  const line = (label: string, before: unknown, after: unknown) => {
    const say = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "yes" : "no") : (v as string)) || "none"
    if (say(before) !== say(after)) out.changed.push({ before: `${label}: ${say(before)}`, after: say(after) })
  }

  switch (op.type) {
    case "account": {
      const platform = must(op.platform)
      const all = accountsOf(root)
      const old = all[platform] ?? {}
      const { username, dojos } = accountInput(platform, op)
      const saved = distinct(readSynced(root)[platform]).length
      const next: Account = { ...old, username, enabled: op.enabled === true, showNames: op.showNames === true, ...(platform === "pwncollege" && { dojos }) }
      const owner = old.recordsOf ?? (old.username ? accountMark(old.username) : undefined)
      if (saved && owner && owner !== accountMark(username)) {
        if (op.owner === "same") {
          delete next.recordsOf
          out.warnings.push(`the ${count(saved, "saved solve")} will belong to ${username}. the next check compares them with that account, and still asks before it saves`)
        } else if (op.owner === "other") {
          next.recordsOf = owner
          next.enabled = false
          out.warnings.push(`the ${count(saved, "saved solve")} stay, and belong to the other account. studio and the terminal do not sync ${username} into them. enter the old username again to go on with it`)
        } else out.errors.push(`${count(saved, "saved solve")} came from another username. say first if it is the same account`)
      } else delete next.recordsOf
      if (next.enabled && platform === "pwncollege" && !dojos.length) out.errors.push("add at least one dojo, or leave syncing off")
      line("username", old.username, username)
      line("syncing", old.enabled === true, next.enabled)
      if (platform === "pwncollege") line("dojos", old.dojos ?? [], dojos)
      line("challenge names", old.showNames !== false ? "public" : "private", next.showNames ? "public" : "private")
      if ((old.showNames !== false) !== next.showNames && saved) out.warnings.push(`your ${count(saved, "saved solve")} stay as they are now. the next check shows them ${next.showNames ? "with" : "without"} names, and changes them only when you save that${next.showNames ? "" : ". names that are online already stay in git history"}`)
      const gone = (old.dojos ?? []).filter((d) => !dojos.includes(d))
      if (platform === "pwncollege" && gone.length && saved) out.infos.push(`solves from ${gone.join(", ")} stay in your list`)
      if (!same(old, next)) changes.set(ACCOUNTS, json({ ...all, [platform]: next }))
      break
    }
    case "forget": {
      const platform = must(op.platform)
      const all = accountsOf(root)
      const { username, enabled: _, showNames: __, dojos: ___, recordsOf, ...rest } = all[platform] ?? {}
      const saved = distinct(readSynced(root)[platform]).length
      const owner = recordsOf ?? (username ? accountMark(username) : undefined)
      out.removed.push(`the username, dojos and choices for ${nameOf(platform)}`)
      out.infos.push(saved ? `your ${count(saved, "saved solve")} and your notes stay, on the calendar too. studio remembers whose they are only as a fingerprint, so another account cannot get mixed in` : "there are no saved solves")
      if (username) changes.set(ACCOUNTS, json({ ...all, [platform]: { username: "", enabled: false, ...rest, ...(saved && owner && { recordsOf: owner }) } }))
      break
    }
    case "zone": {
      if (!isTimeZone(op.zone)) throw new Invalid("that is not a time zone")
      zoneImpact(root, op.zone, now, out, changes)
      break
    }
    case "picoctf":
      planPico(root, op, now, out, changes)
      break
    case "restore": {
      const store = createStore(root)
      if (typeof op.files !== "object" || op.files === null) throw new Invalid("nothing to go back to")
      for (const [path, name] of Object.entries(op.files)) {
        if (!KEPT.includes(path)) throw new Invalid(`${path} has no earlier versions here`)
        if (name !== "" && !store.snapshots(path).includes(name)) throw new Invalid("that version is not there any more")
        const data = name === "" ? null : store.readSnapshot(path, name)
        if (store.hash(path) !== (data && sha256(data))) changes.set(path, data)
      }
      out.infos.push("these files go back to how they were before. everything else stays")
      break
    }
    default:
      throw new Invalid("unknown change")
  }

  const files = measure(root, changes, now, out)
  if (!files.length && !out.errors.length) out.infos.push("nothing changes")
  const token = sha256(JSON.stringify([op, base, files.map((f) => [f.path, f.before, f.after]), out]))
  return { preview: out, token, files, changes, empty: !files.length }
}

/** a username and dojos as typed, checked. what it cannot be is a password: those have other signs */
export function accountInput(platform: Synced, input: { username?: unknown; dojos?: unknown }) {
  const username = typeof input.username === "string" ? input.username.trim() : ""
  if (!username) throw new Invalid("a username is needed")
  if (!/^[\p{L}\p{N}_. -]{1,64}$/u.test(username)) throw new Invalid("that does not look like a username. never enter a password or a token here")
  const words = platform === "pwncollege" && Array.isArray(input.dojos) ? input.dojos.filter((d): d is string => typeof d === "string" && d.trim() !== "") : []
  if (words.length > 40) throw new Invalid("40 dojos at most")
  const dojos = words.map((w) => dojoId(w.trim()))
  const bad = words.find((_, i) => dojos[i] === undefined)
  if (bad) throw new Invalid(`“${bad.slice(0, 60)}” is not a dojo. use the part after pwn.college/ in its address`)
  return { username, dojos: [...new Set(dojos as string[])] }
}

function zoneImpact(root: string, zone: string, now: Date, out: Preview, changes: Changes) {
  const was = siteZone(root)
  const [before, after] = [dayIn(now, was.zone), dayIn(now, zone)]
  if (zone === was.zone && !was.problem) return
  out.changed.push({ before: `solves are counted in ${was.zone} (${zoneLabel(was.zone)})`, after: `${zone} (${zoneLabel(zone)})` })
  out.changed.push({ before: `a new day starts at ${midnight(was.zone, now)} utc`, after: `${midnight(zone, now)} utc` })
  if (before !== after) out.warnings.push(`“today” is ${after} there, and ${before} now`)

  const store = createStore(root)
  const state = readState(root)
  const activity = ["cryptohack", "pwncollege", "picoctf"].flatMap((p) => parseEntries(readFile(root, `data/activity/${p}.json`, [])))
  const manual = parseEntries(readFile(root, MANUAL, []))
  const events = ctfEvents(root).flatMap((e) => e.solves)
  const items = [...Object.values(state.lists).flat(), ...Object.values(state.own.platforms).flatMap((p) => p.items ?? [])]
  const dated = [...activity, ...manual, ...events, ...items].filter((r) => r.day)
  out.infos.push(`${count(dated.length, "saved record")} with a day ${dated.length === 1 ? "keeps" : "keep"} that day. a saved day is text, so nothing moves on the calendar`)
  const timed = [...events, ...items].filter((s) => s.time).length
  if (timed) out.infos.push(`${count(timed, "saved clock time")} ${timed === 1 ? "stays" : "stay"} as written, in the zone of back then. studio stops putting a zone's name next to times, because they may differ now`)
  const later = dated.filter((r) => r.day! > after).length
  if (later) out.warnings.push(`${count(later, "record")} dated after ${after} will wait on the calendar until it is that day there`)

  // the only synced solves with a moment. they show what would land elsewhere, and stay where they are
  const days = new Map(activity.map((e) => [e.id, e.day]))
  const ledger = store.hash(`${PRIVATE}/pwncollege-ledger.json`) ? readFile<Ledger>(root, `${PRIVATE}/pwncollege-ledger.json`, {}) : {}
  const others = Object.entries(ledger).filter(([at, id]) => days.has(id) && !Number.isNaN(Date.parse(at)) && dayIn(new Date(at), zone) !== days.get(id)).length
  if (others) out.infos.push(`${count(others, "pwn.college solve")} would be on another day if solved from now on. the saved day wins, also in the next check`)
  out.infos.push("only new solves with a clock time are read in the new zone. the website uses it after you commit and push")

  const old = was.problem ? {} : readFile<Site & Record<string, unknown>>(root, SITE, {})
  changes.set(SITE, json({ ...old, timeZone: zone, earlier: [...new Set([...(old.earlier ?? []), was.zone])] }))
}

const BIG = 512 * 1024

function planPico(root: string, op: Extract<Op, { type: "picoctf" }>, now: Date, out: Preview, changes: Changes) {
  if (typeof op.text !== "string" || !op.text.trim()) throw new Invalid("the file is empty")
  if (op.text.length > BIG) throw new Invalid("that is far too large for daily numbers")
  let input: unknown
  try {
    input = JSON.parse(op.text.replace(/^\uFEFF/, ""))
  } catch {
    throw new Invalid("that is not json. choose the file with days and numbers, like {\"2026-02-01\": 3}")
  }
  let found: Entry[]
  try {
    // without what is saved, so a lower number can be seen
    found = parseDailyCounts(input, [])
  } catch (error) {
    throw new Invalid((error as Error).message)
  }
  if (!found.length) throw new Invalid("there is no day with a solve in it. nothing was changed")
  const today = dayIn(now)
  const early = found.filter((e) => e.day < "2010-01-01" || !isDay(e.day))
  if (early.length) throw new Invalid(`${early[0].day} is not a day picoctf had. is this the right file?`)
  const future = found.filter((e) => e.day > today)
  if (future.length) out.warnings.push(`${count(future.length, "day")} after today ${future.length === 1 ? "is" : "are"} left out`)
  const incoming = found.filter((e) => e.day <= today)

  const saved = parseEntries(readFile(root, PICO, []))
  const mine = new Map(saved.map((e) => [e.day, e]))
  const lower = incoming.filter((e) => mine.has(e.day) && mine.get(e.day)!.count > e.count)
  const next = new Map(saved.map((e) => [e.day, e]))
  let equal = 0
  for (const e of incoming) {
    const old = mine.get(e.day)
    if (!old) out.added.push(`${e.day}: ${count(e.count, "solve")}`)
    else if (old.count === e.count) equal++
    else if (old.count < e.count || op.lower === "take") out.changed.push({ before: `${e.day}: ${old.count}`, after: String(e.count) })
    else continue
    next.set(e.day, old ? { ...old, count: e.count } : e)
  }
  if (equal) out.infos.push(`${count(equal, "day")} you have already, with the same number`)
  if (lower.length) out.warnings.push(op.lower === "take"
    ? `${count(lower.length, "day")} ${lower.length === 1 ? "gets" : "get"} a lower number than you had`
    : `${count(lower.length, "day")} ${lower.length === 1 ? "has" : "have"} a lower number in this file. yours ${lower.length === 1 ? "stays" : "stay"}, because a file can be older or not complete`)
  const missing = saved.filter((e) => !incoming.some((i) => i.day === e.day)).length
  if (missing) out.infos.push(`${count(missing, "saved day")} not in this file ${missing === 1 ? "stays" : "stay"}`)
  const entries = [...next.values()].sort((a, b) => a.day.localeCompare(b.day))
  const dated = parseEntries(readFile(root, "data/activity/picoctf-solved.json", []))
  for (const { day, dated: n, shown } of datesToCheck(dated, entries).slice(0, 5)) out.warnings.push(`${day}: you dated ${count(n, "solve")}, picoctf shows ${shown}. have a look at those dates`)
  out.infos.push("a number says how many, never which challenge. nothing is linked to a name")
  if (same(entries, saved)) return
  changes.set(PICO, json(parseEntries(entries)))
  // the file the terminal reads says the same afterwards
  changes.set(PICO_EXPORT, json(Object.fromEntries(entries.map((e) => [e.day, e.count]))))
}

type Save = { root: string; backupDir: string; op: Op; base: string; token: string; now: Date }
export function saveConnection({ op, base, token, ...where }: Save) {
  const { undo } = write(where, `settings-${op.type}`, token, () => planConnection(where.root, op, base, where.now), KEPT)
  applyZone(where.root)
  return { base: baseOf(where.root), undo }
}

/** for the page. usernames are yours, and it never leaves this computer */
export function connectionsOf(root: string) {
  const accounts = accountsOf(root)
  const synced = readSynced(root)
  const pico = parseEntries(readFile(root, PICO, []))
  return {
    accounts: Object.fromEntries(SYNCED.map((p) => {
      const { username = "", enabled = false, showNames = true, dojos = [], recordsOf } = accounts[p] ?? {}
      const proof = username ? readSync(root).platforms[p]?.proofs?.[askedAs(username, p === "pwncollege" ? dojos : [])] : undefined
      return [p, { username, enabled, showNames, dojos, saved: distinct(synced[p]).length, mixed: isMixed(accounts[p] ?? {}), waiting: !username && Boolean(recordsOf), verified: proof?.ok, failed: proof?.failed }]
    })),
    picoctf: { days: pico.length, solves: pico.reduce((n, e) => n + e.count, 0), last: pico.map((e) => e.day).sort().at(-1), listed: readFile<unknown[]>(root, listPath("picoctf"), []).length },
  }
}

