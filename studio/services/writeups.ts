/*
  Managing write-ups. Studio writes only inside drafts/: anything under
  src/content is committed to a public repository, so editing it goes to a
  working copy in drafts/_working/ until publishing exists.
*/
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { CATEGORY_KEYS } from "../../src/lib/categories"
import { eventSlug } from "../../src/lib/activity"
import { type CtfEvent, eventId, folderFor, isTime } from "../../src/lib/ctfd"
import { NotAllowed, safePath } from "../server/paths"
import { createSafeFs, type SafeFs } from "../server/safe-fs"
import { once } from "../server/snapshot"
import { Conflict, createStore, sha256, writeAtomic } from "../server/store"
import { damaged, textProblem } from "../../src/lib/shapes"
import { createBackup, Damaged, Invalid, requireIgnored, resolveBackupDir } from "./backup"
import { joinDocument, patchFrontmatter, readHead, splitDocument } from "./frontmatter"

export const PUBLISHED = "src/content/writeups"
export const WORKING = "drafts/_working"

const day = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" ? value.slice(0, 10) : undefined

/** the frontmatter of a file, or nothing if it cannot be read */
export function headOf(text: string) {
  try {
    return readHead(splitDocument(text).head)
  } catch {
    return undefined
  }
}

function events(fs: SafeFs, paths = fs.list("writeups")) {
  const found = new Map<string, { slug: string; name: string; kind: string }>()
  for (const path of paths) {
    const match = path.match(/^(?:src\/content\/writeups|drafts)\/([^_/][^/]*)\/event\.yaml$/)
    if (!match) continue
    const data = Bun.YAML.parse(fs.read("writeups", path)) as { name?: unknown; kind?: unknown } | null
    const slug = match[1].toLowerCase()
    if (typeof data?.name === "string") {
      found.set(slug, { slug, name: data.name, kind: typeof data.kind === "string" ? data.kind : "competition" })
    }
  }
  return found
}

export const eventList = (root: string) => [...events(createSafeFs(root)).values()].sort((a, b) => a.name.localeCompare(b.name))

export const listWriteups = (root: string) => [...once(`writeups:${root}`, () => readWriteups(root))]

