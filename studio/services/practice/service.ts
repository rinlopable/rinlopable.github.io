/*
  Practice platforms. Three kinds of record, and none is turned into another:

  - listed: picoCTF, PortSwigger, TryHackMe and Hack The Box. The private lists that
    `bun run activity:solved` keeps, with a few optional fields more.
  - synced: CryptoHack and pwn.college. a sync, here or in the terminal, owns those records.
    Studio only keeps your own notes about them, next to them and never in them.
  - your own: platforms you add here, and your backlog, in practice.json.

  A platform's own total ("68 solved") already includes the solves you list in
  detail. A solve only adds to it when you say it came later.

  Everything here is private. What the website gets is worked out from it: counts,
  and dates without names, and for a platform of your own only once you make it public.
*/
import { existsSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { dayIn, type Entry, eventSlug, looksLikeFlag, parseEntries } from "../../../src/lib/activity"
import { type Category, CATEGORY_KEYS, categoryNamed } from "../../../src/lib/categories"
import { newUid } from "../../../src/lib/ctfd"
import { calendarEntries, datesToCheck, LEVELS, platformStats, type SolvedPlatform, solveKey, type Stats, UNLISTED } from "../../../src/lib/solved"
import type { OwnPlatform } from "../../../src/lib/solved-page"
import { Conflict, createStore, sha256 } from "../../server/store"
import { createBackup, Invalid, pendingRecovery, requireIgnored, resolveBackupDir } from "../backup"
import { joinDocument, patchFrontmatter, splitDocument } from "../frontmatter"
import { readSync } from "../sync/history"
import { type Changes, createJournal, type Op as JournalOp, requireQuiet } from "../journal"
import { type CtfEvent, type CtfSolve, eventId } from "../../../src/lib/ctfd"
import { emptyRow as emptyCtfRow } from "../competitions/rows"
import { competitionsOf, planChange } from "../competitions/service"
import { PRIVATE_LIST, publicLists } from "../publish"
import type { Check } from "../checks"
import { keepForUndo } from "../undo"
import { ctfEvents, PUBLISHED, slugFrom, solveList, WORKING } from "../writeups"
import { ARCHIVE_PREFIX, type ArchiveMeta, keptDays, keptSolves, publicArchive } from "./archive"
import { type Measured, measure, unmeasured } from "../preview"
import { eventList, listWriteups, taken, writable } from "../writeups"
import { daysPath, json, LISTED, liveOf, listPath, MANUAL, OWN, OWN_DAYS, ownDays, PRIVATE, readFile, same, SYNCED, type Synced, syncedPath, withArticles } from "./files"
import { emptyRow, matchOf, OTHER, type Problems, readRow, type Row, rowOf, urlProblem } from "./rows"

export type Item = {
  name: string
  category: string
  difficulty?: string
  day?: string
  /** given the first time studio changes the record. random, and never changes */
  uid?: string
  time?: string
  url?: string
  tags?: string[]
  notes?: string
  from?: "hand" | "table" | "backlog"
  /** solved, and worth another look */
  revisit?: true
  /** came after the platform's own total was written down, so it adds to it */
  extra?: true
  /** a draft names this record */
  linked?: true
  /** a published write-up about it, by its address */
  writeup?: string
  /** worth keeping for an old challenge. all private */
  also?: string[]
  points?: number
  author?: string
  repo?: string
}
export type More = { also?: string; points?: string | number; author?: string; repo?: string }
export type About = Pick<Item, "url" | "tags" | "notes" | "revisit" | "writeup">
export type Method = "individual" | "manual" | "aggregate"
type Platform = {
  name?: string
  /** one of yours, not one the website already knows */
  custom?: true
  /** shown in the list although nothing is counted yet */
  added?: true
  method?: Method
  icon?: Category
  url?: string
  profile?: string
  username?: string
  notes?: string
  public?: true
  total?: number
  items?: Item[]
  updated?: string
  /** an event of the ctf archive: see archive.ts */
  archive?: ArchiveMeta
}
export type Status = "want" | "doing" | "stuck" | "solved"
export type Todo = Omit<About, "writeup"> & {
  uid: string
  name: string
  platform?: string
  category?: string
  difficulty?: string
  priority?: "high" | "low"
  status: Status
  created: string
  /** the record it became. without a ref it waits for the sync to bring it */
  solved?: { platform: string; ref?: string }
}
export type Own = { platforms: Record<string, Platform>; about: Record<string, About>; backlog: Todo[] }
type State = { lists: Record<SolvedPlatform, Item[]>; own: Own }

export type AddRow = { row: Row; notes?: string; more?: More; decision?: "" | "skip" | "add" | "fill"; covered?: "" | "in" | "new" }
/** what happens to the first new record in the same save */
export type Then = { link?: string; draft?: boolean }
export type TodoRow = { name: string; platform?: string; url?: string; category?: string; difficulty?: string; tags?: string; priority?: string; notes?: string; status?: string; revisit?: boolean; decision?: string }
export type Fields = Record<string, string | boolean | number | undefined>
export type ImportSolve = {
  /** the draft it goes with, and the id it gets. worked out before, so what you reviewed is what is written */
  key: string
  uid: string
  title: string
  kind: "practice" | "archive" | "link"
  /** where: a platform, or an archived event you have. an empty archive takes it from `event` */
  platform?: string
  /** a solve you have, to link */
  ref?: string
  event?: Fields
  row?: Row
  /** not the look-alike you have somewhere else */
  sure?: boolean
  /** for a platform with its own total */
  covered?: AddRow["covered"]
  more?: More
}
export type Op =
  | { type: "platform-add"; fields: Fields }
  | { type: "platform-edit"; platform: string; fields: Fields }
  | { type: "platform-remove"; platform: string }
  | { type: "total"; platform: string; total: number | null }
  | { type: "add"; platform: string; rows: AddRow[]; from?: "table"; covered?: AddRow["covered"]; then?: Then }
  /** an archived event (a new one, or one you have) with what you solved or still want to */
  | { type: "archive"; platform?: string; event?: Fields; rows?: AddRow[]; todo?: TodoRow[]; then?: Then }
  | { type: "classify"; to: "archive"; uid: string }
  | { type: "classify"; to: "competition"; platform: string; ref: string }
  /** a published article that is really an archive solve: its record and its article change together */
  | { type: "reclassify"; writeup: string; platform?: string; event?: Fields; show?: boolean; decision?: AddRow["decision"] }
  /** solves of a document you are importing, saved together with its drafts */
  | { type: "import"; items: ImportSolve[] }
  | { type: "edit"; platform: string; ref: string; row: Row; notes?: string; revisit?: boolean; more?: More }
  | { type: "batch"; platform: string; refs: string[]; category?: string; day?: string; difficulty?: string; revisit?: boolean }
  | { type: "remove"; platform: string; refs: string[] }
  | { type: "draft"; platform: string; ref: string }
  | { type: "link"; platform: string; ref: string; writeup: string }
  | { type: "unlink"; platform: string; ref: string }
  | { type: "todo-add"; rows: TodoRow[] }
  | { type: "todo-edit"; uid: string; fields: TodoRow }
  | { type: "todo-remove"; uids: string[] }
  | { type: "todo-solve"; uid: string; platform?: string; day?: string; time?: string; category?: string; difficulty?: string; decision?: AddRow["decision"]; covered?: AddRow["covered"] }
  | { type: "restore"; files: Record<string, string> }

type Built = { name: string; icon: Category | "trophy"; url: string; other: string[] }
const BUILT: Record<SolvedPlatform | Synced, Built> = {
  cryptohack: { name: "cryptohack", icon: "crypto", url: "https://cryptohack.org", other: [] },
  pwncollege: { name: "pwn.college", icon: "pwn", url: "https://pwn.college", other: ["pwn-college"] },
  picoctf: { name: "picoctf", icon: "trophy", url: "https://picoctf.org", other: ["pico-ctf"] },
  portswigger: { name: "portswigger", icon: "web", url: "https://portswigger.net", other: ["port-swigger", "web-security-academy", "portswigger-web-security-academy"] },
  tryhackme: { name: "tryhackme", icon: "misc", url: "https://tryhackme.com", other: ["try-hack-me", "thm"] },
  htb: { name: "hack the box", icon: "rev", url: "https://www.hackthebox.com", other: ["hack-the-box", "hackthebox"] },
}
const isListed = (id: string): id is SolvedPlatform => (LISTED as string[]).includes(id)
const isSynced = (id: string): id is Synced => (SYNCED as string[]).includes(id)
const isBuilt = (id: string): id is keyof typeof BUILT => Object.hasOwn(BUILT, id)

/** what has earlier versions, and can be taken back: everything the rest is worked out from */
const KEPT = [OWN, ...LISTED.map(listPath), ...SYNCED.map(syncedPath), MANUAL]
const PUBLIC_OWN = "data/practice.json"

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
export const says = (s: { name: string; category?: string; day?: string }) => [s.name, s.category?.toLowerCase(), s.day ?? "no date"].filter(Boolean).join(" · ")
const refOf = (i: Item) => i.uid ?? `~${solveKey(i.name, i.category)}`
export const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && !v.length))) as T

/* reading */

