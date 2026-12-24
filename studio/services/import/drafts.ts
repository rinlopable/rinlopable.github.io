/*
  From chosen sections to private drafts. A review says exactly what would be
  written, and only that review can be confirmed. Files are only ever added: an
  address that is taken stops everything before the first write.

  Solves you chose to record are part of the same batch: one journal holds the old
  and the new version of every file before the first one is written. If a write
  fails, everything goes back. If studio is stopped in the middle, the journal is
  still there and you choose: finish, or undo. A file you changed in the meantime
  is left alone either way.
*/
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Conflict, createStore, sha256, writeAtomic } from "../../server/store"
import { createBackup, Invalid, pendingRecovery, requireIgnored, resolveBackupDir } from "../backup"
import { checkArticle } from "../checks"
import { joinDocument, patchFrontmatter, splitDocument } from "../frontmatter"
import { type Changes, createJournal, requireQuiet } from "../journal"
import { emptyRow, rowOf } from "../practice/rows"
import { baseOf, type ImportSolve, type Item, planPractice } from "../practice/service"
import { measure } from "../preview"
import { privateNames } from "../publish"
import { keepForUndo } from "../undo"
import { eventChoices, listWriteups, META, newSlug, solveList, taken, writable } from "../writeups"
import { dateWarnings, detailsOf, type Details, eventFor, type Field, FIELDS, fieldWarnings, isShared, type Origin, privatePeople, valuesOf } from "./metadata"
import { type Recorded, recordPlan, uidFor } from "./record"
import { fieldError, folderOf, readDocument, readSession, readWork } from "./sessions"
import { type Document, HELD_NOTE, isHeld, pagesOf, picturesIn, pieceMap, replacePictures, type Section, slugOf, warningsOf, type Warning, withoutNumber, type Work, words } from "./sections"

export type LookAlike = { id: string; title: string; status: string; why: string; key?: string; blocking: boolean }
export type Plan = {
  section: string
  id: string
  path: string
  title: string
  event: { slug: string; name: string; isNew: boolean; origin: Origin; competition?: string }
  meta: Record<string, unknown>
  /** where each detail came from */
  origins: Partial<Record<Field, Origin>>
  solve?: { uid: string; name: string }
  pages?: [number, number]
  words: number
  pictures: { name: string; as: string }[]
  held: string[]
  warnings: Warning[]
  duplicates: LookAlike[]
  errors: string[]
  /** what happens with your solves. filled in by the review */
  record?: Recorded
}

type File = { path: string; data: string | Uint8Array }

const TAKEN = { address: "there is already a write-up at this address", batch: "two chosen sections would get this address" }

export function personal(section: Section, names: string[], meta: Record<string, unknown>): Warning[] {
  return checkArticle({ meta, body: section.text, has: () => true, assets: [], published: new Set(), draftTitles: [], privateNames: names })
    .filter((c) => c.personal)
    .map((c) => {
      const at = c.line ? section.text.split("\n").slice(0, c.line - 1).join("\n").length + (c.line > 1 ? 1 : 0) : undefined
      return { key: `personal|${c.message}`, kind: "personal", message: c.message, at }
    })
}

/** everything the desk shows next to a section, that needs the project to know */
export function inspect(root: string, id: string) {
  const work = readWork(root, id)
  const context = contextOf(root, work, readDocument(root, id))
  return Object.fromEntries(work.sections.map((s) => [s.id, { personal: personal(s, context.namesOf(eventOf(s, context).slug), valuesOf(s, context.detailsFor(s))), duplicates: lookAlikes(s, work, context) }]))
}

function contextOf(root: string, work: Work, doc: Document) {
  const names = new Map<string, string[]>()
  const solves = solveList(root)
  const people = privatePeople(doc)
  const solveOf = (section: Section) => (section.solve ? solves.find((s) => s.uid === section.solve) : undefined)
  return {
    root, work, doc, solves, solveOf,
    writeups: listWriteups(root),
    events: eventChoices(root),
    // team names, account names, and whoever the document says wrote or solved something
    namesOf: (event: string) => names.get(event) ?? names.set(event, [...new Set([...privateNames(root, event), ...people])]).get(event)!,
    detailsFor: (section: Section): Details => detailsOf(section, work, doc, solveOf(section)),
  }
}
type Context = ReturnType<typeof contextOf>

