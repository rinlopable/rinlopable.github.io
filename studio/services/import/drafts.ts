/*
  From chosen sections to private drafts. A review says exactly what would be
  written, and only that review can be confirmed. Files are only ever added: an
  address that is taken stops everything before the first write.

  A journal names every file of the batch before the first one is written. If a
  write fails, what this batch added is taken out again. If studio is stopped in
  the middle, the journal is still there and you choose: finish, or undo. A file
  you changed in the meantime is left alone either way.
*/
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Conflict, createStore, sha256, writeAtomic } from "../../server/store"
import { Invalid } from "../backup"
import { checkArticle } from "../checks"
import { patchFrontmatter } from "../frontmatter"
import { privateNames } from "../publish"
import { eventChoices, listWriteups, META, newSlug, prune, solveList, taken, writable } from "../writeups"
import { detailsOf, type Details, eventFor, type Field, FIELDS, fieldWarnings, type Origin, privatePeople, valuesOf } from "./metadata"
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
const eventFile = (event: { slug: string; name: string }, work: Work) =>
  `${patchFrontmatter("kind: competition", { name: event.name, ...(work.defaults.start && belongs(event, work) && { start: work.defaults.start }) })}\n`
const belongs = (event: { slug: string; name: string }, { defaults }: Work) => (defaults.eventName ? slugOf(defaults.eventName) === event.slug || defaults.eventName === event.name : defaults.event === event.slug)

function prepare(section: Section, work: Work, doc: Document, folder: string, context: Context): { plan: Plan; files: File[] } {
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
    const as = `picture-${String(names.size + 1).padStart(2, "0")}${file.slice(file.lastIndexOf("."))}`
    names.set(name, as)
    pictures.push({ name, as })
  }
  for (const p of picturesIn(section.text)) {
    const picture = doc.pictures.find((x) => x.name === p.name)
    if (!picture) errors.push(`there is no picture called ${p.name}`)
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
    warnings: [...fieldWarnings(details), ...warningsOf(section, doc, work, of), ...personal(section, context.namesOf(event.slug), values)].filter((w) => !checked.has(w.key)),
    duplicates: lookAlikes(section, work, context), errors,
  }
  if (errors.length) return { plan, files: [] }

  const order = ["category", "solved", "solvedTime", "written", "challengeAuthor", "difficulty", "points", "tags", "description", "cover", "coverAlt"]
  let head = "draft: true"
  const fields: Record<string, unknown> = { title: plan.title }
  for (const key of order) if (meta[key] !== undefined) fields[key] = meta[key]
  if (solve) fields.uid = `solve:${solve.uid}`
  head = patchFrontmatter(head, fields)
  const [draft, ...rest] = head.split("\n")
  return {
    plan,
    files: [
      ...pictures.map(({ name, as }) => ({ path: `drafts/${id}/assets/${as}`, data: new Uint8Array(readFileSync(join(folder, "pictures", work.replaced[name] ?? name))) })),
      // the text goes last: until it is there, nothing shows up as a draft
      { path: `drafts/${id}/index.md`, data: `---\n${[...rest, draft].join("\n")}\n---\n\n${body.trim()}\n` },
    ],
  }
}

export function review(root: string, id: string) {
  const session = readSession(root, id)
  if (session.phase !== "ready") throw new Invalid("this document has not been read yet")
  const doc = readDocument(root, id)
  const work = readWork(root, id)
  const context = contextOf(root, work, doc)
  const of = pieceMap(doc)
  const made = work.sections.filter((s) => s.chosen).map((s) => prepare(s, work, doc, folderOf(root, id), context))
  for (const { plan } of made) {
    if (made.filter((m) => m.plan.id === plan.id).length > 1) plan.errors.push(TAKEN.batch)
  }
  const files: File[] = []
  for (const { plan } of made) {
    const path = `drafts/${plan.event.slug}/event.yaml`
    // one event file for all of them, and only when there is none anywhere
    if (plan.event.isNew && !plan.errors.length && !files.some((f) => f.path === path)) {
      files.push({ path, data: eventFile(plan.event, work) })
    }
  }
  files.push(...made.flatMap((m) => m.files))
  const drafts = made.map((m) => m.plan)
  const ready = drafts.length > 0 && drafts.every((d) => !d.errors.length && !d.duplicates.length)
  return {
    files,
    review: {
      name: session.name,
      drafts,
      excluded: work.sections.filter((s) => !s.chosen).map((s) => ({ id: s.id, title: s.title, looks: s.looks, pages: pagesOf(s, of, doc), made: s.made })),
      ready,
      open: drafts.reduce((n, d) => n + d.warnings.length, 0),
    },
    // what you confirm is what gets written, down to the byte
    token: sha256(JSON.stringify([files.map((f) => [f.path, sha256(f.data)]), drafts])),
  }
}

/* the batch */

export type Journal = { session: string; name: string; token: string; started: string; keep: boolean; drafts: { id: string; title: string; section: string }[]; files: { path: string; hash: string }[] }