const shape = (own: Partial<Own>): Own => ({ ...own, platforms: own.platforms ?? {}, about: own.about ?? {}, backlog: own.backlog ?? [] })
export const readState = (root: string): State => ({
  lists: Object.fromEntries(LISTED.map((p) => [p, readFile<Item[]>(root, listPath(p), [])])) as State["lists"],
  own: shape(readFile<Partial<Own>>(root, OWN, {})),
})
export const readSynced = (root: string) => Object.fromEntries(SYNCED.map((p) => [p, parseEntries(readFile(root, syncedPath(p), []))])) as Record<Synced, Entry[]>
const publishedOf = (root: string, p: SolvedPlatform) => readFile<Stats | null>(root, `data/solved/${p}.json`, null)?.total ?? 0

export const baseOf = (root: string) => {
  const store = createStore(root)
  return sha256(JSON.stringify([...KEPT, ...LISTED.map((p) => `data/solved/${p}.json`)].map((path) => store.hash(path))))
}

/** the one place that says how many: a list, and a total that already includes it */
function statsOf(state: State, id: string): Stats {
  const { total } = state.own.platforms[id] ?? {}
  if (isListed(id)) return platformStats(state.lists[id], LEVELS[id], total)
  const items = state.own.platforms[id]?.items ?? []
  const categories = [...Map.groupBy(items, (i) => i.category)].map(([name, list]): [string, number] => [name, list.length]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const missing = total === undefined ? 0 : Math.max(0, total + items.filter((i) => i.extra).length - items.length)
  return { total: items.length + missing, categories: missing ? [...categories, [UNLISTED, missing]] : categories, difficulty: [] }
}

/** a synced solve the way the pages show it. its category is in the uid or the title */
export function syncedItem(platform: Synced, e: Entry) {
  const title = e.title ?? "no name"
  const at = title.indexOf(": ")
  return platform === "cryptohack"
    ? { name: title, category: e.uid?.split(":")[1]?.split("/")[0].replaceAll("-", " ") ?? OTHER, day: e.day }
    : { name: at < 0 ? title : title.slice(at + 2), category: at < 0 ? OTHER : title.slice(0, at), day: e.day }
}
export const keyOf = (e: Entry) => e.uid ?? e.id
export const distinct = (entries: Entry[]) => [...new Map(entries.map((e) => [keyOf(e), e])).values()]

/* the plan: every change is worked out here, and only written by savePractice */

export type Preview = Measured & {
  rows: { index: number; state: "new" | "skip" | "fill" | "decide" | "wrong"; ask?: "same" | "covered" | "elsewhere"; problems?: Problems; why?: string; recorded?: string }[]
  errors: string[]
  warnings: string[]
  infos: string[]
  added: string[]
  changed: { before: string; after: string }[]
  removed: string[]
  links: string[]
  platforms: { name: string; before: number; after: number; public: boolean }[]
  /** archived solves only studio counts */
  kept?: [before: number, after: number]
  /** days that gain a private solve, on studio's calendar only */
  keptDays?: string[]
  /** competitions in your list */
  played?: [before: number, after: number]
}

export function planPractice(root: string, op: Op, base: string, now: Date) {
  if (baseOf(root) !== base) throw new Conflict("your practice changed in another tab or program. nothing was written")
  const today = dayIn(now)
  const before = readState(root)
  const state: State = structuredClone(before)
  const { own } = state
  const synced = readSynced(root)
  const syncedBefore = { ...synced }
  const writeups = listWriteups(root)
  const live = liveOf(writeups.filter((w) => w.status === "published"))
  const changes: Changes = new Map()
  const out: Preview = { rows: [], errors: [], warnings: [], infos: [], added: [], changed: [], removed: [], links: [], platforms: [], ...unmeasured() }
  let opened = "platform" in op && op.platform ? op.platform : ""
  /** the id each imported draft has to name */
  const linked = new Map<string, string>()

  const known = (id: string) => isBuilt(id) || Boolean(own.platforms[id]?.custom)
  const nameOf = (id: string) => own.platforms[id]?.name ?? (isBuilt(id) ? BUILT[id].name : id)
  const must = (id: string) => {
    if (typeof id !== "string" || !Object.hasOwn({ ...BUILT, ...own.platforms }, id) || !known(id)) throw new Invalid("that platform is not there any more")
    return id
  }
  const settings = (id: string) => (own.platforms[must(id)] ??= {})
  const itemsOf = (id: string): Item[] => {
    must(id)
    if (isSynced(id)) throw new Invalid(`${nameOf(id)} is synced, so its solves come from the sync page. notes, tags and links are yours to add`)
    return isListed(id) ? state.lists[id] : (settings(id).items ??= [])
  }
  const itemOf = (id: string, ref: string) => {
    const item = itemsOf(id).find((i) => refOf(i) === ref)
    if (!item) throw new Invalid("that solve is not there any more")
    return item
  }
  const entryOf = (id: Synced, ref: string) => {
    const entry = synced[id].find((e) => keyOf(e) === ref)
    if (!entry) throw new Invalid("that solve is not there any more")
    return entry
  }
  const context = (id: string) => ({ today, levels: isListed(id) ? LEVELS[id] : undefined, categories: isSynced(id) ? [] : [...new Set(itemsOf(id).map((i) => i.category))] })
  const checkNotes = (text: unknown) => {
    if (text === undefined) return undefined
    if (typeof text !== "string" || text.length > 10_000) throw new Invalid("those notes are too long")
    if (looksLikeFlag(text) && !out.warnings.some((w) => w.includes("looks like a flag"))) out.warnings.push("something in your notes looks like a flag. they are private, but do you need it there?")
    return text.trim() || undefined
  }

  /** adds rows to one platform, and says what each of them is. gives back the record each row ended up as */
  const add = (id: string, inputs: AddRow[], from: Item["from"], covered?: AddRow["covered"], uid?: string, at = 0): (Item | undefined)[] => {
    const items = itemsOf(id)
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > 1000) throw new Invalid("between 1 and 1000 solves at once")
    const earlier = [...items]
    const { total } = settings(id)
    return inputs.map((input, offset) => {
      const index = at + offset
      const { item: read, problems } = readRow({ ...emptyRow(), ...input.row }, context(id))
      const wrong = (more: Problems) => { out.rows.push({ index, state: "wrong", problems: more }); return undefined }
      if (Object.keys(problems).length) return wrong(problems)
      const notes = checkNotes(input.notes ?? input.row?.notes)
      const more = moreOf(input.more)
      const match = matchOf(read, items)
      if (match) {
        const decision = input.decision || (match.kind === "same" ? "skip" : "")
        const recorded = `${says(match.with)}${earlier.includes(match.with) ? "" : " (a row above)"}`
        const { why } = match
        if (!decision) return void out.rows.push({ index, state: "decide", ask: "same", why, recorded })
        if (decision === "skip" || decision === "fill") {
          if (decision === "fill") {
            const was = says(match.with)
            // only what is still empty: a recorded value is never replaced this way
            const { category, time, ...rest } = read
            Object.assign(match.with, clean({ ...rest, notes, ...match.with, ...(match.with.category === OTHER && { category }), ...(time && !match.with.time && (match.with.day ?? read.day) === read.day && { time }) }))
            out.changed.push({ before: was, after: says(match.with) })
          }
          out.rows.push({ index, state: decision, why, recorded })
          return match.with
        }
        if (items.some((i) => solveKey(i.name, i.category) === solveKey(read.name, read.category))) return wrong({ name: "you have this name in this category. change it a little, so they can be told apart" })
      }
      let extra = false
      if (total !== undefined) {
        const open = total + items.filter((i) => i.extra).length - items.length
        const answer = open > 0 ? input.covered || covered : "new"
        if (!answer) return void out.rows.push({ index, state: "decide", ask: "covered", why: `${nameOf(id)} has a total of ${statsOf(state, id).total}, and ${open} of those ${open === 1 ? "is" : "are"} not listed. is this one of them?`, recorded: "" })
        extra = answer === "new"
      }
      const there = !match && elsewhere(id, read)
      if (there) {
        if (input.decision === "skip") return void out.rows.push({ index, state: "skip", why: there.why, recorded: there.recorded })
        if (input.decision !== "add") return void out.rows.push({ index, state: "decide", ask: "elsewhere", why: there.why, recorded: there.recorded })
      }
      const made: Item = { ...read, ...more, uid: uid ?? newUid(), ...(notes && { notes }), from: from ?? "hand", ...(extra && { extra: true as const }) }
      items.push(made)
      out.added.push(`${says(made)}${total !== undefined && !extra ? " (already in the total)" : ""}`)
      out.rows.push({ index, state: "new" })
      return made
    })
  }
  const settleRows = () => {
    const [wrong, open] = ["wrong", "decide"].map((s) => out.rows.filter((r) => r.state === s).length)
    if (wrong) out.errors.push(`${count(wrong, "row")} ${wrong === 1 ? "needs" : "need"} a correction`)
    if (open) out.errors.push(`${count(open, "row")} ${open === 1 ? "is" : "are"} for you to decide`)
  }

  /* an old challenge carries a little more */

  function moreOf(more: More | undefined) {
    if (!more) return {}
    const also = String(more.also ?? "").split(",").map((t) => t.trim()).filter(Boolean)
    if (also.length > 5 || also.some((t) => t.length > 40)) throw new Invalid("up to five more categories, each a few words")
    const points = String(more.points ?? "").trim()
    if (points && !(Number(points) >= 0 && Number(points) <= 1_000_000)) throw new Invalid("points must be a number")
    return clean({ also: also.length ? also : undefined, points: points ? Number(points) : undefined, author: word(more.author, 80, "the author"), repo: address(more.repo, "the archive link") })
  }

  /** the same challenge in another list. only asked for archived events, on either side */
  function elsewhere(id: string, read: { name: string; url?: string }) {
    const archive = Boolean(own.platforms[id]?.archive)
    for (const [other, p] of Object.entries(state.own.platforms)) {
      if (other === id || !(archive || p.archive)) continue
      const match = matchOf(read, p.items ?? [])
      if (match) return { why: `${nameOf(other)} has one with ${match.why}`, recorded: says(match.with) }
    }
    if (!archive) return undefined
    for (const p of LISTED) {
      const match = matchOf(read, state.lists[p])
      if (match) return { why: `${nameOf(p)} has one with ${match.why}`, recorded: says(match.with) }
    }
    const event = own.platforms[id].archive!.event
    for (const e of ctfEvents(root)) {
      if (!eventSlug(e.name).startsWith(eventSlug(event))) continue
      const match = matchOf(read, e.solves)
      if (match) return { why: `you recorded it as a competition solve of ${e.name}`, recorded: says(match.with) }
    }
  }

  /* archived events */

  const eventFields = (id: string, fields: Fields) => {
    const target = settings(id)
    const meta = { ...target.archive! }
    const rest: Fields = {}
    for (const [key, value] of Object.entries(fields)) {
      if (key === "event") meta.event = word(value, 60, "the event name") ?? ""
      else if (key === "year") {
        const year = String(value ?? "").trim()
        if (year && !/^(19|20)\d\d$/.test(year)) throw new Invalid("the year is written like 2026")
        meta.year = year ? Number(year) : undefined
      } else if (key === "repo") meta.repo = address(value, "the archive link")
      else rest[key] = value
    }
    if (!meta.event || !eventSlug(meta.event)) throw new Invalid("the event needs a name")
    target.archive = clean(meta)
    const name = meta.year && !meta.event.includes(String(meta.year)) ? `${meta.event} ${meta.year}` : meta.event
    applyFields(id, { ...rest, name })
  }
  /** "BroncoCTF" of 2026 and "BroncoCTF 2026" are one event */
  const archiveSlug = (fields: Fields) => {
    const event = String(fields.event ?? "").trim()
    return eventSlug([event, String(fields.year ?? "")].filter((part) => part && !event.includes(` ${part}`)).join(" "))
  }
  /** by its full name. with no year anywhere, also by the event alone, when only one has it */
  const archiveNamed = (fields: Fields) => {
    const all = Object.entries(own.platforms).filter(([, p]) => p.archive)
    const full = all.find(([, p]) => p.name && eventSlug(p.name) === archiveSlug(fields))
    if (full || fields.year) return full?.[0]
    const event = eventSlug(String(fields.event ?? "").trim())
    const same = all.filter(([, p]) => eventSlug(p.archive!.event) === event)
    return same.length === 1 ? same[0]![0] : undefined
  }
  const newArchive = (fields: Fields) => {
    const event = String(fields.event ?? "").trim()
    const slug = archiveSlug(fields)
    if (!slug) throw new Invalid("the event needs a name")
    let id = `${ARCHIVE_PREFIX}${slug}`
    for (let n = 2; Object.hasOwn(own.platforms, id); n++) id = `${ARCHIVE_PREFIX}${slug}-${n}`
    own.platforms[id] = { custom: true, method: "individual", archive: { event } }
    eventFields(id, fields)
    return id
  }
  /** the folder its write-ups go in. a competition of the same name keeps sharing it */
  const folderOf = (id: string) => {
    const meta = own.platforms[id]?.archive
    return meta ? slugFrom(own.platforms[id].name!) : id
  }

  /* moving one solve between a competition and the archive. only when you say so */

  const competitionChange = (change: Parameters<typeof planChange>[1], also?: Parameters<typeof planChange>[4]) => {
    const plan = planChange(root, change, createStore(root).hash(PRIVATE_LIST), now, also)
    out.errors.push(...plan.preview.errors)
    for (const [path, data] of plan.changes) changes.set(path, data)
  }
  const toArchive = (uid: string) => {
    const from = competitionsOf(root, now).events.find((e) => e.solves.some((s) => s.uid === uid))
    const solve = from?.solves.find((s) => s.uid === uid)
    if (!from || !solve) throw new Invalid("that solve is not there any more")
    const doc = writeups.find((w) => w.uid === `solve:${uid}`) ?? writeups.find((w) => w.id === solve.writeup?.id)
    if (doc?.status === "published") throw new Invalid("its article is published as a competition solve. unpublish it first, then move the solve")
    const year = from.start?.slice(0, 4)
    const wanted = { event: from.name, ...(year && { year }) }
    const id = archiveNamed(wanted) ?? newArchive(wanted)
    const items = itemsOf(id)
    if (items.some((i) => solveKey(i.name, i.category) === solveKey(solve.name, solve.category))) throw new Invalid(`${nameOf(id)} has “${solve.name}” already`)
    const { name, category, difficulty, day, time, tags, points, author, notes } = solve
    items.push(clean({ name, category, difficulty, day, time, tags, points, author, notes, uid, from: "hand" as const, linked: doc ? true as const : undefined }) as Item)
    competitionChange({ type: "remove", uids: [uid] })
    if (doc) {
      setUid(doc.path, `practice:${uid}`, true)
      out.links.push(`${doc.title} ↔ ${nameOf(id)} (draft)`)
    }
    out.changed.push({ before: `${solve.name} · competition solve of ${from.name}`, after: `archive solve of ${nameOf(id)}` })
    out.infos.push(`it counts as practice now. ${from.name} stays in your competitions, as something you took part in`)
    opened = id
  }
  const toCompetition = (platform: string, ref: string) => {
    const meta = own.platforms[must(platform)]?.archive
    if (!meta) throw new Invalid("only an archived solve can be moved to a competition")
    const item = itemOf(platform, ref)
    const doc = docOf(platform, ref)
    if (doc?.status === "published") throw new Invalid("its article is published as an archive solve. unpublish it first, then move the solve")
    const uid = item.uid ?? newUid()
    const category = categoryNamed(item.category) ?? "misc"
    if (!categoryNamed(item.category)) out.infos.push(`“${item.category}” is not a competition category, so it becomes misc`)
    const row = {
      ...emptyCtfRow(), name: item.name, category, day: item.day?.split("-").reverse().join("/") ?? "", time: item.time ?? "", difficulty: item.difficulty ?? "",
      points: item.points === undefined ? "" : String(item.points), author: item.author ?? "", tags: (item.tags ?? []).join(", "),
    }
    // its own name, or the event's name in the same year
    const there = competitionsOf(root, now).events.find((e) => eventSlug(e.name) === eventSlug(nameOf(platform))
      || (eventSlug(e.name) === eventSlug(meta.event) && (!meta.year || !e.start || e.start.startsWith(String(meta.year)))))
    const rows = [{ row, uid, ...(item.notes && { notes: item.notes }) }]
    competitionChange(there ? { type: "add", event: there.id, rows } : { type: "create", fields: { name: nameOf(platform), folder: folderOf(platform) }, rows })
    const items = itemsOf(platform)
    items.splice(items.indexOf(item), 1)
    if (doc) {
      setUid(doc.path, `solve:${uid}`, false)
      out.links.push(`${doc.title} ↔ ${there?.name ?? nameOf(platform)} (draft)`)
    }
    out.changed.push({ before: `${item.name} · archive solve`, after: `competition solve of ${there?.name ?? nameOf(platform)}` })
    out.warnings.push(there ? `it counts as a competition solve of ${there.name} now, and no longer as practice` : `“${nameOf(platform)}” is added to your competitions, so it counts as one you took part in`)
  }

  /* a published article that is really from the archive */

  const reclassify = (op: Extract<Op, { type: "reclassify" }>) => {
    const doc = writeups.find((w) => w.id === op.writeup)
    if (!doc || doc.status !== "published") throw new Invalid("choose a published article. a draft is linked the usual way")
    if (createStore(root).hash(`${WORKING}/${doc.id}/index.md`) !== null) throw new Invalid("this article has changes you have not published yet. publish or discard them first, so they are not mixed into this")
    if (doc.uid?.startsWith("practice:")) throw new Invalid("it is linked to a practice solve already")
    if (doc.uid && !doc.uid.startsWith("solve:")) throw new Invalid(`that article has its own id (${doc.uid.split(":")[0]}), which studio does not replace`)
    const taken_ = [...Object.values(state.lists).flat(), ...Object.values(own.platforms).flatMap((p) => p.items ?? []), ...Object.values(own.about)].some((i) => i.writeup === doc.id)
    if (taken_) throw new Invalid("that article is linked to a practice solve already")

    const recordedAs = solveList(root).find((s) => (doc.uid ? doc.uid === `solve:${s.uid}` : s.writeup === doc.id))?.uid
    const from = recordedAs ? competitionsOf(root, now).events.find((e) => e.solves.some((s) => s.uid === recordedAs)) : undefined
    const solve = from?.solves.find((s) => s.uid === recordedAs)
    const eventName = from?.name ?? doc.group.name
    const year = from?.start?.slice(0, 4)
    const wanted = op.event ?? { event: eventName, ...(year && { year }) }
    const id = op.platform ?? archiveNamed(wanted) ?? newArchive(wanted)
    if (!own.platforms[must(id)]?.archive) throw new Invalid("that is not an archived event")
    if (op.show) own.platforms[id].public = true

    const uid = solve?.uid ?? newUid()
    if (solve) {
      const items = itemsOf(id)
      if (items.some((i) => solveKey(i.name, i.category) === solveKey(solve.name, solve.category))) throw new Invalid(`${nameOf(id)} has “${solve.name}” already`)
      const { name, category, difficulty, day, time, tags, points, author, notes } = solve
      items.push(clean({ name, category, difficulty, day, time, tags, points, author, notes, uid, from: "hand" as const }) as Item)
    } else {
      const day = doc.solved
      add(id, [{ row: { ...emptyRow(), name: doc.title, category: doc.category, day: day?.split("-").reverse().join("/") ?? "" }, decision: op.decision }], "hand", undefined, uid)
      settleRows()
      if (!day) out.infos.push("the article has no solved date, so the solve counts but is not on the calendar")
      if (out.errors.length) return
    }

    // the same file at the same address: only two lines of its details change
    const parts = splitDocument(createStore(root).read(doc.path).toString("utf8"))
    const next = Buffer.from(joinDocument({ ...parts, head: patchFrontmatter(parts.head, { uid: `practice:${uid}`, archive: true }) }))
    changes.set(doc.path, next)
    live.add(`practice:${uid}`)
    live.add(doc.id)
    const seed: Changes = new Map([[doc.path, next]])
    if (solve) competitionChange({ type: "remove", uids: [recordedAs!] }, { changes: seed, moving: [recordedAs!] })
    else if (ctfEvents(root).length) {
      const checks: Check[] = []
      publicLists(root, seed, structuredClone(ctfEvents(root)) as CtfEvent[], checks)
      out.errors.push(...checks.filter((c) => c.level === "error").map((c) => c.message))
      for (const [path, data] of seed) changes.set(path, data)
    }
    out.changed.push({ before: solve ? `${solve.name} · competition solve of ${from!.name}` : `${doc.title} · counted from the article alone`, after: `archive solve of ${nameOf(id)}` })
    out.links.push(`${doc.title} ↔ ${nameOf(id)}`)
    out.infos.push(`the article keeps its address, /writeups/${doc.id}. its text is not changed, only two lines of its details`)
    out.warnings.push(own.platforms[id].public
      ? "the website counts it as practice, inside the “ctf archive” line. the change shows only after you commit and push"
      : "this archived event is private, so after your next push the website's totals no longer include this solve. tick “count it on the website” to keep it, without names")
    opened = id
  }

  /* solves that come in with a document */

  const imported = (items: ImportSolve[]) => {
    const made = new Map<string, string>()
    items.forEach((input, index) => {
      if (input.kind === "link") {
        const id = must(input.platform ?? "")
        allowed(id)
        if (docOf(id, input.ref ?? "")) return void out.rows.push({ index, state: "decide", why: "that solve has a write-up already", recorded: "" })
        if (!isSynced(id)) {
          const item = itemOf(id, input.ref ?? "")
          item.uid ??= input.uid
          item.linked = true
        }
        linked.set(input.key, uidFor(id, isSynced(id) ? input.ref! : itemsOf(id).find((i) => refOf(i) === input.ref || i.uid === input.uid)!.uid!))
        out.links.push(`${input.title} ↔ ${nameOf(id)} (new draft)`)
        return
      }
      let id = input.platform
      if (!id && input.kind === "archive") {
        const name = String(input.event?.event ?? "").trim()
        id = made.get(eventSlug(name)) ?? archiveNamed(input.event ?? {})
        if (!id) {
          id = newArchive(input.event ?? {})
          out.added.push(`${nameOf(id)} · archived event`)
        }
        made.set(eventSlug(name), id)
      }
      const target = must(id ?? "")
      allowed(target)
      if (Boolean(own.platforms[target]?.archive) !== (input.kind === "archive")) throw new Invalid(input.kind === "archive" ? "that is not an archived event" : "an archived event is recorded as an archive solve")
      const [item] = add(target, [{ row: input.row!, more: input.more, decision: input.sure ? "add" : "" }], "hand", input.covered, input.uid, index)
      if (item?.uid === input.uid) {
        item.linked = true
        linked.set(input.key, `practice:${input.uid}`)
        out.links.push(`${input.title} ↔ ${nameOf(target)} (new draft)`)
      }
    })
  }

  /* write-ups */

  /** right after a solve is recorded: its write-up, in the same save */
  const follow = (platform: string, item: Item, then: Then) => {
    if (then.link) linkDoc(platform, refOf(item), then.link)
    else if (then.draft) draftDoc(platform, refOf(item))
  }

  const docOf = (id: string, ref: string) => {
    const [uid, path] = isSynced(id) ? [entryOf(id, ref).uid, own.about[ref]?.writeup] : [itemOf(id, ref).uid && `practice:${itemOf(id, ref).uid}`, itemOf(id, ref).writeup]
    return writeups.find((w) => uid && w.uid === uid) ?? writeups.find((w) => w.id === path)
  }
  /** what a write-up calls this solve. cryptohack's own id is one the website knows already */
  const uidFor = (id: string, ref: string) => {
    if (isSynced(id)) {
      const { uid } = entryOf(id, ref)
      if (!uid) throw new Invalid("this solve has no id of its own, so nothing can be linked to it")
      return uid
    }
    const item = itemOf(id, ref)
    item.uid ??= newUid()
    return `practice:${item.uid}`
  }
  const allowed = (id: string) => {
    if (id === "pwncollege") throw new Invalid("pwn.college asks everyone not to publish solutions, so studio makes no write-ups for it. your private notes are fine")
  }
  const setUid = (path: string, uid: string | undefined, archive?: boolean) => {
    const parts = splitDocument(createStore(root).read(writable(root, path)).toString("utf8"))
    changes.set(path, Buffer.from(joinDocument({ ...parts, head: patchFrontmatter(parts.head, { uid, ...(archive !== undefined && { archive: archive || undefined }) }) })))
  }

  const draftDoc = (platform: string, ref: string) => {
    allowed(must(platform))
    const doc = docOf(platform, ref)
    if (doc) throw new Invalid(`this solve already has a write-up: ${doc.id}`)
    const item: Partial<Item> & { name: string; category: string } = isSynced(platform) ? { ...syncedItem(platform, entryOf(platform, ref)), ...own.about[ref] } : itemOf(platform, ref)
    const folder = folderOf(platform)
    const slug = eventSlug(item.name)
    if (!slug) throw new Invalid("this name makes no address. create the draft in writeups, then link it here")
    const id = `${folder}/${slug}`
    if (taken(root, id)) throw new Invalid(`there is already a write-up at ${id}. link that one instead`)
    const category = categoryNamed(item.category) ?? "misc"
    if (!categoryNamed(item.category)) out.infos.push(`“${item.category}” is not a write-up category, so the draft starts as misc`)
    const old = item as Partial<Item>
    const archive = Boolean(own.platforms[platform]?.archive)
    const head = patchFrontmatter("draft: true", clean({ title: item.name, category, solved: item.day, solvedTime: item.time, difficulty: item.difficulty, tags: item.tags, points: old.points, challengeAuthor: old.author, archive: archive || undefined, uid: uidFor(platform, ref) })).split("\n")
    if (!isSynced(platform)) itemOf(platform, ref.startsWith("~") ? refOf(item as Item) : ref).linked = true
    if (!eventList(root).some((e) => e.slug === folder)) changes.set(writable(root, `drafts/${folder}/event.yaml`), Buffer.from(`${patchFrontmatter(`kind: ${archive ? "competition" : "platform"}`, { name: nameOf(platform) })}\n`))
    changes.set(writable(root, `drafts/${id}/index.md`), Buffer.from(`---\n${[...head.slice(1), head[0]].join("\n")}\n---\n\n`))
    out.links.push(`${item.name} ↔ ${id} (draft)`)
    out.infos.push("a private draft. check what the platform allows before you publish a solution")
    opened = own.platforms[platform]?.archive ? platform : id
  }
  const linkDoc = (platform: string, ref: string, writeup: string) => {
    allowed(must(platform))
    const archive = Boolean(own.platforms[platform]?.archive)
    if (docOf(platform, ref)) throw new Invalid("this solve already has a write-up. unlink that one first")
    const doc = writeups.find((w) => w.id === writeup)
    if (!doc) throw new Invalid("that write-up is not there any more")
    if (doc.uid) throw new Invalid(`that write-up is already about something else (${doc.uid.split(":")[0]})`)
    if (archive && doc.status === "published" && !doc.archive && doc.group.kind === "competition" && doc.category !== "notes") {
      throw new Invalid("the website counts that article as a competition solve today. open it in the editor and choose “make it archived practice”")
    }
    // a link from the list alone is not in the article, so /solved would count it in both places
    if (!archive && doc.status === "published" && !doc.archive && doc.group.kind === "competition" && doc.category !== "notes") {
      throw new Invalid("the website counts that article as a competition solve today. unpublish it first, link it, then publish it again, so it counts once")
    }
    const path = [...Object.values(state.lists).flat(), ...Object.values(own.platforms).flatMap((p) => p.items ?? []), ...Object.values(own.about)].some((i) => i.writeup === doc.id)
    if (path) throw new Invalid("that write-up is already linked to another solve")
    const uid = uidFor(platform, ref)
    const target: About & Partial<Item> = isSynced(platform) ? (own.about[ref] ??= {}) : (itemsOf(platform).find((i) => `practice:${i.uid}` === uid) as Item)
    if (doc.status === "draft") {
      // the link travels inside the draft, so it survives a new address and publishing
      setUid(doc.path, uid, archive ? true : undefined)
      if (!isSynced(platform)) target.linked = true
      if (archive && !doc.archive) out.infos.push("the draft is marked as from your ctf archive, so publishing it never counts as taking part in the event")
    } else {
      target.writeup = doc.id
      out.infos.push("the published article itself is not changed. the calendar learns that both are one solve, so it counts once")
    }
    out.links.push(`${doc.title} ↔ ${nameOf(platform)}${doc.status === "draft" ? " (draft)" : ""}`)
  }

  /* settings and backlog, field by field */

  const word = (value: unknown, max: number, what: string) => {
    if (value === undefined || value === null) return undefined
    if (typeof value !== "string" || value.length > max) throw new Invalid(`${what} is too long`)
    if (looksLikeFlag(value)) throw new Invalid(`${what} looks like a flag`)
    return value.trim() || undefined
  }
  const address = (value: unknown, what: string) => {
    const text = word(value, 500, what)
    const wrong = text && urlProblem(text)
    if (wrong) throw new Invalid(`${what}: ${wrong}`)
    return text
  }
  const applyFields = (id: string, fields: Fields) => {
    const target = settings(id)
    for (const [key, value] of Object.entries(fields)) {
      if (key === "name") {
        if (!target.custom) throw new Invalid(`${nameOf(id)} keeps its name: the website and the commands know it by that`)
        const name = word(value, 60, "the name")
        if (!name || !eventSlug(name)) throw new Invalid("the platform needs a name")
        if (Object.entries(own.platforms).some(([other, p]) => other !== id && p.name && eventSlug(p.name) === eventSlug(name))) throw new Invalid(`you already have a platform called “${name}”`)
        target.name = name
      } else if (key === "url" || key === "profile") target[key] = address(value, key === "url" ? "the website" : "the profile link")
      else if (key === "username") target.username = word(value, 80, "the username")
      else if (key === "notes") target.notes = checkNotes(value)
      else if (key === "icon") {
        if (value && !(CATEGORY_KEYS as string[]).includes(String(value))) throw new Invalid("choose one of the icons")
        target.icon = (value || undefined) as Category | undefined
      } else if (key === "method") {
        if (!["individual", "manual", "aggregate"].includes(String(value))) throw new Invalid("choose how it is tracked")
        if (isSynced(id)) throw new Invalid(`${nameOf(id)} is synced`)
        target.method = value as Method
      } else if (key === "public") {
        if (!target.custom) throw new Invalid(`${nameOf(id)} is already on the website, with counts only`)
        if (value === true) target.public = true
        else delete target.public
      } else throw new Invalid(`${key} cannot be changed here`)
    }
    own.platforms[id] = clean(target)
  }
  const setTotal = (id: string, total: number | null) => {
    const items = itemsOf(id)
    const target = settings(id)
    if (total === null) delete target.total
    else {
      if (!Number.isInteger(total) || total < 0 || total > 100_000) throw new Invalid("the total is a whole number")
      if (total < items.length) throw new Invalid(`you have ${count(items.length, "solve")} listed there, so the total cannot be ${total}. remove the ones that are not yours first`)
      target.total = total
    }
    // the new number is from now, so it includes everything that is listed
    for (const i of items) delete i.extra
  }
  const todoFields = (fields: TodoRow, old: Partial<Todo>): Omit<Todo, "uid" | "created" | "solved"> => {
    const get = (key: keyof TodoRow & keyof Todo) => (Object.hasOwn(fields, key) ? fields[key] : old[key])
    const name = word(get("name"), 200, "the name")
    if (!name) throw new Invalid("it needs a name")
    const platform = word(get("platform"), 80, "the platform")
    if (platform) must(platform)
    const status = (get("status") || "want") as Status
    if (!["want", "doing", "stuck", "solved"].includes(status)) throw new Invalid("choose a status")
    const priority = (get("priority") || undefined) as Todo["priority"]
    if (priority && !["high", "low"].includes(priority)) throw new Invalid("the priority is high, low or empty")
    const tags = Object.hasOwn(fields, "tags") ? [...new Set(String(fields.tags ?? "").toLowerCase().split(/[,\s]+/).filter(Boolean))] : old.tags
    if (tags && !tags.every((t) => /^[a-z0-9][a-z0-9.+_-]*$/.test(t))) throw new Invalid("tags are letters, numbers and dashes")
    return clean({
      name, platform, status, priority, tags,
      url: address(get("url"), "the link"), category: word(get("category"), 80, "the category"), difficulty: word(get("difficulty"), 80, "the difficulty"),
      notes: Object.hasOwn(fields, "notes") ? checkNotes(fields.notes) : old.notes,
      revisit: (get("revisit") === true || undefined) as true | undefined,
    })
  }
  const todoOf = (uid: string) => {
    const todo = own.backlog.find((t) => t.uid === uid)
    if (!todo) throw new Invalid("that one is not in your backlog any more")
    return todo
  }
  const solvedAs = (name: string, platform?: string) => {
    for (const id of platform ? [platform] : [...LISTED, ...SYNCED, ...Object.keys(own.platforms).filter((p) => own.platforms[p].custom)]) {
      const items: { name: string; category: string; url?: string }[] = isSynced(id) ? distinct(synced[id]).map((e) => syncedItem(id, e)) : itemsOf(id)
      const match = matchOf({ name }, items)
      if (match) return { platform: id, item: match.with }
    }
  }

  switch (op.type) {
    case "platform-add": {
      const { total, ...fields } = op.fields ?? {}
      const name = String(fields.name ?? "").trim()
      const slug = eventSlug(name)
      if (!slug) throw new Invalid("the platform needs a name")
      const built = Object.keys(BUILT).find((id) => id === slug || BUILT[id as Synced].other.includes(slug))
      let id = built ?? slug
      if (built) {
        if (isSynced(built) || statsOf(state, built).total || own.platforms[built]?.added) throw new Invalid(`${nameOf(built)} is already there`)
        const { name: _, public: __, icon: ___, ...rest } = fields
        own.platforms[built] = { added: true }
        applyFields(built, rest)
        out.infos.push(`the website already knows ${nameOf(built)}. it shows up there with counts, no names, once something is solved`)
      } else {
        // ids stay when names change, so a new one may meet an old one
        for (let n = 2; Object.hasOwn(own.platforms, id) || id === "rootme"; n++) id = `${slug}-${n}`
        own.platforms[id] = { custom: true, method: "individual" }
        applyFields(id, fields)
      }
      if (total !== undefined && total !== "") setTotal(id, Number(total))
      out.infos.push(own.platforms[id].public ? "public: its name and counts go on the website once something is solved" : built ? "" : "private: it stays on this computer, and is not in the numbers of the website")
      out.infos = out.infos.filter(Boolean)
      out.added.push(nameOf(id))
      opened = id
      break
    }
    case "platform-edit": {
      const was = own.platforms[must(op.platform)]?.public
      if (own.platforms[op.platform]?.archive) eventFields(op.platform, op.fields ?? {})
      else applyFields(op.platform, op.fields ?? {})
      const is = own.platforms[op.platform].public
      if (own.platforms[op.platform].archive) {
        if (!was && is) out.warnings.push(`solves of “${nameOf(op.platform)}” are counted on the website: numbers per category and the days, inside one line called “ctf archive”. no event or challenge names`)
        if (was && !is) out.warnings.push(`solves of “${nameOf(op.platform)}” leave the website's numbers with your next push. studio still counts them`)
      } else if (!was && is) out.warnings.push(`“${nameOf(op.platform)}” becomes public: its name, category counts and the days you solved something, without the names of the challenges`)
      else if (was && !is) out.warnings.push(`“${nameOf(op.platform)}” leaves the website with your next push, and its solves leave the public total. older commits still have it`)
      out.changed.push({ before: `details of ${nameOf(op.platform)}`, after: `details of ${nameOf(op.platform)}` })
      break
    }
    case "platform-remove": {
      const id = must(op.platform)
      const target = settings(id)
      if (!target.custom && (isSynced(id) || statsOf(state, id).total)) throw new Invalid(`${nameOf(id)} has solves the website counts. remove those one by one if they are wrong`)
      for (const i of target.custom ? (target.items ?? []) : []) out.removed.push(says(i))
      if (own.backlog.some((t) => t.platform === id)) out.infos.push("what you still want to try there stays in your backlog, without a platform")
      own.backlog = own.backlog.map((t) => { const { platform, ...rest } = t; return platform === id ? { ...rest, ...(rest.solved?.platform === id && { solved: undefined }) } : t })
      out.removed.push(nameOf(id))
      delete own.platforms[id]
      opened = ""
      break
    }
    case "total": {
      const was = statsOf(state, must(op.platform)).total
      setTotal(op.platform, op.total)
      const { total } = statsOf(state, op.platform)
      if (total < was) out.warnings.push(`the total goes down, from ${was} to ${total}`)
      const n = itemsOf(op.platform).length
      if (op.total !== null) out.infos.push(`${count(n, "solve")} you listed ${n === 1 ? "is" : "are"} part of this total, not added to it`)
      out.changed.push({ before: `${nameOf(op.platform)}: ${was}`, after: `${nameOf(op.platform)}: ${total}` })
      break
    }
    case "add": {
      const [first] = add(op.platform, op.rows, op.from === "table" ? "table" : "hand", op.covered)
      settleRows()
      if (first && op.then) follow(op.platform, first, op.then)
      break
    }
    case "archive": {
      const found = op.platform || archiveNamed(op.event ?? {})
      const id = found || newArchive(op.event ?? {})
      if (!own.platforms[must(id)]?.archive) throw new Invalid("that is not an archived event")
      if (!found) out.added.push(`${nameOf(id)} · archived event`)
      opened = id
      if (op.rows?.length) {
        const [first] = add(id, op.rows, "hand")
        settleRows()
        if (first && op.then) follow(id, first, op.then)
      }
      for (const row of op.todo ?? []) {
        const read = todoFields({ ...row, platform: id }, {})
        if (read.status === "solved") throw new Invalid("record it as a solve instead")
        if (matchOf(read, own.backlog.filter((t) => t.platform === id)) || matchOf(read, itemsOf(id))) throw new Invalid(`“${read.name}” is in this event already`)
        own.backlog.push({ uid: newUid(), created: today, ...read })
        out.added.push(`${read.name} · ${read.status === "want" ? "not tried yet" : read.status === "doing" ? "in progress" : "stuck"}`)
      }
      break
    }
    case "classify": {
      if (op.to === "archive") toArchive(op.uid)
      else toCompetition(op.platform, op.ref)
      break
    }
    case "reclassify":
      reclassify(op)
      break
    case "import":
      imported(op.items)
      break
    case "edit": {
      if (typeof op.ref !== "string" || !op.row) throw new Invalid("something is missing in that request")
      const extras = (tags?: string[], url?: string, old: About = {}) => ({ url, tags, notes: op.notes === undefined ? old.notes : checkNotes(op.notes), revisit: (op.revisit ?? old.revisit) || undefined })
      if (isSynced(must(op.platform))) {
        const entry = syncedItem(op.platform as Synced, entryOf(op.platform as Synced, op.ref))
        const { item, problems } = readRow({ ...emptyRow(), name: entry.name, url: op.row.url ?? "", tags: op.row.tags ?? "" }, context(op.platform))
        if (Object.keys(problems).length) throw new Invalid(Object.values(problems).join("; "))
        const next = clean({ ...own.about[op.ref], ...extras(item.tags, item.url, own.about[op.ref]) })
        if (Object.keys(next).length) own.about[op.ref] = next as About
        else delete own.about[op.ref]
        out.changed.push({ before: says(entry), after: says(entry) })
        out.infos.push("your notes about it. the synced record itself is not touched")
        break
      }
      const items = itemsOf(op.platform)
      const old = itemOf(op.platform, op.ref)
      const { item, problems } = readRow({ ...emptyRow(), ...op.row }, context(op.platform))
      if (Object.keys(problems).length) throw new Invalid(Object.entries(problems).map(([key, why]) => `${key === "day" ? "date" : key}: ${why}`).join("; "))
      if (items.some((i) => i !== old && solveKey(i.name, i.category) === solveKey(item.name, item.category))) throw new Invalid(`you already have “${item.name}” in ${item.category}`)
      const { name, category, difficulty, day, time, url, tags, notes, revisit, ...kept } = old
      const next = clean({ ...item, ...extras(item.tags, item.url, old), ...kept, uid: old.uid ?? newUid() }) as Item
      if (op.more) {
        const more = moreOf(op.more)
        for (const key of ["also", "points", "author", "repo"] as const) delete next[key]
        Object.assign(next, more)
      }
      items[items.indexOf(old)] = next
      out.changed.push({ before: says(old), after: says(next) })
      break
    }
    case "batch": {
      const items = itemsOf(op.platform)
      if (op.day && op.platform === "picoctf") out.infos.push("the date is yours. picoctf's own number per day stays as it is, and is never matched to these names")
      const refs = new Set(op.refs)
      const doomed = items.filter((i) => refs.has(refOf(i)))
      if (!doomed.length) throw new Invalid("select some solves first")
      for (const old of doomed) {
        const row = { ...rowOf(old), ...(op.category !== undefined && { category: op.category }), ...(op.day !== undefined && { day: op.day }), ...(op.difficulty !== undefined && { difficulty: op.difficulty }) }
        // a time belongs to the day it was written with
        if (op.day !== undefined && rowOf(old).day !== op.day) row.time = ""
        const { item, problems } = readRow(row, context(op.platform))
        if (Object.keys(problems).length) throw new Invalid(`${old.name}: ${Object.values(problems).join("; ")}`)
        const { name, category, difficulty, day, time, ...kept } = old
        const next = clean({ ...item, ...kept, uid: old.uid ?? newUid(), revisit: (op.revisit ?? old.revisit) || undefined }) as Item
        if (items.some((i) => i !== old && solveKey(i.name, i.category) === solveKey(next.name, next.category))) throw new Invalid(`you already have “${next.name}” in ${next.category}`)
        items[items.indexOf(old)] = next
        out.changed.push({ before: says(old), after: says(next) })
      }
      break
    }
    case "remove": {
      const items = itemsOf(op.platform)
      const refs = new Set(op.refs)
      const doomed = items.filter((i) => refs.has(refOf(i)))
      if (!doomed.length) throw new Invalid("select some solves first")
      const covered = own.platforms[op.platform]?.total !== undefined ? doomed.filter((i) => !i.extra).length : 0
      for (const i of doomed) {
        const doc = docOf(op.platform, refOf(i))
        out.removed.push(says(i))
        if (doc) out.infos.push(`“${doc.title}” stays, it is only not linked any more`)
        items.splice(items.indexOf(i), 1)
      }
      if (covered) out.infos.push(`the total of ${nameOf(op.platform)} stays: ${covered} of these ${covered === 1 ? "was" : "were"} part of the platform's own number. change that number if it is wrong too`)
      const lost = own.backlog.filter((t) => t.solved?.platform === op.platform && refs.has(t.solved.ref ?? "")).length
      if (lost) out.infos.push(`${lost} in your backlog ${lost === 1 ? "says" : "say"} solved because of this. change ${lost === 1 ? "its" : "their"} status there`)
      break
    }
    case "draft":
      draftDoc(op.platform, op.ref)
      break
    case "link":
      linkDoc(op.platform, op.ref, op.writeup)
      break
    case "unlink": {
      const doc = docOf(op.platform, op.ref)
      const target: About & Partial<Item> = isSynced(must(op.platform)) ? (own.about[op.ref] ?? {}) : itemOf(op.platform, op.ref)
      if (doc?.uid) {
        if (doc.status === "published") throw new Invalid("this article is published, and the link is part of it. unpublish it first")
        setUid(doc.path, undefined)
      }
      delete target.linked
      delete target.writeup
      if (isSynced(op.platform) && !Object.keys(target).length) delete own.about[op.ref]
      out.links.push(`${doc?.id ?? "a write-up that is gone"} ↮ ${nameOf(op.platform)}`)
      out.infos.push("the solve and the write-up both stay, only the link goes")
      break
    }
    case "todo-add": {
      if (!Array.isArray(op.rows) || !op.rows.length || op.rows.length > 500) throw new Invalid("between 1 and 500 at once")
      op.rows.forEach((row, index) => {
        let read
        try {
          read = todoFields(row, {})
          if (read.status === "solved") throw new Invalid("add it first, then mark it solved")
        } catch (error) {
          return void out.rows.push({ index, state: "wrong", problems: { name: (error as Error).message } })
        }
        const match = matchOf(read, own.backlog.filter((t) => t.platform === read.platform))
        if (match && row.decision !== "add") return void out.rows.push({ index, state: "skip", why: match.why, recorded: `${match.with.name} (${match.with.status})` })
        const done = solvedAs(read.name, read.platform)
        if (done) out.warnings.push(`you may have solved “${read.name}” already, on ${nameOf(done.platform)}. “revisit” there marks it for another look`)
        own.backlog.push({ uid: newUid(), created: today, ...read })
        out.added.push(`${read.name}${read.platform ? ` · ${nameOf(read.platform)}` : ""}`)
        out.rows.push({ index, state: "new" })
      })
      settleRows()
      break
    }
    case "todo-edit": {
      const todo = todoOf(op.uid)
      const next = todoFields(op.fields ?? {}, todo)
      if (next.status === "solved" && todo.status !== "solved") throw new Invalid("use “solved it” for that, so the solve is recorded once")
      if (todo.status === "solved" && next.status !== "solved") {
        const { platform, ref } = todo.solved ?? {}
        const there = platform && ref && known(platform) && (isSynced(platform) ? synced[platform].some((e) => keyOf(e) === ref) : itemsOf(platform).some((i) => refOf(i) === ref))
        if (there) throw new Invalid(`its solve is counted on ${nameOf(platform)}. mark it as revisit, or remove the solve there first`)
      }
      const { solved } = todo
      own.backlog[own.backlog.indexOf(todo)] = { uid: todo.uid, created: todo.created, ...next, ...(next.status === "solved" && solved && { solved }) }
      out.changed.push({ before: `${todo.name} · ${todo.status}`, after: `${next.name} · ${next.status}` })
      break
    }
    case "todo-remove": {
      const doomed = own.backlog.filter((t) => op.uids?.includes(t.uid))
      if (!doomed.length) throw new Invalid("select something first")
      own.backlog = own.backlog.filter((t) => !doomed.includes(t))
      out.removed.push(...doomed.map((t) => t.name))
      if (doomed.some((t) => t.status === "solved")) out.infos.push("solves that were recorded stay recorded")
      break
    }
    case "todo-solve": {
      const todo = todoOf(op.uid)
      if (todo.status === "solved") throw new Invalid("this one is solved already")
      const id = op.platform || todo.platform
      if (!id) throw new Invalid("choose the platform it is from, so it can be counted there")
      must(id)
      let ref: string | undefined
      if (isSynced(id)) {
        const items = distinct(synced[id]).map((e) => ({ ...syncedItem(id, e), ref: keyOf(e) }))
        const match = matchOf(todo, items)
        if (match && match.kind === "alike" && !op.decision) out.rows.push({ index: 0, state: "decide", ask: "same", why: match.why, recorded: says(match.with) })
        else if (match && op.decision !== "add") {
          ref = match.with.ref
          out.rows.push({ index: 0, state: "skip", why: match.why, recorded: says(match.with) })
          const kept = clean({ url: todo.url, tags: todo.tags, notes: todo.notes, ...own.about[ref] })
          if (Object.keys(kept).length) own.about[ref] = kept
          out.infos.push("the sync already counted it, so your total stays the same")
        } else out.infos.push(`${nameOf(id)} is synced: it counts once a sync brings it. nothing is added by hand, so it cannot count twice`)
      } else {
        const row: Row = { ...rowOf({ ...todo, category: op.category ?? todo.category ?? "" }), day: op.day ?? "", time: op.time ?? "", difficulty: op.difficulty ?? todo.difficulty ?? "" }
        // the record is the same thing as this one, so it keeps its id
        const uid = Object.values(state.lists).flat().some((i) => i.uid === todo.uid) ? undefined : todo.uid
        const [item] = add(id, [{ row, notes: todo.notes, decision: op.decision, covered: op.covered }], "backlog", undefined, uid)
        if (item) {
          item.uid ??= newUid()
          item.notes ??= todo.notes
          if (todo.revisit) item.revisit = true
          Object.assign(item, clean({ url: item.url ?? todo.url, tags: item.tags ?? todo.tags }))
          // notes captured while solving already name this solve, so both are one
          if (writeups.some((w) => w.uid === `practice:${item.uid}`)) item.linked = true
          if (item.notes === undefined) delete item.notes
          ref = item.uid
        }
        if (!op.day) out.infos.push("no date, so it counts but is not on the calendar")
      }
      settleRows()
      const wrong = out.rows.find((r) => r.state === "wrong")
      if (wrong) out.errors.splice(0, 1, Object.entries(wrong.problems ?? {}).map(([key, why]) => `${key === "day" ? "date" : key}: ${why}`).join("; "))
      own.backlog[own.backlog.indexOf(todo)] = { ...todo, platform: id, status: "solved", solved: { platform: id, ...(ref && { ref }) } }
      out.changed.push({ before: `${todo.name} · ${todo.status}`, after: `${todo.name} · solved` })
      break
    }
    case "restore": {
      const store = createStore(root)
      const files = Object.entries(op.files ?? {})
      if (!files.length) throw new Invalid("choose a version")
      for (const [path, version] of files) {
        if (!KEPT.includes(path) || (version !== "" && !store.snapshots(path).includes(version))) throw new Invalid("that version is not there any more")
        const old = version === "" ? undefined : JSON.parse(store.readSnapshot(path, version).toString("utf8"))
        const sync = SYNCED.find((p) => syncedPath(p) === path)
        if (sync) synced[sync] = parseEntries(old ?? [])
        else if (path === MANUAL) {
          changes.set(MANUAL, old ? json(parseEntries(old)) : null)
          out.infos.push("what you logged by hand goes back too")
        }
        else if (path === OWN) state.own = shape(old ?? {})
        else state.lists[LISTED.find((p) => listPath(p) === path)!] = (old as Item[]) ?? []
      }
      const flat = (s: State) => new Map([...LISTED.flatMap((p) => s.lists[p].map((i) => [p, i] as const)), ...Object.entries(s.own.platforms).flatMap(([p, x]) => (x.items ?? []).map((i) => [p, i] as const))].map(([p, i]) => [`${p}/${i.uid ?? solveKey(i.name, i.category)}`, i]))
      const [was, will] = [flat(before), flat(state)]
      const byName = (m: Map<string, Item>, key: string, i: Item) => m.get(key) ?? [...m].find(([k, x]) => k.split("/")[0] === key.split("/")[0] && solveKey(x.name, x.category) === solveKey(i.name, i.category))?.[1]
      for (const [key, i] of will) {
        const old = byName(was, key, i)
        if (!old) out.added.push(says(i))
        else if (!same(rowOf(old), rowOf(i))) out.changed.push({ before: says(old), after: says(i) })
      }
      for (const [key, i] of was) if (!byName(will, key, i)) out.removed.push(says(i))
      for (const p of SYNCED) {
        const [had, has] = [syncedBefore[p], synced[p]].map((list) => new Map(list.map((e) => [e.id, e])))
        const line = (e: Entry) => says(syncedItem(p, e))
        for (const [id, e] of has) if (!had.has(id)) out.added.push(line(e)); else if (!same(had.get(id), e)) out.changed.push({ before: line(had.get(id)!), after: line(e) })
        for (const [id, e] of had) if (!has.has(id)) out.removed.push(line(e))
        if (!same(syncedBefore[p], synced[p])) out.infos.push(`the next check of ${BUILT[p].name} finds what goes away here again`)
      }
      const [had, has] = [before.own.backlog.length, state.own.backlog.length]
      if (had !== has) out.infos.push(`backlog: ${had} → ${has}`)
      out.infos.push("the lists as they are now stay in the earlier versions. drafts are not touched")
      break
    }
    default:
      throw new Invalid("unknown change")
  }

  /* the files */

  const customs = (s: State) => Object.keys(s.own.platforms).filter((id) => s.own.platforms[id].custom)
  for (const id of customs(state)) {
    const now_ = state.own.platforms[id]
    const { updated, ...was } = before.own.platforms[id] ?? {}
    const { updated: _, ...is } = now_
    if (op.type !== "restore" && !same(was, is)) now_.updated = today
  }
  const store = createStore(root)
  try {
    for (const p of LISTED) {
      const [was, is] = [before.lists[p], state.lists[p]]
      if (!same(was, is)) changes.set(listPath(p), json(is))
      if (same(was, is) && before.own.platforms[p]?.total === state.own.platforms[p]?.total) continue
      const stats = statsOf(state, p)
      const published = publishedOf(root, p)
      const short = published > statsOf(before, p).total
      if (short && stats.total < published) {
        out.errors.push(`your private list of ${BUILT[p].name} has fewer solves than the ${published} on the website. bring it back from a backup first, or write down the platform's own total`)
        continue
      }
      const [counts, days] = [`data/solved/${p}.json`, daysPath(p)]
      if (stats.total) changes.set(counts, json(stats))
      else if (store.hash(counts) !== null) changes.set(counts, null)
      if (stats.total || store.hash(days) !== null) changes.set(days, json(parseEntries(calendarEntries(p, is, live))))
      const heatmap = p === "picoctf" ? parseEntries(readFile(root, "data/activity/picoctf.json", [])) : []
      const known = new Set(datesToCheck(calendarEntries(p, was), heatmap).map((d) => `${d.day} ${d.dated}`))
      for (const d of datesToCheck(calendarEntries(p, is), heatmap)) if (!known.has(`${d.day} ${d.dated}`)) out.warnings.push(`${d.day}: ${d.dated} dated here, but picoctf's own heatmap shows ${d.shown}. is the date one off?`)
    }
  } catch (error) {
    if (error instanceof Invalid || error instanceof Conflict) throw error
    throw new Invalid(`a list has something studio does not understand: ${(error as Error).message}`)
  }
  if (!same(before.own, state.own)) {
    changes.set(OWN, json(state.own))
    const shown = customs(state).filter((id) => !state.own.platforms[id].archive && state.own.platforms[id].public && statsOf(state, id).total > 0)
    const archived = publicArchive(state.own, live)
    const rows = shown.map((id): OwnPlatform => {
      const { total, categories } = statsOf(state, id)
      return { name: state.own.platforms[id].name!, icon: state.own.platforms[id].icon ?? "misc", total, categories }
    })
    rows.push(...archived.rows)
    const days = [...shown.flatMap((id) => ownDays(id, state.own.platforms[id].items ?? [], live)), ...archived.days]
    // nothing public: no file at all, so an unused platform leaves no trace
    for (const [path, list] of [[PUBLIC_OWN, rows], [OWN_DAYS, parseEntries(days)]] as const) {
      if (list.length) changes.set(path, json(list))
      else if (store.hash(path) !== null) changes.set(path, null)
    }
  }

  for (const p of SYNCED) {
    const next = withArticles(synced[p], state.own.about, live)
    if (!same(next, syncedBefore[p])) changes.set(syncedPath(p), json(parseEntries(next)))
    const [was, is] = [syncedBefore[p], next].map((list) => distinct(list).length)
    if (was !== is) out.platforms.push({ name: BUILT[p].name, before: was, after: is, public: true })
  }

  for (const id of [...LISTED, ...new Set([...customs(before), ...customs(state)])]) {
    const [was, is] = [statsOf(before, id).total, statsOf(state, id).total]
    if (was !== is) out.platforms.push({ name: (state.own.platforms[id] ?? before.own.platforms[id])?.name ?? BUILT[id as SolvedPlatform]?.name ?? id, before: was, after: is, public: isListed(id) || Boolean(state.own.platforms[id]?.public) })
  }
  out.kept = [keptSolves(before.own), keptSolves(state.own)]
  const had = keptDays(before.own)
  // what is left after taking away what was there already
  out.keptDays = keptDays(state.own).filter((day) => { const at = had.indexOf(day); if (at >= 0) had.splice(at, 1); return at < 0 })
  const listed = changes.get(PRIVATE_LIST)
  const events = ctfEvents(root).length
  out.played = [events, listed ? (JSON.parse(listed.toString("utf8")) as unknown[]).length : events]
  const files = measure(root, changes, now, out)
  if (!files.length && !out.errors.length) out.infos.push("nothing changes")
  // new records get a fresh id each time this is worked out, so the files' new contents are not part of it
  const token = sha256(JSON.stringify([op, base, files.map((f) => [f.path, f.before]), out]))
  return { preview: out, token, files, changes, opened, linked, empty: !files.length }
}