function eventOf(section: Section, { events, work, doc, solveOf }: Context) {
  const { slug, name, origin } = eventFor(section, work, doc, events, solveOf(section))
  const known = events.find((e) => e.slug === slug)
  return { slug, name: known?.name ?? name, isNew: !known?.hasFolder, origin, ...(known?.competition && { competition: known.competition }) }
}

const addressOf = (section: Section, context: Context) => `${eventOf(section, context).slug}/${section.slug.trim() || slugOf(section.title)}`

/** write-ups this section may already be */
function lookAlikes(section: Section, work: Work, context: Context): LookAlike[] {
  const { writeups, solves, root } = context
  const event = eventOf(section, context).slug
  const id = addressOf(section, context)
  const name = slugOf(withoutNumber(section.title))
  const found: LookAlike[] = []
  const add = (w: { id: string; title: string; status: string }, why: string, blocking: boolean) => {
    const key = `${section.id}|${w.id}`
    if (!found.some((f) => f.id === w.id) && (blocking || !work.distinct.includes(key))) found.push({ id: w.id, title: w.title, status: w.status, why, blocking, ...(!blocking && { key }) })
  }
  const at = writeups.find((w) => w.id === id)
  if (at) add(at, TAKEN.address, true)
  else if (event && taken(root, id)) found.push({ id, title: id, status: "draft", why: "there are files at this address", blocking: true })
  const linked = section.solve && solves.find((s) => s.uid === section.solve)?.writeup
  const theirs = linked && writeups.find((w) => w.id === linked)
  if (theirs) add(theirs, "this solve already has a write-up", true)
  if (name) {
    for (const w of writeups) {
      if (slugOf(withoutNumber(w.title)) !== name && w.id.split("/").slice(1).join("/") !== name) continue
      add(w, w.group.slug === event ? "same name, same event" : `same name, in ${w.group.name}`, false)
    }
    for (const s of solves) {
      const w = s.eventSlug === event && slugOf(s.name) === name && s.writeup ? writeups.find((x) => x.id === s.writeup) : undefined
      if (w) add(w, "your solve with this name already has a write-up", false)
    }
  }
  return found
}

/** the same for every new event: what it is, its name, and its first day when you gave one */
const eventFile = (event: { slug: string; name: string }, work: Work, practice = false) =>
  `${patchFrontmatter(`kind: ${work.defaults.archive || practice ? "platform" : "competition"}`, { name: event.name, ...(work.defaults.start && isShared(event, work) && { start: work.defaults.start }) })}\n`

