/*
  The competitions you played and what you solved there. The list itself is
  data/activity/private/ctfd.json, the same one the commands use; the public files
  are always made from it, never edited.

  Every change is one request. It is first worked out as file changes and numbers
  for you to look at (nothing is written), and saving works it out again: if any
  file moved in between, it stops. A backup and a journal come before the first write.
*/
import { dayIn, eventSlug, isDay, looksLikeFlag } from "../../../src/lib/activity"
import { type CtfEvent, type CtfSolve, eventId, folderFor, isTracked, linkWriteups, newEvent, newUid, withUids } from "../../../src/lib/ctfd"
import { createSafeFs, type SafeFs } from "../../server/safe-fs"
import { Conflict, createStore, sha256 } from "../../server/store"
import { createBackup, Invalid, pendingRecovery, requireIgnored, resolveBackupDir } from "../backup"
import type { Check } from "../checks"
import { statistics } from "../dashboard"
import { joinDocument, patchFrontmatter, readHead, splitDocument } from "../frontmatter"
import { type Changes, createJournal, requireQuiet } from "../journal"
import { type Measured, measure, unmeasured } from "../preview"
import { keepForUndo } from "../undo"
import { json, lostFrom, PRIVATE_LIST, publicLists } from "../publish"
import { ctfEvents, createWriteup, eventChoices, listWriteups, saveWriteup, solveList, writable } from "../writeups"
import { readAliases } from "../import/aliases"
import { oddDates } from "../import/metadata"
import { emptyRow, matchOf, type Problems, readRow, type Row, rowOf, type Solve } from "./rows"
import { OWN, readFile } from "../practice/files"
import type { Own } from "../practice/service"

export const DETAILS = ["name", "stage", "start", "end", "url", "format", "team", "rank", "teams", "score", "notes", "folder"] as const
type Fields = Partial<Record<(typeof DETAILS)[number], unknown>>
/** what to do with a row that is already there, or may be */
export type Decision = "" | "skip" | "add" | "fill"
export type AddRow = { row: Row; notes?: string; ref?: number; decision?: Decision; uid?: string }

export type Op =
  /** `link`: the write-up about the one solve being added, in the same save */
  | { type: "create"; fields: Fields; rows?: AddRow[]; from?: CtfSolve["from"]; link?: string }
  | { type: "details"; event: string; fields: Fields }
  | { type: "delete"; event: string }
  | { type: "names"; event: string; show: boolean }
  | { type: "add"; event: string; rows: AddRow[]; from?: CtfSolve["from"]; link?: string }
  /** what an import records along with its drafts: solves for competitions you have, or new ones */
  | { type: "import"; groups: { event?: string; fields?: Fields; rows: AddRow[] }[] }
  | { type: "edit"; uid: string; row: Row; notes?: string }
  | { type: "batch"; uids: string[]; category?: string; day?: string }
  | { type: "remove"; uids: string[] }
  | { type: "link"; uid: string; writeup: string }
  | { type: "unlink"; uid: string }
  | { type: "restore"; version: string }

const TEXT: Record<string, number> = { name: 120, stage: 80, url: 300, format: 80, team: 80, notes: 5000, folder: 100 }

function detail(key: (typeof DETAILS)[number], value: unknown): string | number | undefined {
  if (value === "" || value === null || value === undefined) return undefined
  if (key === "rank" || key === "teams" || key === "score") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (key !== "score" && !(Number.isInteger(value) && value > 0))) throw new Invalid(`${key} must be a number`)
    return value
  }
  if (typeof value !== "string" || value.length > (TEXT[key] ?? 20)) throw new Invalid(`${key} is too long`)
  const text = value.trim()
  if ((key === "start" || key === "end") && !isDay(text)) throw new Invalid(`the ${key} must be a real date`)
  if (key === "url" && !/^https?:\/\/[^\s]+$/i.test(text)) throw new Invalid("the website starts with https://")
  if (key === "folder" && !/^[a-z0-9][a-z0-9-]*$/.test(text)) throw new Invalid("that is not an event folder")
  return text || undefined
}