/* writing */

export const journalOf = (root: string) => createJournal<{ what: string }>(root, "practice")
export type Where = { root: string; backupDir: string; now: Date; onWrite?: (path?: string) => void }
export type Work = { preview: { errors: string[] }; token: string; files: JournalOp[]; changes: Changes; empty: boolean }

/** works it out once more, and writes it whole or not at all. a sync is written the same way */
export function write({ root, backupDir, now, onWrite }: Where, what: string, token: string, plan: () => Work, kept: readonly string[] = KEPT): { undo?: Record<string, string>; change?: string } {
  const journals = journalOf(root)
  if (journals.pending()) throw new Conflict("an earlier save was interrupted. finish it or undo it first")
  requireQuiet(root, "practice")
  if (pendingRecovery(root)) throw new Conflict("a restore was interrupted. finish or undo that first, on the dashboard")
  const work = plan()
  if (work.token !== token) throw new Conflict("something changed since you looked at this. look at it again")
  if (work.preview.errors.length) throw new Invalid(work.preview.errors.join("; "))
  if (work.empty) return {}
  requireIgnored(root, [".studio/", ...work.files.map((f) => f.path)])

  createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-practice", now })
  const store = createStore(root)
  const undo: Record<string, string> = {}
  for (const { path, before } of work.files) {
    const mine = kept.includes(path)
    if (!mine && !path.startsWith("drafts/")) continue
    if (before === null) {
      if (mine) undo[path] = ""
      continue
    }
    store.snapshot(path, now)
    if (mine) undo[path] = store.snapshots(path).find((name) => name.split(".")[0].endsWith(`-${before.slice(0, 12)}`))!
  }

  // a link lives in the article too, and a move in two lists: taking back one list would leave half of it
  const whole = work.files.every((f) => !(f.path.startsWith("drafts/") || f.path.startsWith(`${PUBLISHED}/`) || (f.path === PRIVATE_LIST && !kept.includes(f.path))))
  const receipt = whole ? undefined : keepForUndo(root, "practice", what, work.files, now)
  const journal = journals.start(work.files, work.changes, { what }, now)
  try {
    const skipped = journals.apply(journal, "after", onWrite)
    if (skipped.length) throw new Error(`${skipped.join(", ")} changed in the meantime`)
  } catch (error) {
    journals.apply(journal, "before")
    journals.clear()
    receipt?.drop()
    throw error
  }
  journals.clear()
  if (receipt) return { change: receipt.id }
  return Object.keys(undo).length > 0 ? { undo } : {}
}