function prepare(section: Section, work: Work, doc: Document, folder: string, context: Context, newSolve?: string): { plan: Plan; files: File[] } {
  const of = pieceMap(doc)
  const event = eventOf(section, context)
  const id = addressOf(section, context)
  const slug = id.slice(event.slug.length + 1)
  const errors: string[] = []
  const details = context.detailsFor(section)
  const values = valuesOf(section, details)
  if (!section.title.trim()) errors.push("it needs a title")
  if (!event.slug) errors.push("choose an event")
  else if (event.isNew && !newSlug.test(event.slug)) errors.push("the event name cannot become an address")
  else if (event.isNew && !event.name) errors.push("choose an event")
  if (!newSlug.test(slug)) errors.push("the address needs lowercase letters, numbers and dashes")
  if (!values.category) errors.push("choose a category")
  for (const key of META) {
    if (key === "title" || (key === "category" && !values.category)) continue
    const error = fieldError(key, values[key])
    if (error) errors.push(error)
  }
  if (!section.text.trim()) errors.push("there is no text in it")

  // only the pictures this text shows, and never one that is still held back
  const held: string[] = []
  const pictures: Plan["pictures"] = []
  const names = new Map<string, string>()
  const take = (name: string) => {
    if (names.has(name)) return
    const file = work.replaced[name] ?? name
    // a markdown file's pictures keep the names they had
    const stem = doc.kind === "markdown" ? name.slice(0, name.lastIndexOf(".")) : `picture-${String(names.size + 1).padStart(2, "0")}`
    const as = `${stem}${file.slice(file.lastIndexOf("."))}`
    names.set(name, as)
    pictures.push({ name, as })
  }
  for (const p of picturesIn(section.text)) {
    const picture = doc.pictures.find((x) => x.name === p.name)
    if (!picture) errors.push(`there is no picture called ${p.name}`)
    else if (picture.missing && !work.replaced[p.name]) errors.push(`the picture ${picture.missing} is missing. choose it, or take it out of the text`)
    else if (isHeld(p.name, doc, work)) held.push(p.name)
    else if (work.replaced[p.name] && !existsSync(join(folder, "pictures", work.replaced[p.name]))) errors.push(`your picture in place of ${p.name} is gone. choose it again`)
    else take(p.name)
  }
  const body = replacePictures(section.text, (all, name) => (held.includes(name) ? HELD_NOTE : names.has(name) ? all.replace(`./assets/${name}`, `./assets/${names.get(name)}`) : all))

  const meta: Record<string, unknown> = { ...values }
  if (typeof meta.cover === "string") {
    const name = meta.cover.replace("./assets/", "")
    const picture = doc.pictures.find((x) => x.name === name)
    if (!picture) errors.push("the cover is not a picture of this document")
    else if (picture.missing && !work.replaced[name]) errors.push(`the cover ${picture.missing} is missing. choose it, or empty the cover`)
    else if (isHeld(name, doc, work)) errors.push("the cover is a picture that is still held back")
    else {
      take(name)
      meta.cover = `./assets/${names.get(name)}`
    }
  }

  const solve = section.solve ? context.solves.find((s) => s.uid === section.solve) : undefined
  if (section.solve && !solve) errors.push("the linked solve is not in your list any more")
  const checked = new Set(work.checked)
  const plan: Plan = {
    section: section.id, id, path: `drafts/${id}/index.md`, title: section.title.trim(), event, meta,
    ...(solve && { solve: { uid: solve.uid, name: solve.name } }),
    origins: Object.fromEntries(FIELDS.flatMap((f) => (details[f].value === undefined ? [] : [[f, details[f].origin]]))),
    pages: pagesOf(section, of, doc), words: words(body), pictures, held,
    warnings: [...fieldWarnings(details), ...dateWarnings(section, work, doc, details, event, context.events), ...warningsOf(section, doc, work, of), ...personal(section, context.namesOf(event.slug), values)].filter((w) => !checked.has(w.key)),
    duplicates: lookAlikes(section, work, context), errors,
  }
  if (errors.length) return { plan, files: [] }

  const order = ["category", "also", "solved", "solvedTime", "written", "challengeAuthor", "difficulty", "points", "tags", "description", "cover", "coverAlt"]
  let head = "draft: true"
  const fields: Record<string, unknown> = { title: plan.title }
  for (const key of order) if (meta[key] !== undefined) fields[key] = meta[key]
  if (solve || newSolve) fields.uid = `solve:${solve?.uid ?? newSolve}`
  // said in the setup: solved afterwards. such a draft never counts as taking part
  else if (work.defaults.archive || section.solveKind === "practice" || section.solveKind === "archive") fields.archive = true
  head = patchFrontmatter(head, fields)
  const [draft, ...rest] = head.split("\n")
  return {
    plan,
    files: [
      ...pictures.map(({ name, as }) => ({ path: `drafts/${id}/assets/${as}`, data: new Uint8Array(readFileSync(join(folder, "pictures", work.replaced[name] ?? name))) })),
      // the text goes last: until it is there, nothing shows up as a draft
      { path: `drafts/${id}/index.md`, data: `---\n${[...rest, draft].join("\n")}\n---\n\n${body.replace(/^(?:[ \t]*\n)+/, "").replace(/\n+$/, "")}\n` },
    ],
  }
}