const journalFile = (root: string) => join(root, ".studio", "journal", "import.json")
export const pendingImport = (root: string): Journal | null => (existsSync(journalFile(root)) ? (JSON.parse(readFileSync(journalFile(root), "utf8")) as Journal) : null)

/** takes out what this batch added. a file that changed since is yours now */
function takeOut(root: string, journal: Journal) {
  const store = createStore(root)
  const left: string[] = []
  for (const { path, hash } of [...journal.files].reverse()) {
    const now = store.hash(path)
    if (now === null) continue
    if (now === hash) store.unwrite(writable(root, path), hash)
    else left.push(path)
  }
  for (const { id } of journal.drafts) prune(root, `drafts/${id}`)
  rmSync(journalFile(root), { force: true })
  return left
}

type Create = { token: string; keep?: boolean; now: Date; onFile?: (path: string) => void }

export function createDrafts(root: string, id: string, { token, keep = false, now, onFile }: Create) {
  if (pendingImport(root)) throw new Conflict("an earlier import was interrupted. finish or undo it first")
  const { review: plan, files, token: fresh } = review(root, id)
  if (fresh !== token) throw new Conflict("something changed since you reviewed this. look at it once more")
  if (!plan.ready) throw new Invalid("some drafts still need something from you")
  const store = createStore(root)
  for (const { path } of files) {
    if (store.hash(writable(root, path)) !== null) throw new Conflict(`${path} already exists. nothing was written`)
  }
  const journal: Journal = {
    session: id, name: plan.name, token, started: now.toISOString(), keep,
    drafts: plan.drafts.map((d) => ({ id: d.id, title: d.title, section: d.section })),
    files: files.map((f) => ({ path: f.path, hash: sha256(f.data) })),
  }
  writeAtomic(journalFile(root), JSON.stringify(journal))
  try {
    for (const { path, data } of files) {
      onFile?.(path)
      store.write(path, data, { expect: null })
    }
    for (const { path, hash } of journal.files) if (store.hash(path) !== hash) throw new Error(`${path} was not written correctly`)
  } catch (error) {
    const left = takeOut(root, journal)
    throw new Invalid(`${(error as Error).message}. nothing was imported${left.length ? `, but these files changed meanwhile and were left: ${left.join(", ")}` : ", and what was already written was taken out again"}`)
  }
  return finish(root, journal)
}

function finish(root: string, journal: Journal) {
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
    const sections = work.sections.map((s) => (made.has(s.id) ? { ...s, chosen: false, made: made.get(s.id) } : s))
    writeAtomic(join(folder, "work.json"), JSON.stringify({ ...work, sections }))
    const session = readSession(root, journal.session)
    writeAtomic(join(folder, "session.json"), JSON.stringify({ ...session, rev: session.rev + 1 }))
  }
  // last: while the journal is there, the batch is not over
  rmSync(journalFile(root), { force: true })
  return { drafts: journal.drafts.map(({ id, title }) => ({ id, title })), kept: journal.keep, leftover }
}

/** after studio was stopped in the middle of a batch */
export function recoverImport(root: string, direction: "finish" | "undo") {
  const journal = pendingImport(root)
  if (!journal) throw new Invalid("there is nothing to recover")
  if (direction === "undo") return { drafts: [], kept: true, left: takeOut(root, journal) }
  let files: File[] | undefined
  try {
    files = rebuild(root, journal)
  } catch {}
  if (!files) throw new Invalid("the import behind this is gone or changed, so it cannot be finished. undo it, and your import stays")
  const store = createStore(root)
  const left: string[] = []
  for (const { path, data } of files) {
    const now = store.hash(path)
    if (now === null) store.write(writable(root, path), data, { expect: null })
    else if (now !== sha256(data)) left.push(path)
  }
  return { ...finish(root, journal), left }
}

/** the same files again, from the same import, or nothing if they would differ */
function rebuild(root: string, journal: Journal): File[] | undefined {
  const work = readWork(root, journal.session)
  const doc = readDocument(root, journal.session)
  const context = contextOf(root, work, doc)
  const events = new Set(journal.files.filter((f) => f.path.endsWith("/event.yaml")).map((f) => f.path.split("/")[1]))
  const files: File[] = []
  for (const s of work.sections.filter((x) => x.chosen)) {
    const { plan, files: own } = prepare(s, work, doc, folderOf(root, journal.session), context)
    const path = `drafts/${plan.event.slug}/event.yaml`
    if (events.has(plan.event.slug) && !files.some((f) => f.path === path)) {
      files.push({ path, data: eventFile(plan.event, work) })
    }
    files.push(...own)
  }
  const same = (a: { path: string; hash: string }[]) => JSON.stringify([...a].sort((x, y) => x.path.localeCompare(y.path)))
  return same(files.map((f) => ({ path: f.path, hash: sha256(f.data) }))) === same(journal.files) ? files : undefined
}
