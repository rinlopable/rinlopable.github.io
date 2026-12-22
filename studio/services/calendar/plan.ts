/*
  The few things that are written from the calendar: what you log by hand, your
  answers about days that look double, and what you want to leave as it is.
  A solve from a list or a sync is never changed here.

  Same way as everywhere: worked out first, shown, then written whole or not at all.
*/
import { dayIn, type Entry, isDay, KINDS, parseEntries, problemWith, SOURCES } from "../../../src/lib/activity"
import { CATEGORY_KEYS } from "../../../src/lib/categories"
import { decide } from "../../../src/lib/sync"
import { Conflict, createStore, sha256 } from "../../server/store"
import { Invalid } from "../backup"
import type { Changes } from "../journal"
import { measure } from "../preview"
import { readFile, same } from "../practice/files"
import { type Preview, type Where, write } from "../practice/service"
import { unmeasured } from "../preview"
import { baseOf, calendarOf, FINE, json, MANUAL, readFine, RULED, type Row } from "./read"

export type Fields = { day?: string; source?: string; kind?: string; count?: number; names?: string; category?: string; event?: string; writeup?: string }
export type Op =
  | { type: "log-add"; fields: Fields; sure?: boolean }
  | { type: "log-edit"; id: string; fields: Fields; sure?: boolean }
  | { type: "log-day"; id: string; day: string }
  | { type: "log-remove"; ids: string[] }
  | { type: "rule"; path: string; ids: string[]; overlap: "included" | "additional" }
  | { type: "fine"; key: string }
  | { type: "ask-again"; key: string }
  | { type: "restore"; files: Record<string, string> }

/** what can be taken back from here */
const KEPT = [MANUAL, FINE, ...RULED]
/** platforms where your own list keeps a name private, and this file would not */
const LISTED: string[] = ["picoctf", "portswigger", "tryhackme", "htb"]
const MANY = { solve: ["solve", "solves"], room: ["room", "rooms"], event: ["competition", "competitions"], published: ["", ""] }

const line = (e: Entry) => [e.day, SOURCES[e.source], e.title ?? `${e.count} ${MANY[e.kind][e.count === 1 ? 0 : 1]}`, e.event, e.category].filter(Boolean).join(" · ")

const newId = (taken: Entry[]) => {
  for (;;) {
    // the same shape `activity:add` gives
    const id = `m${sha256(crypto.randomUUID()).slice(0, 5)}`
    if (!taken.some((e) => e.id === id)) return id
  }
}
const text = (value: unknown, what: string) => {
  if (value === undefined || value === null) return undefined
  if (typeof value !== "string" || value.length > 5000) throw new Invalid(`${what} must be text`)
  return value.trim() || undefined
}