export function review(root: string, id: string, now = new Date()) {
  const session = readSession(root, id)
  if (session.phase !== "ready") throw new Invalid("this document has not been read yet")
  const doc = readDocument(root, id)
  const work = readWork(root, id)
  const context = contextOf(root, work, doc)
  const of = pieceMap(doc)
  const chosen = work.sections.filter((s) => s.chosen)
  const used = new Set(context.solves.map((s) => s.uid))
  // a solve you record gets its id here, so its draft can name it
  const uids = chosen.map((s) => (s.record && !s.solve ? uidFor(id, s.id, used) : undefined))
  const competing = (s: Section) => s.record === "new" || s.record === "other"
  const made = chosen.map((s, i) => prepare(s, work, doc, folderOf(root, id), context, competing(s) ? uids[i] : undefined))
  for (const { plan } of made) {
    if (made.filter((m) => m.plan.id === plan.id).length > 1) plan.errors.push(TAKEN.batch)
  }
  const files: File[] = []
  for (const { plan } of made) {
    const path = `drafts/${plan.event.slug}/event.yaml`
    // one event file for all of them, and only when there is none anywhere
    if (plan.event.isNew && !plan.errors.length && !files.some((f) => f.path === path)) {
      files.push({ path, data: eventFile(plan.event, work, chosen.filter((s, i) => made[i].plan.event.slug === plan.event.slug).every((s) => s.record === "practice" || s.solveKind === "practice" || s.solveKind === "note")) })
    }
  }
  files.push(...made.flatMap((m) => m.files))
  const drafts = made.map((m) => m.plan)
  const solves = recordPlan(root, made.map(({ plan }, i) => ({ section: chosen[i], uid: uids[i], title: plan.title, event: plan.event, meta: plan.meta })), work, now)
  drafts.forEach((d, i) => (d.record = solves.found[i]))
  const practice = practicePlan(root, chosen, uids, drafts, files, work, now)
  if (practice) {
    const { preview } = practice
    const both = solves.preview
    both.errors.push(...preview.errors)
    both.warnings.push(...preview.warnings)
    both.infos.push(...preview.infos)
    both.added.push(...preview.added)
    both.changed.push(...preview.changed)
    both.links.push(...preview.links)
    const changes: Changes = new Map([...solves.changes, ...practice.changes])
    // both halves together, so the numbers are what you get after saving everything
    solves.files = measure(root, changes, now, both)
    solves.changes = changes
    Object.assign(both, { kept: preview.kept, keptDays: preview.keptDays, platforms: preview.platforms, played: preview.played })
  }
  solves.preview.files.push(...files.map((f) => ({ path: f.path, change: "add" as const, public: false })))
  const ready = drafts.length > 0 && drafts.every((d) => !d.errors.length && !d.duplicates.length && !d.record?.problem) && !solves.preview.errors.length
  return {
    files,
    solves,
    review: {
      name: session.name,
      drafts,
      /** the same preview the competitions page shows */
      solves: solves.preview,
      excluded: work.sections.filter((s) => !s.chosen).map((s) => ({ id: s.id, title: s.title, looks: s.looks, pages: pagesOf(s, of, doc), made: s.made })),
      ready,
      open: drafts.reduce((n, d) => n + d.warnings.length, 0),
    },
    // what you confirm is what gets written, down to the byte
    token: sha256(JSON.stringify([files.map((f) => [f.path, sha256(f.data)]), drafts, solves.files.map((f) => [f.path, f.before]), solves.files.length ? [solves.base, solves.preview] : 0])),
  }
}