function readWriteups(root: string) {
  const fs = createSafeFs(root)
  const paths = fs.list("writeups")
  const groups = events(fs, paths)
  return paths
    .filter((path) => path.endsWith(".md"))
    .flatMap((path) => {
      const inside = path.replace(/^(src\/content\/writeups|drafts)\//, "")
      if (inside.split("/").some((part) => part.startsWith("_"))) return []
      const id = inside.replace(/\.md$/, "").replace(/\/index$/, "").toLowerCase()
      const data = headOf(fs.read("writeups", path))
      const slug = id.split("/")[0]
      const text = (key: string) => (typeof data?.[key] === "string" ? (data[key] as string) : undefined)
      const copy = `${WORKING}/${id}/index.md`
      const working = path.startsWith("src/") && paths.includes(copy)
      const edited = fs.modified("writeups", working ? copy : path).toISOString()
      // anything in drafts/, or not clearly published, is a draft
      const draft = path.startsWith("drafts/") || !data || (data.draft !== undefined && data.draft !== false)
      return [{
        id,
        path,
        group: groups.get(slug) ?? { slug, name: slug.replaceAll("-", " "), kind: "independent" },
        title: (working ? headOf(fs.read("writeups", copy))?.title as string : text("title")) ?? id,
        category: text("category") ?? "misc",
        uid: text("uid"),
        archive: data?.archive === true,
        solved: day(data?.solved),
        written: day(data?.written),
        published: day(data?.date),
        draft,
        status: draft ? ("draft" as const) : ("published" as const),
        working,
        edited,
      }]
    })
    .sort((a, b) => b.edited.localeCompare(a.edited) || a.title.localeCompare(b.title))
}

export function find(root: string, id: string) {
  const found = listWriteups(root).find((w) => w.id === id)
  if (!found) throw new Invalid(`no write-up "${id}"`)
  return placeOf(found)
}

/** where one from the list is read and written. whoever already has the list uses this: find() reads every write-up */
export function placeOf(found: ReturnType<typeof readWriteups>[number]) {
  const { id } = found
  const inPlace = found.path.startsWith("drafts/")
  const folder = found.path.endsWith("/index.md") ? dirname(found.path).replaceAll("\\", "/") : null
  return {
    ...found,
    inPlace,
    folder,
    /** where studio reads and writes the text */
    target: inPlace ? found.path : `${WORKING}/${id}/index.md`,
    current: inPlace || !found.working ? found.path : `${WORKING}/${id}/index.md`,
  }
}

/* competition solves, from the private list */

export function ctfEvents(root: string): CtfEvent[] {
  const file = join(root, "data/activity/private/ctfd.json")
  if (!existsSync(file)) return []
  const content = readFileSync(file, "utf8")
  const problem = textProblem("data/activity/private/ctfd.json", content)
  if (problem) throw new Damaged(damaged("data/activity/private/ctfd.json", problem))
  return JSON.parse(content.replace(/^\uFEFF/, "")) as CtfEvent[]
}

/** every event a write-up can go in: the folders there are, and competitions that have none yet */
export function eventChoices(root: string) {
  const folders = eventList(root)
  const competitions = ctfEvents(root).map((e) => ({ slug: folderFor(e), name: e.name, competition: eventId(e), stage: e.stage, start: e.start, end: e.end }))
  return [
    ...folders.map((f) => ({ ...competitions.find((c) => c.slug === f.slug), ...f, hasFolder: true })),
    ...competitions.filter((c) => !folders.some((f) => f.slug === c.slug)).map((c) => ({ ...c, kind: "competition", hasFolder: false })),
  ].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Each solve with the write-up it belongs to. The uid inside a file decides; the
 * path in the private list only counts for a file that names no solve itself, so
 * an address used again by another write-up never inherits someone else's solve.
 */
export function solveList(root: string) {
  const writeups = listWriteups(root)
  return ctfEvents(root).flatMap((event) =>
    event.solves.flatMap((solve) => {
      if (!solve.uid) return []
      const byPath = writeups.find((w) => w.id === solve.writeup)
      const linked = writeups.find((w) => w.uid === `solve:${solve.uid}`)?.id ?? (byPath?.uid?.startsWith("solve:") ? undefined : solve.writeup)
      return [{ uid: solve.uid, event: event.name, eventSlug: folderFor(event), name: solve.name, category: solve.category, day: solve.day, writeup: linked,
        time: solve.time, points: solve.points, difficulty: solve.difficulty, author: solve.author, tags: solve.tags }]
    }),
  )
}

/* reading */

export const META = ["title", "category", "solved", "solvedTime", "written", "challengeAuthor", "difficulty", "points", "tags", "description", "cover", "coverAlt", "archive", "also"] as const

function images(root: string, folders: string[], texts: string) {
  const seen = new Map<string, { name: string; ref: string; size: number; used: boolean }>()
  for (const folder of folders) {
    const assets = join(root, folder, "assets")
    if (!existsSync(assets)) continue
    for (const item of readdirSync(assets, { withFileTypes: true })) {
      if (!item.isFile() || seen.has(item.name) || !/\.(png|jpe?g|gif|webp)$/i.test(item.name)) continue
      seen.set(item.name, {
        name: item.name,
        ref: `./assets/${item.name}`,
        size: statSync(join(assets, item.name)).size,
        used: texts.includes(`assets/${item.name}`) || texts.includes(`assets/${encodeURI(item.name)}`),
      })
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
}

const assetFolders = (doc: ReturnType<typeof find>) =>
  (doc.inPlace ? [doc.folder] : [`${WORKING}/${doc.id}`, doc.folder]).filter((f): f is string => f !== null)

export function openWriteup(root: string, id: string) {
  const doc = find(root, id)
  const store = createStore(root)
  const raw = store.read(doc.current)
  const parts = splitDocument(raw.toString("utf8"))
  const data = readHead(parts.head)
  const body = parts.body.replaceAll("\r\n", "\n")
  const meta = Object.fromEntries(
    META.flatMap((key) => {
      const value = key === "solved" || key === "written" ? day(data[key]) : data[key]
      return value === undefined || value === null ? [] : [[key, value]]
    }),
  )
  const uid = typeof data.uid === "string" ? data.uid : undefined
  const recorded = solveList(root).find((s) => s.writeup === id && uid === undefined)?.uid
  const base = join(root, WORKING, id, "base.txt")
  const texts = [raw.toString("utf8"), ...(doc.inPlace ? [] : [readFileSync(join(root, doc.path), "utf8")])].join("\n")
  return {
    id,
    title: doc.title,
    status: doc.status,
    working: doc.working,
    path: doc.current,
    group: doc.group,
    slug: id.split("/")[1] ?? id,
    hash: sha256(raw),
    edited: doc.edited,
    meta,
    body,
    uid,
    solve: uid?.startsWith("solve:") ? uid.slice(6) : recorded,
    /** linked in the private solve list, which studio does not rewrite */
    recordedSolve: recorded,
    /** the published file changed after the working copy was made */
    outdated: doc.working && existsSync(base) && readFileSync(base, "utf8") !== store.hash(doc.path),
    images: images(root, assetFolders(doc), texts),
  }
}

export const currentHash = (root: string, id: string) => createStore(root).hash(find(root, id).current)

/* writing */

const slugLike = /^[a-z0-9][a-z0-9.+_-]*$/
export const newSlug = /^[a-z0-9][a-z0-9-]*$/

const realDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)

/** the website's schema, for the fields studio can set. empty means "remove" */
export function check(key: string, value: unknown): unknown {
  // on, or not written at all
  if (key === "archive") return value === true || undefined
  const empty = value === "" || value === null || value === undefined || (Array.isArray(value) && value.length === 0)
  if (key === "title" || key === "category") {
    if (typeof value !== "string" || !value.trim()) throw new Invalid(`${key} is required`)
    if (key === "category" && !(CATEGORY_KEYS as string[]).includes(value)) throw new Invalid(`unknown category: ${value}`)
    return value.trim()
  }
  if (empty) return undefined
  if (key === "also") {
    if (!Array.isArray(value) || !value.every((c) => (CATEGORY_KEYS as string[]).includes(c))) throw new Invalid("also lists categories")
    return value
  }
  if (key === "points") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Invalid("points must be a number")
    return value
  }
  if (key === "tags") {
    if (!Array.isArray(value) || !value.every((t) => typeof t === "string" && slugLike.test(t))) {
      throw new Invalid("tags use lowercase letters, numbers and dashes")
    }
    return value
  }
  if (typeof value !== "string") throw new Invalid(`${key} must be text`)
  if ((key === "solved" || key === "written") && !realDay(value)) throw new Invalid(`${key} must be a real date, YYYY-MM-DD`)
  if (key === "solvedTime" && !isTime(value)) throw new Invalid("the time is written like 14:05")
  if (key === "cover" && !(value.startsWith("./assets/") && safePath(value.slice(2)))) throw new Invalid("the cover must be one of this article's images")
  return value
}

/** only drafts/ is ever written, and only while git ignores it */
export function writable(root: string, path: string) {
  if (!path.startsWith("drafts/")) throw new NotAllowed(path)
  requireIgnored(root, [path])
  return path
}

const SNAPSHOT_EVERY_MS = 5 * 60_000

function keepVersion(store: ReturnType<typeof createStore>, path: string, now: Date) {
  const newest = store.snapshots(path)[0]?.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d)(\d\d)(\d\d)/)
  const at = newest && Date.UTC(+newest[1], +newest[2] - 1, +newest[3], +newest[4], +newest[5], +newest[6])
  if (!at || now.getTime() - at >= SNAPSHOT_EVERY_MS) store.snapshot(path, now)
}