export function savePractice({ op, base, token, ...where }: Where & { op: Op; base: string; token: string }) {
  let opened = ""
  const { undo, change } = write(where, op.type, token, () => {
    const work = planPractice(where.root, op, base, where.now)
    opened = work.opened
    return work
  })
  return { base: baseOf(where.root), opened, undo, change }
}

export function recoverPractice(root: string, direction: "finish" | "undo") {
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

/* what the pages show. private: it never leaves this computer */

/** when a file was last written, and nothing of what is in it */
const written = (root: string, path: string) => {
  const at = join(root, path)
  return existsSync(at) ? statSync(at).mtime.toISOString() : undefined
}
/** when you were last up to date with a platform, here or in the terminal */
export function lastSync(root: string, id: string) {
  const raw = join(root, PRIVATE, "raw")
  const files = id === "picoctf" ? [`${PRIVATE}/exports/picoctf.json`]
    : isSynced(id) && existsSync(raw) ? readdirSync(raw).filter((f) => f.startsWith(id) && f.endsWith(".json")).map((f) => `${PRIVATE}/raw/${f}`) : []
  return [readSync(root).platforms[id]?.success, ...files.map((f) => written(root, f))].filter(Boolean).sort().at(-1)
}

export function practiceOf(root: string, now: Date) {
  const state = readState(root)
  const { own } = state
  const synced = readSynced(root)
  const writeups = listWriteups(root)
  const accounts = readFile<Record<string, { username?: string }>>(root, `${PRIVATE}/accounts.json`, {})
  const store = createStore(root)
  const linkedIds = new Set<string>()
  const docFor = (uid: string | undefined, path: string | undefined) => {
    const doc = writeups.find((w) => uid && w.uid === uid) ?? writeups.find((w) => w.id === path)
    if (doc) linkedIds.add(doc.id)
    return doc && { id: doc.id, title: doc.title, status: doc.status }
  }
  const dates = (path: string) => {
    const list = parseEntries(readFile(root, path, []))
    return { count: list.reduce((n, e) => n + e.count, 0), days: new Set(list.map((e) => e.day)).size }
  }

  const view = (id: string) => {
    const mine = own.platforms[id] ?? {}
    const built = isBuilt(id) ? BUILT[id] : undefined
    const items = isSynced(id)
      ? distinct(synced[id]).map((e) => ({ ...syncedItem(id, e), ...own.about[keyOf(e)], ref: keyOf(e), named: Boolean(e.title), writeup: docFor(e.uid, own.about[keyOf(e)]?.writeup) }))
      : (isListed(id) ? state.lists[id] : (mine.items ?? [])).map(({ uid, writeup, linked: _, ...i }) => ({
          // only the fields this page knows: an older list may hold more
          name: i.name, category: i.category, difficulty: i.difficulty, day: i.day, time: i.time, url: i.url, tags: i.tags, notes: i.notes, revisit: i.revisit, extra: i.extra, from: i.from,
          also: i.also, points: i.points, author: i.author, repo: i.repo,
          ref: refOf({ ...i, uid }), named: true, writeup: docFor(uid && `practice:${uid}`, writeup),
        }))
    const total = isSynced(id) ? items.length : statsOf(state, id).total
    const published = isListed(id) ? publishedOf(root, id) : 0
    const dated = items.filter((i) => i.day).length
    const heat = id === "picoctf" ? dates("data/activity/picoctf.json") : undefined
    const days = new Set(items.flatMap((i) => i.day ?? [])).size
    const method = isSynced(id) ? "synced" : mine.total !== undefined ? "aggregate" : (mine.method ?? "individual")
    return {
      id,
      name: mine.name ?? built?.name ?? id,
      icon: mine.icon ?? built?.icon ?? "misc",
      kind: isSynced(id) ? "synced" : isListed(id) ? "listed" : "own",
      method,
      url: mine.url ?? built?.url,
      profile: mine.profile,
      username: mine.username ?? (accounts[id]?.username || undefined),
      notes: mine.notes,
      public: Boolean(built) || Boolean(mine.public),
      archive: mine.archive,
      total,
      own: mine.total,
      listed: items.length,
      dated,
      /** different days among those */
      days,
      heat: heat?.count ? heat : undefined,
      levels: isListed(id) ? LEVELS[id] : undefined,
      lost: published > total ? published : undefined,
      updated: isSynced(id) ? undefined : isListed(id) ? written(root, listPath(id)) : mine.updated,
      synced: lastSync(root, id),
      source: isSynced(id) ? `data/activity/${id}.json` : isListed(id) ? listPath(id) : OWN,
      items,
    }
  }
  const ids = [...SYNCED, ...LISTED, ...Object.keys(own.platforms).filter((id) => own.platforms[id].custom)]
  const platforms = ids.map(view)
  return {
    base: baseOf(root),
    today: dayIn(now),
    pending: journalOf(root).pending() !== null,
    platforms: platforms.filter((p) => p.total > 0 || p.lost || p.kind === "own" || own.platforms[p.id]?.added),
    /** the website knows these, and there is nothing in them. they are only offered, never shown */
    unused: platforms.filter((p) => p.kind === "listed" && !p.total && !p.lost && !own.platforms[p.id]?.added).map((p) => ({ id: p.id, name: p.name })),
    backlog: own.backlog.map((t) => {
      const at = t.solved?.platform ? platforms.find((p) => p.id === t.solved!.platform) : undefined
      const record = at?.items.find((i) => (t.solved!.ref ? i.ref === t.solved!.ref : matchOf(t, [i])?.kind))
      return { ...t, state: t.status !== "solved" ? undefined : record ? "counted" : t.solved && !t.solved.ref ? "waiting" : "gone" }
    }),
    writeups: writeups.filter((w) => !w.uid && !linkedIds.has(w.id)).map((w) => ({ id: w.id, title: w.title, status: w.status, group: w.group.name })),
    versions: KEPT.flatMap((path) => store.snapshots(path).slice(0, 15).flatMap((version) => {
      const at = version.match(/^(\d{4}-\d\d-\d\dT\d\d)(\d\d)(\d\d)(\d{3})Z/)
      const id = LISTED.find((p) => listPath(p) === path) ?? SYNCED.find((p) => syncedPath(p) === path)
      return at ? [{ path, version, at: `${at[1]}:${at[2]}:${at[3]}.${at[4]}Z`, name: id ? BUILT[id].name : path === MANUAL ? "what you logged by hand" : "your platforms, notes and backlog" }] : []
    })).sort((a, b) => b.at.localeCompare(a.at)),
  }
}