export function planCalendar(root: string, op: Op, base: string, now: Date) {
  if (baseOf(root) !== base) throw new Conflict("your activity changed in another tab or program. nothing was written")
  const today = dayIn(now)
  const seen = calendarOf(root, now)
  const changes: Changes = new Map()
  const out: Preview = { rows: [], errors: [], warnings: [], infos: [], added: [], changed: [], removed: [], links: [], platforms: [], ...unmeasured() }
  const log = seen.manual
  const entry = (id: string) => log.find((e) => e.id === id) ?? (() => { throw new Invalid("that one is not in what you logged") })()
  const put = (entries: Entry[]) => changes.set(MANUAL, json(parseEntries([...entries].sort((a, b) => a.day.localeCompare(b.day)))))

  /** the fields of the form, as records. each name is one record, the rest stays a number */
  function records(f: Fields, old?: Entry): Entry[] {
    const day = text(f.day, "the day") ?? ""
    if (!isDay(day)) out.errors.push("choose the day first")
    else if (day > today) out.errors.push("that day has not come yet")
    const source = text(f.source, "the platform") ?? ""
    if (!Object.hasOwn(SOURCES, source) || source === "writeups") out.errors.push("choose a platform")
    const kind = text(f.kind, "the kind") ?? ""
    if (!(KINDS as readonly string[]).includes(kind)) out.errors.push("say if it was a solve, a room or a competition")
    const count = Number(f.count)
    if (!Number.isInteger(count) || count < 1 || count > 9999) out.errors.push("how many must be a whole number, 1 or more")
    const names = (text(f.names, "the names") ?? "").split(/\r?\n/).map((n) => n.trim()).filter(Boolean)
    if (names.length > count) out.errors.push(`${names.length} names, but you said ${count}`)
    if (old && names.length && count > 1) out.errors.push("one name goes with one activity. set the number to 1, or leave the name out")
    if (new Set(names.map((n) => n.toLowerCase())).size < names.length) out.errors.push("the same name is there twice")
    const category = text(f.category, "the category")
    if (category && !(CATEGORY_KEYS as string[]).includes(category)) out.errors.push("unknown category")
    const event = text(f.event, "the competition")
    const writeup = text(f.writeup, "the write-up")
    if (writeup && count > 1) out.errors.push("a write-up is about one activity. log that one apart")
    if (writeup && !seen.articles.some((a) => a.id === writeup)) out.errors.push("only a published write-up can be linked: its address goes into the public file")
    if (out.errors.length) return []

    const make = (title: string | undefined, n: number): Entry => ({
      id: old?.id ?? "", day, source: source as Entry["source"], kind: kind as Entry["kind"], count: n,
      ...(title && { title }), ...(category && { category }), ...(event && { event }),
      // set in the terminal, and it only fits one activity
      ...(old?.uid && n === 1 && { uid: old.uid }), ...(writeup && { writeup }),
    })
    const made = names.map((n) => make(n, 1))
    if (count > names.length) made.push(make(undefined, count - names.length))
    for (const e of made) {
      const problem = problemWith({ ...e, id: "new" })
      if (problem) out.errors.push(problem.replace(/^title/, "the name"))
    }
    return made
  }

  /** the same thing twice is asked about; two different ones on a day are fine */
  function compare(made: Entry[], sure: boolean | undefined, self?: string) {
    const others = seen.rows.filter((r) => r.id !== self && r.kind !== "published" && r.kind !== "draft")
    const where = (r: Pick<Row, "day" | "from">) => `${r.from}, ${r.day}`
    const alike: string[] = []
    for (const e of made) {
      const name = e.title?.toLowerCase()
      const twin = others.find((r) => r.platform === e.source && ((name && r.name?.toLowerCase() === name) || (e.writeup && r.writeup?.id === e.writeup && r.day !== e.day)))
      const undated = name && seen.undated.find((g) => (g.group === "competition" ? "ctf" : g.id) === e.source && g.items.some((i) => i.name.toLowerCase() === name))
      if (twin) alike.push(`“${e.title ?? twin.name}” is already there (${where(twin)})`)
      else if (undated) alike.push(`“${e.title}” is already in your ${undated.label} list, without a day. give it its day there instead`)
      else if (!name && others.some((r) => r.hand && !r.name && r.platform === e.source && r.kind === e.kind && r.day === e.day)) out.warnings.push(`you already logged ${SOURCES[e.source]} without a name on ${e.day}. both numbers count`)
      if (e.title) {
        const open = LISTED.includes(e.source) ? ". to keep it private, add it under practice instead" : ""
        out.warnings.push(`visitors will read the name “${e.title}”${open}`)
        if (e.source === "htb") out.warnings.push("only name retired hack the box machines")
      }
    }
    if (alike.length) (sure ? out.warnings : out.errors).push(...alike.map((a) => (sure ? `${a}. both count` : `${a}. if this is another one, tick “it is another one”`)))
  }

  switch (op.type) {
    case "log-add": {
      const made = records(op.fields)
      compare(made, op.sure)
      const all = [...log]
      for (const e of made) all.push({ ...e, id: newId(all) })
      out.added.push(...made.map(line))
      if (!out.errors.length) put(all)
      break
    }
    case "log-edit":
    case "log-day": {
      const old = entry(op.id)
      const fields = op.type === "log-day" ? { ...old, names: old.title, day: op.day } : op.fields
      const [next] = records(fields, old)
      if (!next) break
      // only what is new about it needs a second look
      if (op.type === "log-edit" && !same([old.title, old.day, old.source, old.writeup], [next.title, next.day, next.source, next.writeup])) compare([next], op.sure, old.id)
      if (!same(line(old), line(next)) || !same(old.writeup, next.writeup)) out.changed.push({ before: line(old), after: line(next) })
      if (!out.errors.length) put(log.map((e) => (e === old ? next : e)))
      break
    }
    case "log-remove": {
      if (!Array.isArray(op.ids) || !op.ids.length) throw new Invalid("choose what to remove")
      const gone = op.ids.map(entry)
      out.removed.push(...gone.map(line))
      put(log.filter((e) => !gone.includes(e)))
      break
    }
    case "rule": {
      if (!RULED.includes(op.path) || !Array.isArray(op.ids) || !["included", "additional"].includes(op.overlap)) throw new Invalid("that is not a question studio asked")
      const entries = parseEntries(readFile(root, op.path, []))
      const about = entries.filter((e) => op.ids.includes(e.id))
      if (!about.length || about.length !== op.ids.length) throw new Conflict("those records changed. look at it again")
      changes.set(op.path, json(parseEntries(decide(entries, op.ids, op.overlap))))
      out.infos.push(op.overlap === "included" ? "what you logged already includes them, so they count once" : "they count on top of what you logged", "the solves themselves stay as they are, and the next sync keeps your answer")
      break
    }
    case "fine":
    case "ask-again": {
      const fine = readFine(root)
      const known = [...seen.looks, ...seen.settled].find((l) => l.key === op.key)
      if (!known || known.fixed) throw new Invalid("that is not a question studio asked")
      const next = op.type === "fine" ? [...new Set([...fine, op.key])] : fine.filter((k) => k !== op.key)
      if (!same(next, fine)) changes.set(FINE, next.length ? json({ fine: next }) : null)
      break
    }
    case "restore": {
      const store = createStore(root)
      const files = Object.entries(op.files ?? {})
      if (!files.length) throw new Invalid("nothing to go back to")
      for (const [path, version] of files) {
        if (!KEPT.includes(path) || (version && !store.snapshots(path).includes(version))) throw new Invalid("there is no such version")
        const old = version ? (JSON.parse(store.readSnapshot(path, version).toString("utf8")) as unknown) : null
        if (path !== FINE) {
          const [had, has] = [parseEntries(readFile(root, path, [])), parseEntries(old ?? [])]
          const was = new Map(had.map((e) => [e.id, e]))
          for (const e of has) {
            const before = was.get(e.id)
            if (!before) out.added.push(line(e))
            else if (!same(before, e)) out.changed.push({ before: line(before), after: line(e) })
          }
          out.removed.push(...had.filter((e) => !has.some((x) => x.id === e.id)).map(line))
        } else out.infos.push("your answers about what is fine go back too")
        changes.set(path, old === null ? null : json(old))
      }
      break
    }
    default:
      throw new Invalid("unknown change")
  }

  const files = measure(root, changes, now, out)
  if (op.type === "log-add" && files.length && !out.days.length) out.infos.push("the day keeps its number: what is recorded there already covers this")
  else if (op.type.startsWith("log-") && files.length) out.infos.push("it counts on the calendar only: solve totals come from your lists")
  if (!files.length && !out.errors.length) out.infos.push("nothing changes")
  // a new record gets its id each time this is worked out, so contents are not part of it
  const token = sha256(JSON.stringify([op, base, files.map((f) => [f.path, f.before]), out]))
  return { preview: out, token, files, changes, empty: !files.length }
}

export function saveCalendar({ op, base, token, ...where }: Where & { op: Op; base: string; token: string }) {
  const { undo } = write(where, `calendar ${op.type}`, token, () => planCalendar(where.root, op, base, where.now), KEPT)
  return { base: baseOf(where.root), undo }
}