type Change = { hash: string; body?: string; meta?: Record<string, unknown>; solve?: string; keepVersion?: boolean }

export function saveWriteup(root: string, id: string, change: Change, now: Date) {
  const doc = find(root, id)
  const store = createStore(root)
  const raw = store.read(doc.current)
  if (sha256(raw) !== change.hash) throw new Conflict("this write-up changed somewhere else. nothing was written")
  const parts = splitDocument(raw.toString("utf8"))

  const updates: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(change.meta ?? {})) {
    if (!(META as readonly string[]).includes(key)) throw new Invalid(`studio does not set "${key}"`)
    updates[key] = check(key, value)
  }
  if (change.solve !== undefined) {
    const uid = readHead(parts.head).uid
    if (typeof uid === "string" && !uid.startsWith("solve:")) {
      throw new Invalid(`this write-up already has its own uid (${uid}); studio will not replace it`)
    }
    if (change.solve && !solveList(root).some((s) => s.uid === change.solve)) throw new Invalid("no such solve")
    updates.uid = change.solve ? `solve:${change.solve}` : undefined
  }

  const next = joinDocument({
    ...parts,
    head: Object.keys(updates).length ? patchFrontmatter(parts.head, updates) : parts.head,
    // a new, blank file has no text yet to take its spacing from
    gap: parts.gap || (parts.body === "" && change.body ? parts.eol : ""),
    body: change.body === undefined ? parts.body : change.body.replaceAll("\r\n", "\n").replaceAll("\n", parts.eol),
  })
  const target = writable(root, doc.target)
  if (next === raw.toString("utf8") && store.hash(target) !== null) return { hash: change.hash, path: target, edited: doc.edited }

  if (target === doc.current) {
    // overruling someone else's change keeps theirs, however recent the last snapshot
    if (change.keepVersion) store.snapshot(target, now)
    else keepVersion(store, target, now)
    store.write(target, next, { expect: change.hash })
  } else {
    // the first change to a published article: remember what it started from
    store.write(target, next, { expect: null })
    writeAtomic(join(root, WORKING, id, "base.txt"), change.hash)
  }
  return { hash: sha256(next), path: target, edited: statSync(join(root, target)).mtime.toISOString() }
}