/** the practice and archive solves of this import, and the id each draft then names */
function practicePlan(root: string, chosen: Section[], uids: (string | undefined)[], drafts: Plan[], files: File[], work: Work, now: Date) {
  const mine = chosen.flatMap((section, i) => {
    const kind = section.solve ? undefined : section.record === "link" ? "link" : section.record === "practice" || section.record === "archive" ? section.record : undefined
    return kind ? [{ section, kind: kind as ImportSolve["kind"], plan: drafts[i], uid: uids[i]! }] : []
  })
  if (!mine.length) return
  const items: ImportSolve[] = mine.map(({ section, kind, plan, uid }): ImportSolve => {
    const { meta, event } = plan
    const text = (key: string) => (typeof meta[key] === "string" || typeof meta[key] === "number" ? String(meta[key]) : "")
    const day = text("solved")
    const [platform, ref] = kind === "link" ? [(section.to ?? "").split("/")[0], (section.to ?? "").slice((section.to ?? "").indexOf("/") + 1)] : [section.to, undefined]
    // a year only when something said it: the name, or the date the event started
    const year = !/\b(19|20)\d\d\b/.test(event.name) && work.defaults.start && isShared(event, work) ? work.defaults.start.slice(0, 4) : ""
    return {
      key: section.id, uid, title: plan.title, kind, platform: platform || undefined, ref, sure: section.sure, covered: section.covered,
      event: { event: event.name, ...(year && { year }) },
      row: { ...emptyRow(), ...rowOf({ name: plan.title, category: text("category"), difficulty: text("difficulty") || undefined, day: day || undefined, time: text("solvedTime") || undefined, tags: Array.isArray(meta.tags) ? (meta.tags as string[]) : undefined } as Item) },
      ...(kind === "archive" && { more: { points: text("points"), author: text("challengeAuthor") } }),
    }
  })
  const run = (list: ImportSolve[]) => planPractice(root, { type: "import", items: list }, baseOf(root), now)
  let work_: ReturnType<typeof run>
  try {
    work_ = run(items)
  } catch (error) {
    if (!(error instanceof Invalid)) throw error
    for (const { plan } of mine) plan.record!.problem = error.message
    return
  }
  for (const row of work_.preview.rows) {
    const at = mine[row.index].plan.record!
    if (row.state === "wrong") at.problem = Object.entries(row.problems ?? {}).map(([key, why]) => `${key === "day" ? "solved date" : key}: ${why}`).join("; ")
    else if (row.state === "skip") at.problem = `you have this one already: ${row.recorded}. link it instead of adding it again`
    else if (row.state === "decide") at.problem = [row.why, row.recorded].filter(Boolean).join(": ")
  }
  for (const { section, kind, plan } of mine) {
    const uid = work_.linked.get(section.id)
    const file = files.find((f) => f.path === plan.path)
    if (!uid || !file) continue
    const parts = splitDocument(file.data as string)
    // practice and archive drafts never count as taking part, whatever folder they are in
    const counted = kind !== "link" || uid.startsWith("practice:")
    file.data = joinDocument({ ...parts, head: patchFrontmatter(parts.head, { uid, ...(counted && { archive: true }) }) })
  }
  return work_
}

/* the batch */

export type Note = { session: string; name: string; token: string; keep: boolean; drafts: { id: string; title: string; section: string }[]; solves: number; competition: string }

const journalOf = (root: string) => createJournal<Note>(root, "import")
export const pendingImport = (root: string) => {
  const pending = journalOf(root).pending() as (NonNullable<ReturnType<ReturnType<typeof journalOf>["pending"]>> & { files?: { path: string; hash: string }[] }) | null
  // written by an older studio: it only names what was added, which is enough to undo it
  return pending && !pending.ops ? { ...pending, ops: (pending.files ?? []).map(({ path, hash }) => ({ path, before: null, after: hash })) } : pending
}

type Create = { token: string; keep?: boolean; now: Date; backupDir?: string; onFile?: (path: string) => void }