function withDetails(event: CtfEvent, fields: Fields, all: CtfEvent[]): CtfEvent {
  const next: Record<string, unknown> = { ...event }
  for (const [key, value] of Object.entries(fields)) {
    if (!(DETAILS as readonly string[]).includes(key)) throw new Invalid(`studio does not set "${key}"`)
    const clean = detail(key as (typeof DETAILS)[number], value)
    if (clean === undefined) delete next[key]
    else next[key] = clean
  }
  const made = next as CtfEvent
  if (!made.name || !eventSlug(made.name)) throw new Invalid("the competition needs a name")
  if (looksLikeFlag(made.name)) throw new Invalid("that name looks like a flag")
  if (all.some((e) => e !== event && eventSlug(e.name) === eventSlug(made.name))) throw new Invalid(`you already have a competition called “${made.name}”`)
  if (made.start && made.end && made.end < made.start) throw new Invalid("it cannot end before it starts")
  if (made.rank && made.teams && made.rank > made.teams) throw new Invalid("the rank is higher than the number of teams")
  // with another name, its address and its folder stay what they were
  if (made.name !== event.name && event.name && eventId(made) !== eventId(event)) made.id = eventId(event)
  if (made.folder === eventId(made)) delete made.folder
  if (made.folder && all.some((e) => e !== event && folderFor(e) === made.folder)) throw new Invalid("another competition already uses that folder")
  return made
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const says = (s: { name: string; category: string; day?: string }) => `${s.name} · ${s.category} · ${s.day ?? "no date"}`
const hashOf = (root: string) => createStore(root).hash(PRIVATE_LIST)

function eventOf(events: CtfEvent[], id: string) {
  const event = events.find((e) => eventId(e) === id)
  if (!event) throw new Invalid("that competition is not there any more")
  return event
}
function solveOf(events: CtfEvent[], uid: string) {
  for (const event of events) {
    const solve = event.solves.find((s) => s.uid === uid)
    if (solve) return { event, solve }
  }
  throw new Invalid("that solve is not there any more")
}

export type Preview = Measured & {
  /** the rows to decide about or correct, by their place in the request */
  rows: { index: number; state: "new" | "skip" | "fill" | "decide" | "wrong"; problems?: Problems; why?: string; recorded?: string }[]
  errors: string[]
  warnings: string[]
  infos: string[]
  added: string[]
  changed: { before: string; after: string }[]
  removed: string[]
  links: string[]
}

/** `also`: files that change in the same save, and solves that are only moving elsewhere */
export function planChange(root: string, op: Op, base: string | null, now: Date, also?: { changes?: Changes; moving?: string[] }) {
  if (hashOf(root) !== base) throw new Conflict("your competitions changed in another tab or program. nothing was written")
  const today = dayIn(now)
  const original = ctfEvents(root)
  const before = withUids(original)
  let events: CtfEvent[] = structuredClone(before)
  const changes: Changes = new Map(also?.changes)
  const out: Preview = { rows: [], errors: [], warnings: [], infos: [], added: [], changed: [], removed: [], links: [], ...unmeasured() }
  const writeups = listWriteups(root)
  const linked = new Map(solveList(root).flatMap((s) => (s.writeup ? [[s.uid, s.writeup] as const] : [])))
  let opened = ""
  const put = (old: CtfEvent, next: CtfEvent) => (events = events.map((e) => (e === old ? next : e)))

  const change = (event: CtfEvent, old: CtfSolve, next: CtfSolve) => {
    if (JSON.stringify(rowOf(old)) !== JSON.stringify(rowOf(next)) || old.notes !== next.notes) {
      const changed = Object.entries(rowOf(next)).filter(([key, v]) => rowOf(old)[key as keyof Row] !== v && !["name", "category", "day"].includes(key)).map(([key]) => key)
      if (old.notes !== next.notes) changed.push("notes")
      out.changed.push({ before: says(old), after: `${says(next)}${changed.length ? ` (${changed.join(", ")})` : ""}` })
    }
    event.solves = event.solves.map((s) => (s === old ? next : s))
  }
  const written = (row: Row, index: number) => {
    const read = readRow({ ...emptyRow(), ...Object.fromEntries(Object.entries(row ?? {}).map(([k, v]) => [k, String(v ?? "")])) } as Row, today)
    if (Object.keys(read.problems).length) out.rows.push({ index, state: "wrong", problems: read.problems })
    return read
  }

  /** rows of earlier groups in the same request */
  let seen = 0
  const add = (event: CtfEvent, rows: AddRow[], from: CtfSolve["from"]) => {
    if (!Array.isArray(rows) || rows.length > 500) throw new Invalid("up to 500 solves at once")
    const earlier = [...event.solves]
    const first = seen
    seen += rows.length
    rows.forEach((input, at) => {
      const index = first + at
      const { solve: read, problems } = written(input.row, index)
      if (Object.keys(problems).length) return
      const solve: Solve = { ...read, ...(typeof input.ref === "number" && { ref: input.ref }), ...(input.notes?.trim() && { notes: input.notes.trim().slice(0, 5000) }) }
      const match = matchOf(solve, event.solves)
      if (match) {
        const decision = input.decision || (match.kind === "same" ? "skip" : "")
        const recorded = `${says(match.with)}${earlier.includes(match.with) ? "" : " (a row above)"}`
        if (!decision) return void out.rows.push({ index, state: "decide", why: match.why, recorded })
        if (decision === "skip") return void out.rows.push({ index, state: "skip", why: match.why, recorded })
        if (decision === "fill") {
          // only what is still empty: a recorded value is never replaced this way
          const { ref, ...rest } = solve
          const next = { ...rest, ...(ref !== undefined && { ref }), ...match.with } as CtfSolve
          // a time belongs to the day it was written with
          if (next.time && !match.with.time && match.with.day && match.with.day !== solve.day) delete next.time
          change(event, match.with, next)
          return void out.rows.push({ index, state: "fill", why: match.why, recorded })
        }
      }
      const own = op.type === "import" ? input.uid : undefined
      const made: CtfSolve = { uid: own ?? newUid(), ...solve, from: from ?? "hand" }
      event.solves.push(made)
      out.added.push(says(made))
      out.rows.push({ index, state: "new" })
    })
  }
  const settleRows = () => {
    const wrong = out.rows.filter((r) => r.state === "wrong").length
    const open = out.rows.filter((r) => r.state === "decide").length
    if (wrong) out.errors.push(`${count(wrong, "row")} ${wrong === 1 ? "needs" : "need"} a correction`)
    if (open) out.errors.push(`${count(open, "row")} may be recorded already. say what ${open === 1 ? "it is" : "they are"}`)
  }

  const editLink = (uid: string, id: string) => {
    const doc = writeups.find((w) => w.id === id)
    if (!doc) throw new Invalid("that write-up is not there any more")
    const { solve } = solveOf(events, uid)
    if (linked.has(uid) && linked.get(uid) !== id && writeups.some((w) => w.id === linked.get(uid))) throw new Invalid(`this solve already has a write-up, ${linked.get(uid)}. unlink that one first`)
    const other = [...linked].find(([u, w]) => w === id && u !== uid)
    if (other) throw new Invalid(`that write-up is already linked to “${solveOf(events, other[0]).solve.name}”. unlink it there first`)
    if (doc.uid && doc.uid !== `solve:${uid}`) throw new Invalid(doc.uid.startsWith("solve:") ? "that write-up names a solve that is not in your list any more. choose another one in its editor first" : `that write-up has its own id (${doc.uid}), which studio does not replace`)
    if (doc.status === "draft") {
      // the link travels inside the draft
      setUid(doc.path, `solve:${uid}`)
      delete solve.writeup
    } else if (!doc.uid) solve.writeup = id
    out.links.push(`${solve.name} ↔ ${id}${doc.status === "draft" ? " (draft)" : ""}`)
    if (doc.category !== solve.category) out.warnings.push(`the write-up says ${doc.category}, the solve says ${solve.category}`)
  }
  const setUid = (path: string, uid: string | undefined) => {
    const parts = splitDocument(createStore(root).read(writable(root, path)).toString("utf8"))
    changes.set(path, Buffer.from(joinDocument({ ...parts, head: patchFrontmatter(parts.head, { uid }) })))
  }

  const create = (fields: Fields) => {
    const event = withDetails(newEvent(events, String(fields.name ?? "").trim()), fields, events)
    events.push(event)
    return event
  }

  const linkAdded = (id: string) => {
    if (out.errors.length) return
    const had = new Set(before.flatMap((e) => e.solves.map((s) => s.uid)))
    const added = events.flatMap((e) => e.solves).filter((s) => !had.has(s.uid!))
    if (added.length !== 1) throw new Invalid("a write-up can be linked while adding one new solve")
    editLink(added[0].uid!, id)
  }

  /** the same challenge in the ctf archive would count twice: say so, and leave both alone */
  const archived = Object.values(readFile<Partial<Own>>(root, OWN, {}).platforms ?? {}).filter((p) => p.archive)
  const alsoArchived = () => {
    const known = new Set(before.flatMap((e) => e.solves.map((s) => s.uid)))
    for (const event of events) {
      for (const solve of event.solves.filter((s) => !known.has(s.uid!))) {
        const match = archived.find((p) => eventSlug(event.name).startsWith(eventSlug(p.archive!.event)) && (p.items ?? []).some((i) => eventSlug(i.name) === eventSlug(solve.name ?? "")))
        if (match) out.warnings.push(`“${solve.name}” is in your ctf archive under ${match.name} too. recording both counts it twice`)
      }
    }
  }

  switch (op.type) {
    case "import":
      for (const { event, fields = {}, rows } of op.groups) {
        const target = event ? eventOf(events, event) : create(fields)
        if (!event) out.infos.push(`“${target.name}” becomes a competition in your list`)
        add(target, rows, "import")
        opened ||= eventId(target)
      }
      settleRows()
      break
    case "create": {
      const event = create(op.fields)
      opened = eventId(event)
      if (op.rows?.length) add(event, op.rows, op.from)
      settleRows()
      if (op.link) linkAdded(op.link)
      // with nothing but a name it would be gone after the next edit
      if (!isTracked(event)) event.id = eventId(event)
      out.infos.push(event.solves.length ? `“${event.name}” is new` : `“${event.name}” is new, and has no solves yet. it stays off the site until it has one`)
      break
    }
    case "details": {
      const event = eventOf(events, op.event)
      const next = withDetails(event, op.fields, events)
      put(event, next)
      opened = eventId(next)
      const changed = DETAILS.filter((k) => event[k] !== next[k])
      if (next.name !== event.name) {
        out.changed.push({ before: event.name, after: next.name })
        out.infos.push("its solves and write-ups stay linked, and its folder keeps its address")
      }
      const other = changed.filter((k) => k !== "name")
      if (other.length) out.infos.push(`changes: ${other.join(", ")}. these are private`)
      break
    }
    case "delete": {
      const event = eventOf(events, op.event)
      events = events.filter((e) => e !== event)
      out.removed.push(...event.solves.map(says))
      out.infos.push(`“${event.name}” and its private details are removed`)
      break
    }
    case "names": {
      const event = eventOf(events, op.event)
      opened = op.event
      if (Boolean(event.showNames) === op.show) break
      event.showNames = op.show === true
      out.changed.push({ before: `challenge names of “${event.name}”: ${op.show ? "private" : "public"}`, after: op.show ? "public" : "private" })
      const names = event.solves.map((s) => s.name)
      if (op.show) {
        out.links.push(...names.map((n) => `becomes public: ${n}`))
        out.warnings.push("check that the rules of the event allow this. drafts are included: every recorded name is listed below", "once pushed, git history keeps the names, also if you hide them later")
      } else out.infos.push(`${count(names.length, "name")} ${names.length === 1 ? "leaves" : "leave"} the website with your next push. git history still has what was online`)
      break
    }
    case "add":
      opened = op.event
      add(eventOf(events, op.event), op.rows, op.from)
      settleRows()
      if (op.link) linkAdded(op.link)
      break
    case "edit": {
      const { event, solve } = solveOf(events, op.uid)
      opened = eventId(event)
      const { solve: read, problems } = written(op.row, 0)
      const bad = Object.entries(problems)
      // an older category that is not one of the site's may stay
      if (problems.category && op.row.category === solve.category) {
        delete problems.category
        out.rows = Object.keys(problems).length ? out.rows : []
        read.category = solve.category
      }
      if (Object.keys(problems).length) out.errors.push(...bad.filter(([k]) => k in problems).map(([k, why]) => `${k}: ${why}`))
      else {
        const { uid, ref, writeup, from, notes } = solve
        const kept = op.notes === undefined ? notes : op.notes.trim().slice(0, 5000)
        change(event, solve, { uid, ...(ref !== undefined && { ref }), ...read, ...(writeup && { writeup }), ...(from && { from }), ...(kept && { notes: kept }) })
      }
      break
    }
    case "batch": {
      for (const uid of op.uids) {
        const { event, solve } = solveOf(events, uid)
        opened = eventId(event)
        const row = { ...rowOf(solve), ...(op.category && { category: op.category }), ...(op.day && { day: op.day }) }
        const { solve: read, problems } = readRow(row, today)
        const wrong = (op.category && problems.category) || (op.day && problems.day)
        if (wrong) throw new Invalid(wrong)
        const next = { ...solve, ...(op.category && { category: read.category }), ...(op.day && { day: read.day }) }
        // the time belonged to the old day
        if (next.day !== solve.day) delete next.time
        change(event, solve, next)
      }
      break
    }
    case "remove": {
      for (const uid of new Set(op.uids)) {
        const { event, solve } = solveOf(events, uid)
        opened = eventId(event)
        event.solves = event.solves.filter((s) => s !== solve)
        out.removed.push(says(solve))
        // the competition itself stays, also when this was its last solve
        if (!isTracked(event)) event.id = eventId(event)
      }
      break
    }
    case "link":
      opened = eventId(solveOf(events, op.uid).event)
      editLink(op.uid, op.writeup)
      break
    case "unlink": {
      const { event, solve } = solveOf(events, op.uid)
      opened = eventId(event)
      const doc = writeups.find((w) => w.id === linked.get(op.uid))
      if (doc?.uid === `solve:${op.uid}`) {
        if (doc.status === "published") throw new Invalid("the published article names this solve itself. choose another solve in its editor, or unpublish it first")
        setUid(doc.path, undefined)
      }
      delete solve.writeup
      out.links.push(`${solve.name} ↮ ${doc?.id ?? "a write-up that is gone"}`)
      out.infos.push("the solve and the write-up both stay, only the link goes")
      break
    }
    case "restore": {
      const store = createStore(root)
      if (!store.snapshots(PRIVATE_LIST).includes(op.version)) throw new Invalid("that version is not there any more")
      events = withUids(JSON.parse(store.readSnapshot(PRIVATE_LIST, op.version).toString("utf8")) as CtfEvent[])
      const flat = (list: CtfEvent[]) => new Map(list.flatMap((e) => e.solves.map((s) => [s.uid!, s] as const)))
      const [old, next] = [flat(before), flat(events)]
      for (const [uid, s] of next) {
        const was = old.get(uid)
        if (!was) out.added.push(says(s))
        else if (JSON.stringify(rowOf(was)) !== JSON.stringify(rowOf(s))) out.changed.push({ before: says(was), after: says(s) })
      }
      for (const [uid, s] of old) if (!next.has(uid)) out.removed.push(says(s))
      out.infos.push("details of competitions also go back to that version. the list as it is now stays in the earlier versions")
      break
    }
    default:
      throw new Invalid("unknown change")
  }

  /* dates that do not fit, only where this change made them so */
  const odd = (list: CtfEvent[]) => list.flatMap((e) => [...oddDates(e), ...e.solves.flatMap((s) => oddDates(e, s.day).slice(oddDates(e).length).map((why) => `${s.name}: ${why}`))])
  const oddBefore = new Set(odd(before))
  const fresh = op.type === "restore" ? [] : odd(events).filter((why) => !oddBefore.has(why))
  out.warnings.push(...fresh.slice(0, 5), ...(fresh.length > 5 ? [`${count(fresh.length - 5, "more date")} like this`] : []))

  /* write-ups that lose their solve */
  const left = new Set(events.flatMap((e) => e.solves.map((s) => s.uid)))
  for (const [uid, id] of linked) {
    const doc = writeups.find((w) => w.id === id)
    if (left.has(uid) || !doc || also?.moving?.includes(uid)) continue
    if (doc.status === "published" && doc.uid === `solve:${uid}`) out.errors.push(`“${doc.title}” is published and is about one of these solves. unpublish it, or choose another solve in its editor, before you remove the record`)
    else if (doc.status === "published") out.warnings.push(`“${doc.title}” is published and stays. without its solve it counts on its own`)
    else out.infos.push(`the draft “${doc.title}” stays as it is. it remembers this solve, so bringing the solve back links them again`)
  }

  const publicNames = events.filter((e) => e.showNames && JSON.stringify(e.solves) !== JSON.stringify(before.find((b) => eventId(b) === eventId(e))?.solves))
  for (const e of publicNames) out.warnings.push(`challenge names are public for “${e.name}”, so these names will be on the site. settings, privacy changes that`)
  const notes = JSON.stringify(events.flatMap((e) => [e.notes, ...e.solves.map((s) => s.notes)]))
  if (looksLikeFlag(notes) && notes !== JSON.stringify(before.flatMap((e) => [e.notes, ...e.solves.map((s) => s.notes)]))) out.warnings.push("something in your notes looks like a flag. they are private, but do you need it there?")

  /* files, and what the site makes of them */
  const same = JSON.stringify(events) === JSON.stringify(original) || (op.type === "import" && !op.groups.length)
  if (!same) {
    changes.set(PRIVATE_LIST, json(events))
    const checks: Check[] = []
    publicLists(root, changes, events, checks, before)
    out.errors.push(...checks.filter((c) => c.level === "error").map((c) => c.message))
    out.warnings.push(...checks.filter((c) => c.level === "warning").map((c) => c.message))
  }
  alsoArchived()
  const files = measure(root, changes, now, out)
  if (!files.length && !out.errors.length && op.type !== "import") out.infos.push("nothing changes")
  // new solves get a fresh id each time this is worked out, so the files' new contents are not part of it
  const token = sha256(JSON.stringify([op, base, files.map((f) => [f.path, f.before]), out]))
  return { preview: out, token, files, changes, opened, empty: !files.length }
}

const journalOf = (root: string) => createJournal<{ what: string }>(root, "competitions")
export const pendingSave = (root: string) => journalOf(root).pending()

type Save = { root: string; backupDir: string; op: Op; base: string | null; token: string; now: Date; onWrite?: () => void }

export function saveChange({ root, backupDir, op, base, token, now, onWrite }: Save) {
  const journals = journalOf(root)
  if (journals.pending()) throw new Conflict("an earlier save was interrupted. finish it or undo it first")
  requireQuiet(root, "competitions")
  if (pendingRecovery(root)) throw new Conflict("something else was interrupted. finish or undo that first, on the dashboard")
  const work = planChange(root, op, base, now)
  if (work.token !== token) throw new Conflict("something changed since you looked at this. look at it again")
  if (work.preview.errors.length) throw new Invalid(work.preview.errors.join("; "))
  if (work.empty) return { base, opened: work.opened } as { base: string | null; opened: string; undo?: string; change?: string }
  requireIgnored(root, [".studio/", ...work.files.map((f) => f.path)])

  createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-competitions", now })
  const store = createStore(root)
  let undo: string | undefined
  if (base !== null) {
    store.snapshot(PRIVATE_LIST, now)
    const short = base.slice(0, 12)
    undo = store.snapshots(PRIVATE_LIST).find((name) => name.split(".")[0].endsWith(`-${short}`))
  }
  for (const { path } of work.files) if (path.startsWith("drafts/")) store.snapshot(path, now)

  // drafts and the list go back together, or not at all
  const receipt = work.files.some((f) => f.path.startsWith("drafts/")) ? keepForUndo(root, "competitions", op.type, work.files, now) : undefined
  const journal = journals.start(work.files, work.changes, { what: op.type }, now)
  try {
    journals.apply(journal, "after")
    onWrite?.()
  } catch (error) {
    journals.apply(journal, "before")
    journals.clear()
    receipt?.drop()
    throw error
  }
  journals.clear()
  const result: { base: string | null; opened: string; undo?: string; change?: string } = { base: hashOf(root), opened: work.opened }
  if (receipt) result.change = receipt.id
  else if (work.files.some((f) => f.path === PRIVATE_LIST)) result.undo = undo
  return result
}

export function recoverSave(root: string, direction: "finish" | "undo") {
  const journals = journalOf(root)
  const journal = journals.pending()
  if (!journal) throw new Invalid("there is nothing to recover")
  const skipped = journals.apply(journal, direction === "finish" ? "after" : "before")
  const undone = direction === "undo" || skipped.length > 0
  // half of the files with someone else's version in between is worse than none
  if (direction === "finish" && skipped.length) journals.apply(journal, "before")
  journals.clear()
  return { undone, skipped }
}

/** everything the screens show. private: it never leaves this computer */
export function competitionsOf(root: string, now: Date) {
  const events = ctfEvents(root)
  const writeups = listWriteups(root)
  const recorded = solveList(root)
  const today = dayIn(now)
  const status = (e: CtfEvent) => (e.start && e.start > today ? "coming up" : e.end && e.end < today ? "over" : e.start && e.end ? "running" : undefined)
  const lost = lostFrom(root, withUids(events))
  const linkedIds = new Set(recorded.map((s) => s.writeup).filter(Boolean))
  const choices = eventChoices(root)
  const store = createStore(root)

  return {
    base: hashOf(root),
    today,
    pending: pendingSave(root),
    /** your own names, to point at yourself in a team's file */
    aliases: readAliases(root),
    lost: lost?.name,
    events: events.map((e) => {
      const { solves, id: _, ...details } = e
      const folder = folderFor(e)
      const { suggestions } = linkWriteups(e, writeups.filter((w) => !w.archive))
      const list = solves.map((s) => {
        const doc = writeups.find((w) => w.id === recorded.find((r) => r.uid === s.uid)?.writeup)
        const idea = !doc && suggestions.find((x) => x.solve === s && !linkedIds.has(x.writeup.id))
        return { ...s, writeup: doc && { id: doc.id, title: doc.title, status: doc.status }, ...(idea && { suggestion: { id: idea.writeup.id, title: idea.writeup.title } }) }
      })
      return {
        ...details,
        id: eventId(e),
        folder,
        status: status(e),
        year: (e.start ?? solves.map((s) => s.day).filter(Boolean).sort()[0])?.slice(0, 4),
        solves: list,
        /** in its folder, and about no solve you recorded */
        others: writeups.filter((w) => w.group.slug === folder && !w.archive && !linkedIds.has(w.id)).map((w) => ({ id: w.id, title: w.title, status: w.status })),
      }
    }),
    /** event folders with write-ups, and no competition that goes with them */
    unrecorded: choices.filter((c) => c.kind === "competition" && !c.competition && writeups.some((w) => w.group.slug === c.slug && !w.archive)).map((c) => ({ slug: c.slug, name: c.name, writeups: writeups.filter((w) => w.group.slug === c.slug).length })),
    folders: choices.filter((c) => c.hasFolder).map(({ slug, name }) => ({ slug, name })),
    writeups: writeups.map((w) => ({ id: w.id, title: w.title, status: w.status, event: w.group.name, category: w.category, linked: linkedIds.has(w.id), uid: w.uid !== undefined })),
    versions: store.snapshots(PRIVATE_LIST).slice(0, 20).flatMap((name) => {
      try {
        const list = JSON.parse(store.readSnapshot(PRIVATE_LIST, name).toString("utf8")) as CtfEvent[]
        const at = name.match(/^(\d{4}-\d\d-\d\dT\d\d)(\d\d)(\d\d)(\d{3})Z/)!
        return [{ version: name, at: `${at[1]}:${at[2]}:${at[3]}.${at[4]}Z`, events: list.length, solves: list.reduce((n, e) => n + e.solves.length, 0) }]
      } catch {
        return []
      }
    }),
  }
}

/** a private draft with what is known about a solve, and nothing else */
export function draftFromSolve(root: string, uid: string, now: Date) {
  if (pendingSave(root)) throw new Conflict("an earlier save was interrupted. finish it or undo it first")
  const { event, solve } = solveOf(ctfEvents(root), uid)
  const writeups = listWriteups(root)
  const existing = writeups.find((w) => w.id === solveList(root).find((s) => s.uid === uid)?.writeup)
  if (existing) throw new Invalid(`this solve already has a write-up: ${existing.id}`)
  const folder = folderFor(event)
  const twin = writeups.find((w) => w.group.slug === folder && eventSlug(w.title) === eventSlug(solve.name))
  if (twin) throw new Invalid(`there is already a write-up called “${twin.title}” in this event. link that one instead`)
  const id = createWriteup(root, { title: solve.name, category: solve.category, event: folder, eventName: event.name, start: event.start })
  const hash = createStore(root).hash(`drafts/${id}/index.md`)!
  const meta = { solved: solve.day, solvedTime: solve.time, points: solve.points, difficulty: solve.difficulty, challengeAuthor: solve.author, tags: solve.tags }
  saveWriteup(root, id, { hash, solve: uid, meta: Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)) }, now)
  return id
}