export const slugFrom = (title: string) => eventSlug(title).replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")

export const taken = (root: string, id: string) =>
  listWriteups(root).some((w) => w.id === id) || [PUBLISHED, "drafts"].some((top) => existsSync(join(root, top, id)) || existsSync(join(root, top, `${id}.md`)))

type New = { title: string; category: string; event?: string; eventName?: string; slug?: string; start?: string }

/** always a private draft. `body` is your template, for the ones you start yourself */
export function createWriteup(root: string, input: New, body = "") {
  const title = check("title", input.title) as string
  const category = check("category", input.category) as string
  const eventName = input.eventName?.trim()
  // a competition's folder can be called something else than its name
  const event = input.event || (eventName ? slugFrom(eventName) : "")
  const slug = input.slug?.trim() || slugFrom(title)
  if (!newSlug.test(event) && !events(createSafeFs(root)).has(event)) throw new Invalid("choose an event, or name a new one")
  if (!newSlug.test(slug)) throw new Invalid("the slug needs lowercase letters, numbers and dashes")
  const id = `${event}/${slug}`
  if (taken(root, id)) throw new Invalid(`there is already a write-up at ${id}`)

  const store = createStore(root)
  if (eventName && !events(createSafeFs(root)).has(event)) {
    store.write(writable(root, `drafts/${event}/event.yaml`), `${patchFrontmatter("kind: competition", { name: eventName, start: input.start })}\n`, { expect: null })
  }
  const head = patchFrontmatter("draft: true", { title, category }).split("\n")
  store.write(writable(root, `drafts/${id}/index.md`), `---\n${[...head.slice(1), head[0]].join("\n")}\n---\n\n${body && `${body.trim()}\n`}`, { expect: null })
  return id
}