/** the drafts, and the solves you chose to record with them: all of it, or nothing */
export function createDrafts(root: string, id: string, { token, keep = false, now, backupDir, onFile }: Create) {
  if (pendingImport(root)) throw new Conflict("an earlier import was interrupted. finish or undo it first")
  const { review: plan, files, solves, token: fresh } = review(root, id, now)
  if (fresh !== token) throw new Conflict("something changed since you reviewed this. look at it once more")
  if (!plan.ready) throw new Invalid("some drafts still need something from you")
  const store = createStore(root)
  for (const { path } of files) {
    if (store.hash(writable(root, path)) !== null) throw new Conflict(`${path} already exists. nothing was written`)
  }
  if (solves.files.length) {
    requireQuiet(root, "import")
    if (pendingRecovery(root)) throw new Conflict("a restore was interrupted. finish or undo that first, on the dashboard")
    if (!backupDir) throw new Invalid("there is no place for a backup, so no solves can be recorded")
    requireIgnored(root, [".studio/", ...solves.files.map((f) => f.path)])
    createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-competitions", now })
  }

  const changes: Changes = new Map([...solves.changes, ...files.map((f) => [f.path, Buffer.from(f.data as string)] as const)])
  const ops = [...solves.files, ...files.map((f) => ({ path: f.path, before: null, after: sha256(f.data) }))]
  const receipt = solves.files.length ? keepForUndo(root, "import", "import", ops, now) : undefined
  const journals = journalOf(root)
  const journal = journals.start(ops, changes, {
    session: id, name: plan.name, token, keep, competition: solves.competition,
    // counted from the drafts: the summary also has lines for new events, which are not solves
    solves: plan.drafts.filter((d) => ["new", "other", "practice", "archive"].includes(d.record?.choice ?? "")).length,
    drafts: plan.drafts.map((d) => ({ id: d.id, title: d.title, section: d.section })),
  }, now)
  try {
    const skipped = journals.apply(journal, "after", onFile)
    if (skipped.length) throw new Error(`${skipped.join(", ")} changed in the meantime`)
    for (const { path, after } of ops) if (store.hash(path) !== after) throw new Error(`${path} was not written correctly`)
  } catch (error) {
    const left = journals.apply(journal, "before")
    journals.clear()
    receipt?.drop()
    throw new Invalid(`${(error as Error).message}. nothing was imported${left.length ? `, but these files changed meanwhile and were left: ${left.join(", ")}` : ", and what was already written was taken out again"}`)
  }
  return { ...finish(root, journal), ...(receipt && { change: receipt.id }) }
}

function finish(root: string, journal: Note) {
  const folder = folderOf(root, journal.session)
  let leftover = false
  if (!journal.keep) {
    // the drafts are there, so a folder that is still in use is no reason to say it failed.
    // without its session.json the import is over, and the rest goes when studio starts again
    rmSync(join(folder, "session.json"), { force: true, maxRetries: 10, retryDelay: 50 })
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    } catch {
      leftover = true
    }
  } else {
    const work = readWork(root, journal.session)
    const made = new Map(journal.drafts.map((d) => [d.section, d.id]))
    const sections = work.sections.map(({ record, ...s }) => (made.has(s.id) ? { ...s, chosen: false, made: made.get(s.id) } : { ...s, ...(record && { record }) }))
    writeAtomic(join(folder, "work.json"), JSON.stringify({ ...work, sections }))
    const session = readSession(root, journal.session)
    writeAtomic(join(folder, "session.json"), JSON.stringify({ ...session, rev: session.rev + 1 }))
  }
  // last: while the journal is there, the batch is not over
  journalOf(root).clear()
  return { drafts: journal.drafts.map(({ id, title }) => ({ id, title })), kept: journal.keep, leftover, solves: journal.solves ?? 0, competition: journal.competition ?? "" }
}

/** after studio was stopped in the middle of a batch */
export function recoverImport(root: string, direction: "finish" | "undo") {
  const journal = pendingImport(root)
  if (!journal) throw new Invalid("there is nothing to recover")
  const journals = journalOf(root)
  const undo = () => {
    const left = journals.apply(journal, "before")
    journals.clear()
    return { drafts: [], kept: true, undone: true, left }
  }
  if (direction === "undo") return undo()
  if ("files" in journal) throw new Invalid("this import was started by an older studio, so it cannot be finished. undo it, and your import stays")
  const left = journals.apply(journal, "after")
  // your solve list changed since: half of it would leave numbers that do not add up
  if (left.some((path) => !path.startsWith("drafts/"))) return undo()
  return { ...finish(root, journal), undone: false, left }
}
