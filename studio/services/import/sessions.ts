/*
  Imports in progress, so a refresh or a crash loses nothing. Each one is a folder
  in .studio/import/, which git ignores, the website build never reads and studio's
  backups leave out:

    session.json    name, size, and how far it got (markdown is ready at once)
    document.json   what the converter found
    work.json       your choices, details and edited text
    pictures/       the pictures it exported
    source.pdf      a copy of the pdf, only to show its pages. a word file is
                    removed as soon as it has been read
    pages/          the pages you looked at

  Making the drafts or discarding the import removes the folder. Copies of a
  document and its pages go after two weeks without use; what you wrote stays
  until you decide. An import that never finished reading goes after a day.
*/
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Conflict, rename, sha256, writeAtomic } from "../../server/store"
import { Invalid } from "../backup"
import { check, eventChoices, listWriteups, META, solveList } from "../writeups"
import { ask, Stopped } from "./converter"
import { dayIn } from "../../../src/lib/activity"
import { withRecovered } from "./equations"
import { certain } from "./hints"
import { IS_ZIP, unzip } from "./zip"
import { type Defaults, DEFAULTS, eventCalled, withoutTags, ZONES } from "./metadata"
import { MAX_FILES, readMarkdown, type Upload } from "./markdown"
import { begin, type Document, isHeld, type Section, slugOf, SOLVE_KINDS, type Work } from "./sections"

export const MAX_FILE = 100 * 1024 * 1024
const DAY = 86_400_000
export const KEEP_UNREAD_DAYS = 1
export const KEEP_SOURCE_DAYS = 14
const READ_SECONDS = 180

export type Session = {
  id: string
  name: string
  kind: "pdf" | "docx" | "markdown"
  size: number
  created: string
  touched: string
  phase: "reading" | "ready" | "failed" | "stopped"
  error?: string
  rev: number
  pages: number | null
  /** a pdf of the same document, added by hand to look at */
  reference?: { name: string; pages: number }
}

export const importsDir = (root: string) => join(root, ".studio", "import")
const ID = /^[0-9a-f]{16}$/
const PICTURE = /^[\w-]{1,60}\.(png|jpg|gif|webp)$/
const OWN = /^own-[0-9a-f]{12}\.png$/
const MAX_PICTURE = 20 * 1024 * 1024

export const folderOf = (root: string, id: string) => {
  if (!ID.test(id)) throw new Invalid("no such import")
  return join(importsDir(root), id)
}

function load<T>(root: string, id: string, file: string): T {
  const path = join(folderOf(root, id), file)
  if (!existsSync(path)) throw new Invalid("no such import. it may have been finished or discarded")
  return JSON.parse(readFileSync(path, "utf8")) as T
}
const store = (root: string, id: string, file: string, data: unknown) => writeAtomic(join(folderOf(root, id), file), JSON.stringify(data))

export const readSession = (root: string, id: string) => load<Session>(root, id, "session.json")
export const readDocument = (root: string, id: string) => load<Document>(root, id, "document.json")
/** an import that was started before there were defaults has none */
export const readWork = (root: string, id: string): Work => ({ defaults: {}, replaced: {}, setup: false, ...load<Omit<Work, "defaults" | "replaced" | "setup"> & Partial<Work>>(root, id, "work.json") })

const remove = (path: string) => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })

/** which pdf the pages come from */
export function pagesFile(root: string, id: string) {
  const folder = folderOf(root, id)
  return ["reference.pdf", "source.pdf"].map((f) => join(folder, f)).find((f) => existsSync(f))
}

/** private documents are only kept where git is told to look away */
function requireHidden(root: string) {
  const file = join(root, ".gitignore")
  const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : []
  if (!lines.includes("/.studio/")) throw new Invalid('add "/.studio/" to .gitignore first; nothing was imported')
}