export function duplicateWriteup(root: string, id: string) {
  const doc = find(root, id)
  const store = createStore(root)
  let copy = `${id}-copy`
  for (let n = 2; taken(root, copy); n++) copy = `${id}-copy-${n}`

  const parts = splitDocument(store.read(doc.current).toString("utf8"))
  const data = readHead(parts.head)
  // a copy is its own thing: no identity, no publication dates
  const head = patchFrontmatter(parts.head, {
    title: `${String(data.title ?? id)} (copy)`,
    uid: undefined, date: undefined, imported: undefined, updated: undefined, draft: true,
  })
  store.write(writable(root, `drafts/${copy}/index.md`), joinDocument({ ...parts, head }), { expect: null })
  for (const folder of assetFolders(doc)) {
    for (const path of filesIn(root, folder)) {
      const inside = path.slice(folder.length + 1)
      if (!inside.startsWith("assets/")) continue
      const to = `drafts/${copy}/${inside}`
      if (store.hash(to) === null) store.write(to, store.read(path), { expect: null })
    }
  }
  return copy
}

export function filesIn(root: string, folder: string): string[] {
  if (!existsSync(join(root, folder))) return []
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((item) => {
    const path = `${folder}/${item.name}`
    return item.isDirectory() ? filesIn(root, path) : item.isFile() ? [path] : []
  })
}

/** removes folders a move or delete left empty; rmdir refuses anything with content */
export function prune(root: string, folder: string) {
  for (const path of [`${folder}/assets`, folder, dirname(folder).replaceAll("\\", "/")]) {
    if (path === "drafts" || path === ".") continue
    try {
      rmdirSync(join(root, path))
    } catch {}
  }
}

/** a new slug or event for a draft that has not been published */
export function moveWriteup(root: string, id: string, to: { slug?: string; event?: string; hash: string }) {
  const doc = find(root, id)
  if (!doc.inPlace) throw new Invalid("a published write-up keeps its address")
  const [oldEvent, ...rest] = id.split("/")
  const event = to.event ?? oldEvent
  const slug = to.slug ?? rest.join("/")
  const next = `${event}/${slug}`
  if (next === id) return id
  if (!(newSlug.test(slug) && (newSlug.test(event) || events(createSafeFs(root)).has(event)))) {
    throw new Invalid("the slug needs lowercase letters, numbers and dashes")
  }
  if (taken(root, next)) throw new Invalid(`there is already a write-up at ${next}`)
  const store = createStore(root)
  if (store.hash(doc.path) !== to.hash) throw new Conflict("this write-up changed somewhere else. nothing was moved")

  // a link recorded by id would be lost: keep it with the file instead
  const recorded = solveList(root).find((s) => s.writeup === id)?.uid
  const data = headOf(store.read(doc.path).toString("utf8"))
  if (recorded && data && data.uid === undefined) {
    const parts = splitDocument(store.read(doc.path).toString("utf8"))
    store.write(doc.path, joinDocument({ ...parts, head: patchFrontmatter(parts.head, { uid: `solve:${recorded}` }) }), { expect: to.hash })
  }

  if (doc.folder) {
    for (const path of filesIn(root, doc.folder)) {
      store.move(path, writable(root, `drafts/${next}/${path.slice(doc.folder.length + 1)}`))
    }
    store.moveHistory(doc.path, `drafts/${next}/index.md`)
    prune(root, doc.folder)
  } else {
    store.move(doc.path, writable(root, `drafts/${next}.md`))
    store.moveHistory(doc.path, `drafts/${next}.md`)
  }
  return next
}

/* soft delete: a bundle remembers which trashed files belonged together */

const bin = (root: string) => join(root, ".studio/trash/bin")

export function listTrash(root: string) {
  if (!existsSync(bin(root))) return []
  return readdirSync(bin(root))
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(bin(root), name), "utf8")) as { id: string; title: string; at: string; files: string[] })
    .map(({ id, title, at }) => ({ id, title, at }))
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** a draft, or the working copy of a published article (which is left alone) */
export function removeWriteup(root: string, backupDir: string, id: string, now: Date) {
  const doc = find(root, id)
  if (!doc.inPlace && !doc.working) throw new Invalid("this is published; studio does not delete published write-ups")
  createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-delete", now })

  const store = createStore(root)
  const folder = doc.inPlace ? doc.folder : `${WORKING}/${id}`
  const paths = folder ? filesIn(root, folder) : [doc.path]
  const bundle = `${now.getTime()}-${sha256(`${id}${Math.random()}`).slice(0, 8)}`
  const files: string[] = []
  const record = () =>
    writeAtomic(join(bin(root), `${bundle}.json`), JSON.stringify({ id: bundle, title: doc.inPlace ? doc.title : `${doc.title} (working copy)`, at: now.toISOString(), files }))
  for (const path of paths) {
    files.push(store.trash(writable(root, path), store.hash(path)!))
    record()
  }
  if (folder) prune(root, folder)
  return bundle
}