function kindOf(bytes: Uint8Array, name: string) {
  const start = Buffer.from(bytes.subarray(0, 8)).toString("latin1")
  if (start.startsWith("%PDF-")) return "pdf" as const
  if (start.startsWith("PK\x03\x04")) return "docx" as const
  if (start.startsWith("\xd0\xcf\x11\xe0")) throw new Invalid("this is an old .doc file, or a word file with a password. save it as .docx without a password first")
  const named = name.match(/\.(docx|pdf)$/i)?.[1].toLowerCase()
  if (named) throw new Invalid(`this .${named} file is damaged, or is something else with that name: it does not start like a ${named === "pdf" ? "pdf" : "word document"}. open it where you made it and save it again`)
  throw new Invalid("only .pdf and .docx files can be imported")
}

/** the converter is another program, so its answer is looked at before it is used */
function checkDocument(doc: Document, folder: string) {
  const bad = () => new Invalid("the converter gave an answer studio does not understand")
  if (!Array.isArray(doc?.pieces) || !Array.isArray(doc.sections) || !Array.isArray(doc.pictures) || !Array.isArray(doc.warnings)) throw bad()
  const ids = new Set(doc.pieces.map((p) => p.id))
  if (!doc.pieces.every((p) => typeof p.id === "string" && typeof p.markdown === "string" && Array.isArray(p.notes) && Array.isArray(p.pictures))) throw bad()
  if (!doc.sections.every((s) => typeof s.title === "string" && s.pieces.every((id) => ids.has(id)))) throw bad()
  if (!doc.pictures.every((p) => PICTURE.test(p.name) && existsSync(join(folder, "pictures", p.name)))) throw bad()
  if (!doc.sections.length) throw new Invalid("there is no text in this document. if it is a scan, studio cannot read it")
  return doc
}

const WORK_LIMIT = 30 * 1024 * 1024

/** what the browser sends back, field by field */
export function checkWork(input: unknown): Work {
  const bad = (what: string) => new Invalid(`studio could not save this import: ${what}`)
  const w = input as Work
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.length < 20_000 && list.every((s) => typeof s === "string" && s.length < 2000)
  if (!w || !Array.isArray(w.sections) || w.sections.length > 2000 || ![w.shown, w.checked, w.distinct].every(strings)) throw bad("its shape is wrong")
  const ids = new Set<string>()
  const sections = w.sections.map((s): Section => {
    if (typeof s.id !== "string" || !/^s[\d.]+$/.test(s.id) || ids.has(s.id)) throw bad("a section has no id of its own")
    ids.add(s.id)
    if (![s.title, s.text, s.looks, s.slug, s.event, s.eventName, s.solve].every((v) => typeof v === "string") || !strings(s.says)) throw bad(`section ${s.id} is incomplete`)
    if (!Array.isArray(s.marks) || !s.marks.every((m) => typeof m.piece === "string" && Number.isInteger(m.at) && m.at >= 0 && m.at <= s.text.length)) throw bad(`the marks of section ${s.id} do not fit its text`)
    const meta: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(s.meta ?? {})) {
      if (key === "title" || !(META as readonly string[]).includes(key)) throw bad(`it does not set "${key}"`)
      // an empty field is not saved at all. null is one you emptied on purpose
      if (value !== "" && value !== undefined) meta[key] = value
    }
    const h = s.heading
    if (h !== null && (typeof h?.markdown !== "string" || !Number.isInteger(h.level))) throw bad(`the heading of section ${s.id} is wrong`)
    return {
      id: s.id, title: s.title, chosen: s.chosen === true, looks: s.looks, says: s.says, heading: h && { markdown: h.markdown, level: h.level, ...(typeof h.piece === "string" && { piece: h.piece }) },
      text: s.text, marks: s.marks.map(({ piece, at }) => ({ piece, at })), slug: s.slug, event: s.event, eventName: s.eventName, solve: s.solve, meta,
      ...(s.record && ["new", "other", "practice", "archive", "link"].includes(s.record) && { record: s.record }),
      ...(s.solveKind && SOLVE_KINDS.includes(s.solveKind) && { solveKind: s.solveKind }),
      ...(typeof s.to === "string" && s.to.length <= 300 && s.to && { to: s.to }),
      ...(s.sure === true && { sure: true }),
      ...((s.covered === "in" || s.covered === "new") && { covered: s.covered }),
      ...(typeof s.made === "string" && { made: s.made }),
    }
  })
  const replaced: Work["replaced"] = {}
  for (const [name, own] of Object.entries(w.replaced ?? {})) {
    if (!PICTURE.test(name) || !OWN.test(own)) throw bad("a replaced picture is not usable")
    replaced[name] = own
  }
  const defaults: Defaults = {}
  for (const key of DEFAULTS) {
    const value = w.defaults?.[key]
    if (value === undefined || value === "") continue
    if (typeof value !== "string" || value.length > 200 || (key === "zone" && !Object.hasOwn(ZONES, value))) throw bad(`the ${key} for the whole document is not usable`)
    defaults[key] = value
  }
  return { sections, shown: w.shown, checked: w.checked, distinct: w.distinct, replaced, defaults, setup: w.setup === true }
}

/** a field as it would be saved, or why not */
export const fieldError = (key: string, value: unknown) => {
  try {
    check(key, value)
  } catch (error) {
    return (error as Error).message
  }
}

/** a title that cannot be written in an address gets a dated one, which no other write-up or import has */
function madeUpAddresses(root: string, sections: Section[], day: string) {
  const used = new Set(listWriteups(root).map((w) => w.id.split("/").at(-1)!))
  if (existsSync(importsDir(root))) {
    for (const id of readdirSync(importsDir(root))) {
      if (ID.test(id) && existsSync(join(importsDir(root), id, "work.json"))) for (const s of readWork(root, id).sections) used.add(s.slug)
    }
  }
  return sections.map((s) => {
    if (slugOf(s.title)) return s
    let slug = `challenge-${day}`
    for (let n = 2; used.has(slug); n++) slug = `challenge-${day}-${n}`
    used.add(slug)
    return { ...s, slug }
  })
}

export function createImports(root: string, now: () => Date) {
  const running = new Map<string, { stop: AbortController; step: string; done: number; total: number }>()
  const drawing = new Map<string, { job: Promise<unknown>; stop: AbortController }>()

  const update = (id: string, change: Partial<Session>) => {
    const next = { ...readSession(root, id), ...change }
    store(root, id, "session.json", next)
    return next
  }

  async function read(id: string) {
    if (running.size) throw new Conflict("studio reads one document at a time. wait for the other one, or cancel it")
    const folder = folderOf(root, id)
    const source = join(folder, "source")
    if (!existsSync(source)) throw new Invalid("the copy of this document is gone. choose the file again")
    const job = { stop: new AbortController(), step: "opening", done: 0, total: 0 }
    running.set(id, job)
    update(id, { phase: "reading", error: undefined, touched: now().toISOString() })
    try {
      remove(join(folder, "pictures"))
      const doc = checkDocument(
        await ask<Document>(root, { action: "read", source, workspace: folder }, { seconds: READ_SECONDS, signal: job.stop.signal, onProgress: (step, done, total) => Object.assign(job, { step, done, total }) }),
        folder,
      )
      store(root, id, "document.json", doc)
      const work = withoutTags(begin(doc), doc)
      // a word file from google docs can still say which pictures were latex
      if (doc.kind === "docx") {
        const held = (name: string) => Boolean(doc.pictures.find((p) => p.name === name)?.held)
        work.sections = work.sections.map((s) => withRecovered(s, held))
      }
      store(root, id, "work.json", work)
      // a word file cannot be shown, so there is no reason to keep it
      if (doc.kind === "pdf") rename(source, join(folder, "source.pdf"))
      else remove(source)
      update(id, { phase: "ready", kind: doc.kind, pages: doc.pages })
    } catch (error) {
      // discarded while it was being read: nothing left to write to
      if (!existsSync(join(folder, "session.json"))) return
      if (error instanceof Stopped) update(id, { phase: "stopped" })
      else update(id, { phase: "failed", error: (error as Error).message })
    } finally {
      running.delete(id)
    }
  }

  return {
    running,

    /** keeps a copy and starts reading it; `progress` tells the rest */
    start(name: string, bytes: Uint8Array) {
      requireHidden(root)
      if (running.size) throw new Conflict("studio reads one document at a time. wait for the other one, or cancel it")
      if (!bytes.length) throw new Invalid("this file is empty")
      if (bytes.length > MAX_FILE) throw new Invalid("files can be 100 MB at most")
      const kind = kindOf(bytes, name)
      const id = randomBytes(8).toString("hex")
      const time = now().toISOString()
      mkdirSync(folderOf(root, id), { recursive: true })
      writeAtomic(join(folderOf(root, id), "source"), bytes)
      store(root, id, "session.json", { id, name: name.replace(/[\\/\p{Cc}]/gu, " ").trim().slice(0, 200) || `document.${kind}`, kind, size: bytes.length, created: time, touched: time, phase: "reading", rev: 0, pages: null } satisfies Session)
      return { id, done: read(id) }
    },

    /** markdown files and their pictures. nothing has to be converted, so it is ready at once */
    markdown(uploads: Upload[]) {
      requireHidden(root)
      let size = uploads.reduce((n, u) => n + u.bytes.length, 0)
      if (size > MAX_FILE || uploads.length > MAX_FILES * 4) throw new Invalid("that is too much at once. 100 MB and 200 files at most")
      const given = uploads
      // a zip is opened in memory. with more than one thing dropped, each keeps its own folder
      uploads = uploads.flatMap((u) => (IS_ZIP.test(u.name) ? unzip(u.name, u.bytes).map((e) => ({ name: given.length > 1 ? `${u.name}/${e.name}` : e.name, bytes: e.bytes })) : [u]))
      size = uploads.reduce((n, u) => n + u.bytes.length, 0)
      if (size > MAX_FILE || uploads.length > MAX_FILES * 4) throw new Invalid("that is too much at once. 100 MB and 200 files at most")
      // folders stay, so pictures can be matched by their path. nothing is written by these names
      const clean = (name: string) => name.replace(/\p{Cc}/gu, " ").split(/[\\/]/).filter((part) => part && part !== "." && part !== "..").join("/").trim().slice(-300)
      const read = readMarkdown(uploads.map((u) => ({ ...u, name: clean(u.name) })))
      const id = randomBytes(8).toString("hex")
      const folder = folderOf(root, id)
      mkdirSync(join(folder, "pictures"), { recursive: true })
      for (const [name, bytes] of read.pictures) writeAtomic(join(folder, "pictures", name), bytes)
      // you chose these files yourself, so each one starts chosen, with its title as written
      const work = begin(read.document)
      const events = eventChoices(root)
      work.sections = work.sections.map((s, i) => {
        const { title, ...meta } = read.files[i]
        const { facts, about = {} } = read.document.pieces[i]
        const event = facts?.find((f) => f.field === "event")
        const name = String(event?.value ?? "")
        // "Lantern CTF" with year 2027 is a new "Lantern CTF 2027", unless you have one by the plain name
        if (event && about.year && !/(19|20)\d\d/.test(name) && !eventCalled(name, events)) event.value = `${name} ${about.year}`
        // a practice platform or a note is its own place
        const eventName = event ? "" : about.kind === "practice" && about.platform ? about.platform : about.kind === "note" ? "notes" : ""
        return { ...s, title, chosen: true, meta, eventName, ...(about.kind && { solveKind: about.kind }) }
      })
      work.sections = madeUpAddresses(root, work.sections, dayIn(now()).replaceAll("-", ""))
      const sure = certain(work.sections, read.document, events, solveList(root))
      work.sections = work.sections.map((s) => (sure.has(s.id) ? { ...s, solve: sure.get(s.id)! } : s))
      // nothing to ask when every file says where it is from
      work.setup = work.sections.every((s, i) => s.eventName || read.document.pieces[i].facts?.some((f) => f.field === "event" && f.sure))
      store(root, id, "document.json", read.document)
      store(root, id, "work.json", work)
      const names = uploads.filter((u) => /\.(md|markdown)$/i.test(u.name)).map((u) => clean(u.name).split("/").at(-1)!)
      const time = now().toISOString()
      store(root, id, "session.json", { id, name: given.length === 1 && IS_ZIP.test(given[0].name) ? clean(given[0].name) : names.length === 1 ? names[0] : `${names.length} markdown files`, kind: "markdown", size, created: time, touched: time, phase: "ready", rev: 0, pages: null } satisfies Session)
      return id
    },

    retry: (id: string) => {
      if (readSession(root, id).phase === "ready") throw new Invalid("this document was already read")
      return read(id)
    },

    cancel(id: string) {
      running.get(id)?.stop.abort()
    },

    progress(id: string) {
      const session = readSession(root, id)
      const job = running.get(id)
      // studio was stopped while it was reading
      const phase = session.phase === "reading" && !job ? ("stopped" as const) : session.phase
      return { ...session, phase, ...(job && { step: job.step, done: job.done, total: job.total }), canRetry: existsSync(join(folderOf(root, id), "source")) }
    },

    list() {
      if (!existsSync(importsDir(root))) return []
      return readdirSync(importsDir(root))
        .filter((id) => ID.test(id) && existsSync(join(importsDir(root), id, "session.json")))
        .map((id) => {
          const session = this.progress(id)
          const chosen = session.phase === "ready" ? readWork(root, id).sections.filter((s) => s.chosen).length : 0
          return { ...session, chosen }
        })
        .sort((a, b) => b.touched.localeCompare(a.touched))
    },

    open(id: string) {
      const session = this.progress(id)
      if (session.phase !== "ready") return { session }
      return { session, document: readDocument(root, id), work: readWork(root, id), canShowPages: pagesFile(root, id) !== undefined }
    },

    /** `rev` is the version the browser started from, so two tabs never overwrite each other */
    save(id: string, rev: unknown, work: unknown) {
      const session = readSession(root, id)
      if (session.phase !== "ready") throw new Invalid("this document has not been read yet")
      if (session.rev !== rev) throw new Conflict("this import changed in another tab. nothing was overwritten")
      if (JSON.stringify(work).length > WORK_LIMIT) throw new Invalid("this import is too large to save")
      store(root, id, "work.json", checkWork(work))
      return { rev: update(id, { rev: session.rev + 1, touched: now().toISOString() }).rev }
    },

    /** one that is held back is only given to someone who says out loud they want to look at it */
    picture(id: string, name: string, look = false) {
      if (!PICTURE.test(name)) throw new Invalid("no such picture")
      if (!look && isHeld(name, readDocument(root, id), readWork(root, id))) throw new Invalid("this picture is held back")
      const path = join(folderOf(root, id), "pictures", name)
      if (!existsSync(path)) throw new Invalid("no such picture")
      return { mime: `image/${name.split(".").at(-1)!.replace("jpg", "jpeg")}`, data: readFileSync(path).toString("base64") }
    },

    /** your own picture in place of one from the document. the browser drew it again, so only pixels are left */
    replace(id: string, name: string, bytes: Uint8Array) {
      const doc = readDocument(root, id)
      if (!doc.pictures.some((p) => p.name === name)) throw new Invalid("no such picture")
      if (bytes.length > MAX_PICTURE) throw new Invalid("this picture is larger than 20 MB")
      if (Buffer.from(bytes.subarray(0, 8)).toString("latin1") !== "\x89PNG\r\n\x1a\n") throw new Invalid("that is not a picture studio can use")
      const own = `own-${sha256(bytes).slice(0, 12)}.png`
      writeAtomic(join(folderOf(root, id), "pictures", own), bytes)
      return { name: own }
    },

    async page(id: string, number: number, width: number) {
      const session = readSession(root, id)
      const source = pagesFile(root, id)
      const pages = session.reference?.pages ?? session.pages ?? 0
      if (!source) throw new Invalid("the copy of this document was cleaned up. add the pdf again to see its pages")
      if (!Number.isInteger(number) || number < 1 || number > pages) throw new Invalid(`there is no page ${number}`)
      if (![900, 1400, 2000].includes(width)) throw new Invalid("unknown size")
      const folder = join(folderOf(root, id), "pages")
      const path = join(folder, `page-${number}-${width}.png`)
      if (!existsSync(path)) {
        mkdirSync(folder, { recursive: true })
        // the same page asked for twice is drawn once
        let one = drawing.get(path)
        if (!one) {
          const stop = new AbortController()
          one = { stop, job: ask(root, { action: "page", source, workspace: folder, page: number, width }, { signal: stop.signal }).finally(() => drawing.delete(path)) }
          drawing.set(path, one)
        }
        await one.job.catch((error) => {
          throw error instanceof Stopped ? new Conflict("this import was closed") : error
        })
      }
      return { mime: "image/png", data: readFileSync(path).toString("base64") }
    },

    /** a pdf of the same document, only to look at. it is never converted */
    async attach(id: string, name: string, bytes: Uint8Array) {
      if (readSession(root, id).phase !== "ready") throw new Invalid("this document has not been read yet")
      if (bytes.length > MAX_FILE) throw new Invalid("files can be 100 MB at most")
      if (!bytes.length || kindOf(bytes, name) !== "pdf") throw new Invalid("that is not a pdf")
      const folder = folderOf(root, id)
      const waiting = join(folder, "reference.new")
      writeAtomic(waiting, bytes)
      try {
        const { pages } = await ask<{ pages: number }>(root, { action: "info", source: waiting, workspace: folder })
        remove(join(folder, "pages"))
        rename(waiting, join(folder, "reference.pdf"))
        return update(id, { reference: { name: name.slice(0, 200), pages } })
      } finally {
        remove(waiting)
      }
    },

    detach(id: string) {
      const folder = folderOf(root, id)
      remove(join(folder, "reference.pdf"))
      remove(join(folder, "pages"))
      return update(id, { reference: undefined })
    },

    /** a page still being drawn keeps its folder open, and windows then refuses to delete it */
    async quiet(id: string) {
      const mine = [...drawing].filter(([path]) => path.startsWith(join(folderOf(root, id), "pages"))).map(([, one]) => one)
      for (const { stop } of mine) stop.abort()
      await Promise.allSettled(mine.map(({ job }) => job))
    },

    async discard(id: string) {
      this.cancel(id)
      await this.quiet(id)
      remove(folderOf(root, id))
    },

    /** the periods described at the top of this file */
    tidy() {
      // an import that is over, but whose folder could not be deleted at the time
      if (existsSync(importsDir(root))) {
        for (const id of readdirSync(importsDir(root))) if (ID.test(id) && !existsSync(join(importsDir(root), id, "session.json"))) remove(join(importsDir(root), id))
      }
      for (const session of this.list()) {
        const days = (now().getTime() - new Date(session.touched).getTime()) / DAY
        const folder = folderOf(root, session.id)
        if (session.phase !== "ready" && !running.has(session.id) && days > KEEP_UNREAD_DAYS) remove(folder)
        else if (session.phase === "ready" && days > KEEP_SOURCE_DAYS) for (const part of ["source.pdf", "reference.pdf", "pages"]) remove(join(folder, part))
      }
    },
  }
}