export function restoreTrash(root: string, bundle: string) {
  const file = join(bin(root), `${bundle}.json`)
  if (!/^\d+-[0-9a-f]{8}$/.test(bundle) || !existsSync(file)) throw new Invalid("nothing like that in the trash")
  const { files } = JSON.parse(readFileSync(file, "utf8")) as { files: string[] }
  const store = createStore(root)
  // all or nothing: check every destination before moving the first
  const paths = files.map((id) => store.trashedPath(id))
  if (paths.some((path) => store.hash(path) !== null)) throw new Conflict("there are files where this was. rename them first")
  for (const id of files) store.untrash(id)
  rmSync(file)
}

/* images */

const TYPES: [mime: string, ext: string, matches: (b: Uint8Array) => boolean][] = [
  ["image/png", "png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["image/jpeg", "jpg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", "gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38],
  ["image/webp", "webp", (b) => String.fromCharCode(...b.slice(0, 4), ...b.slice(8, 12)) === "RIFFWEBP"],
]
const typeOf = (bytes: Uint8Array) => TYPES.find(([, , matches]) => matches(bytes))

export const MAX_IMAGE = 10 * 1024 * 1024

export function addImage(root: string, id: string, name: string, bytes: Uint8Array) {
  const type = typeOf(bytes)
  if (!type) throw new Invalid("that is not a png, jpg, gif or webp image")
  if (bytes.length > MAX_IMAGE) throw new Invalid("images can be 10 MB at most")
  const doc = find(root, id)
  const store = createStore(root)

  // a draft written as one file gets a folder, so its images are its own
  if (doc.inPlace && !doc.folder) store.move(doc.path, writable(root, `drafts/${id}/index.md`))
  const folder = doc.inPlace ? (doc.folder ?? `drafts/${id}`) : `${WORKING}/${id}`
  const taken = [folder, doc.folder].filter((f): f is string => f !== null)

  const stem = slugFrom(name.replace(/\.[^.]*$/, "")).slice(0, 60) || "image"
  let file = `${stem}.${type[1]}`
  for (let n = 2; taken.some((f) => existsSync(join(root, f, "assets", file))); n++) file = `${stem}-${n}.${type[1]}`
  store.write(writable(root, `${folder}/assets/${file}`), bytes, { expect: null })
  return { name: file, ref: `./assets/${file}` }
}

export function readAsset(root: string, id: string, ref: string) {
  const path = ref.replace(/^\.\//, "")
  if (!path.startsWith("assets/") || !safePath(path)) throw new NotAllowed(ref)
  const store = createStore(root)
  for (const folder of assetFolders(find(root, id))) {
    const at = `${folder}/${path}`
    if (store.hash(at) === null) continue
    const bytes = store.read(at)
    const type = typeOf(bytes)
    if (!type) throw new Invalid("not an image studio can show")
    return { mime: type[0], data: bytes.toString("base64") }
  }
  throw new Invalid(`no image at ${ref}`)
}

export function removeImage(root: string, id: string, name: string) {
  const doc = openWriteup(root, id)
  const image = doc.images.find((i) => i.name === name)
  if (!image) throw new Invalid("no such image")
  if (image.used || doc.meta.cover === image.ref) throw new Invalid("this image is still used in the article")
  const found = find(root, id)
  const folder = found.inPlace ? found.folder : `${WORKING}/${id}`
  const path = `${folder}/assets/${name}`
  const store = createStore(root)
  const hash = store.hash(path)
  if (hash === null) throw new Invalid("that image belongs to the published article")
  store.trash(writable(root, path), hash)
}
