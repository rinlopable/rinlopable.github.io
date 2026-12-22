/*
  Every image next to a write-up, and who uses it. Reading only: nothing here
  writes, and no small copies are kept on disk.
*/
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { createStore, sha256 } from "../../server/store"
import { splitDocument } from "../frontmatter"
import { filesIn, find, listWriteups, PUBLISHED, WORKING } from "../writeups"
import { type Look, look } from "./image"
import { pathOf, rest, type Use, usesIn } from "./refs"

export const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i

export type Doc = {
  id: string
  title: string
  group: string
  status: "draft" | "published"
  /** where the text and images of this write-up can be changed */
  inPlace: boolean
  working: boolean
  /** its own folder, or null when it is a single file */
  folder: string | null
  path: string
  current: string
  /** a draft with a publication date: it was public before, or was meant to be */
  dated: boolean
}
export type Text = {
  path: string
  doc: Doc
  /** the public file, or what you are working on */
  live: boolean
  raw: string
  uses: (Use & { path: string; found: boolean })[]
}
type Where = { id: string; title: string; status: "draft" | "published"; live: boolean; working: boolean }
export type Occurrence = Where & { n: number; kind: Use["kind"]; alt?: string; line?: number }

type Known = { hash: string; look?: Look }
const seen = new Map<string, Known>()
/** what is in a file, read again only when it changed */
function known(root: string, path: string) {
  const at = join(root, path)
  const { size, mtimeMs } = statSync(at)
  const key = `${at}|${size}|${mtimeMs}`
  let it = seen.get(key)
  if (!it) {
    const bytes = readFileSync(at)
    it = { hash: sha256(bytes), look: look(bytes) }
    if (seen.size > 5000) seen.clear()
    seen.set(key, it)
  }
  return { ...it, size, modified: new Date(mtimeMs).toISOString() }
}

const hiddenPart = (path: string) => path.replace(/^(src\/content\/writeups|drafts)\//, "").replace(/^_working\//, "").split("/").some((p) => p.startsWith("_") || p.startsWith("."))
export const imagePaths = (root: string) => ["drafts", PUBLISHED].flatMap((top) => filesIn(root, top)).filter((p) => IMAGE.test(p) && !hiddenPart(p)).sort()

export function readDocs(root: string) {
  const docs: Doc[] = listWriteups(root).map((w) => {
    const f = find(root, w.id)
    return { id: w.id, title: w.title, group: w.group.name, status: w.status, inPlace: f.inPlace, working: w.working, folder: f.folder, path: w.path, current: f.current, dated: w.status === "draft" && Boolean(datedOf(readFileSync(join(root, w.path), "utf8"))) }
  })
  const texts: Text[] = []
  /** cannot be read as a write-up: any file named in there may be used */
  const odd: { path: string; raw: string }[] = []
  for (const doc of docs) for (const path of new Set([doc.path, doc.current])) {
    const raw = readFileSync(join(root, path), "utf8")
    const dirs = [dirname(path).replaceAll("\\", "/")]
    // a working copy still sees the images of the article it came from
    if (path.startsWith(`${WORKING}/`)) dirs.push(dirname(doc.path).replaceAll("\\", "/"))
    try {
      texts.push({ path, doc, live: path === doc.path && !doc.inPlace, raw, uses: usesIn(raw).map((use) => {
        const options = dirs.map((d) => pathOf(d, use.target))
        const there = options.find((p) => !p.startsWith("..") && existsSync(join(root, p)))
        return { ...use, path: there ?? options[0], found: there !== undefined }
      }) })
    } catch {
      odd.push({ path, raw })
    }
  }
  return { docs, texts, odd }
}

/** the folder of the write-up an image is next to */
export const homeOf = (path: string) => path.replace(/\/assets\/.*$/, "").replace(/\/[^/]*\.[a-z]+$/i, "")
/** the write-up an image belongs to */
export const ownerOf = (docs: Doc[], path: string) => {
  const home = homeOf(path)
  return docs.find((d) => d.folder === home || `${WORKING}/${d.id}` === home || (!d.inPlace && `${PUBLISHED}/${d.id}`.toLowerCase() === home.toLowerCase()))
}

const TEXTS = /\.(md|mdx|ya?ml|json|html?|txt|css|astro|[cm]?[jt]sx?)$/i
const word = (text: string, name: string) => {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (!/[\w-]/.test(text[at - 1] ?? "") && !/\w/.test(text[at + name.length] ?? "")) return at
  }
  return -1
}
const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length
/** lines above the text itself, so a line number here is the one the editor shows */
const headLines = (raw: string) => {
  try {
    return lineOf(raw, raw.length - splitDocument(raw).body.length) - 1
  } catch {
    return 0
  }
}

/** files named somewhere without a real link to them. when in doubt, they count as used */
function mentions(root: string, images: string[], docs: ReturnType<typeof readDocs>) {
  const maybe = new Map<string, { path: string; line: number; why: "named" | "built" }[]>()
  const add = (image: string, path: string, line: number, why: "named" | "built") => maybe.set(image, [...(maybe.get(image) ?? []), { path, line, why }])
  const read = new Map(docs.texts.map((t) => [t.path, rest(t.raw, t.uses)]))
  const content = [...filesIn(root, "drafts"), ...filesIn(root, PUBLISHED)].filter((p) => TEXTS.test(p) && basename(p) !== "base.txt")
  const code = filesIn(root, "src").filter((p) => TEXTS.test(p) && !p.startsWith("src/content/"))
  for (const path of [...content, ...code]) {
    const at = join(root, path)
    if (statSync(at).size > 1024 * 1024) continue
    const text = read.get(path) ?? readFileSync(at, "utf8")
    const near = homeOf(path)
    const doc = docs.docs.find((d) => d.path === path || d.current === path)
    // an address put together by a script could be any of them
    const above = doc ? headLines(text) : 0
    const line = (at: number) => Math.max(1, lineOf(text, at) - above)
    const built = doc ? text.search(/assets\/[^\s"'`)<]*(\$\{|\{\{|\*)/) : -1
    for (const image of images) {
      const home = homeOf(image)
      const inside = image.slice(home.length + 1)
      const mine = home === near || (doc !== undefined && ownerOf([doc], image) !== undefined)
      if (!mine && !text.includes("assets/")) continue
      const name = basename(image)
      const names = mine ? [name, encodeURI(name)] : [`${basename(home)}/${inside}`, encodeURI(`${basename(home)}/${inside}`)]
      const found = Math.max(...names.map((n) => word(text, n)))
      if (found >= 0) add(image, path, line(found), "named")
      else if (mine && built >= 0) add(image, path, line(built), "built")
    }
  }
  return maybe
}

const datedOf = (raw: string) => raw.replaceAll("\r\n", "\n").match(/^---\n([\s\S]*?)\n---/)?.[1].match(/^date:\s*\S/m)

export function readLibrary(root: string) {
  const docs = readDocs(root)
  const images = imagePaths(root)
  const maybe = mentions(root, images, docs)
  const where = (t: Text): Where => ({ id: t.doc.id, title: t.doc.title, status: t.doc.status, live: t.live, working: t.path.startsWith(`${WORKING}/`) })
  const uses = new Map<string, Occurrence[]>()
  const missing: (Occurrence & { target: string; path: string; near: string[] })[] = []
  for (const t of docs.texts) for (const u of t.uses) {
    const at = { ...where(t), n: u.n, kind: u.kind, alt: u.alt, line: u.line }
    if (u.found) uses.set(u.path, [...(uses.get(u.path) ?? []), at])
    // a link to some other file is for the publishing checks. here it is about images
    else if (u.kind !== "link" || IMAGE.test(u.path)) missing.push({ ...at, target: u.target, path: u.path, near: images.filter((p) => ownerOf([t.doc], p)) })
  }

  const facts = new Map(images.map((path) => [path, known(root, path)]))
  const files = images.map((path) => {
    const { hash, look: seen, size, modified } = facts.get(path)!
    const owner = ownerOf(docs.docs, path)
    const mine = uses.get(path) ?? []
    return {
      path, name: basename(path), hash, size, modified,
      format: seen?.format ?? (path.split(".").at(-1)!.toLowerCase() as string),
      /** a kind studio can show and change */
      editable: Boolean(seen && !seen.broken),
      width: seen?.width, height: seen?.height, animated: seen?.animated ?? false,
      hidden: seen?.hidden ?? [],
      public: path.startsWith("src/"),
      /** whether others could have seen it: what redacting it now cannot take back */
      seen: path.startsWith("src/") || images.some((p) => p !== path && p.startsWith("src/") && (facts.get(p)!.hash === hash || (owner && ownerOf([owner], p) && basename(p) === basename(path)))) ? "now" as const
        : owner?.status === "draft" && owner.dated ? "maybe" as const : undefined,
      /** a change of yours to a published write-up, not public yet */
      working: path.startsWith(`${WORKING}/`),
      owner: owner && { id: owner.id, title: owner.title, group: owner.group, status: owner.status },
      ref: `./${path.slice(homeOf(path).length + 1)}`,
      uses: mine,
      maybe: maybe.get(path) ?? [],
      shared: new Set(mine.map((u) => u.id)).size > 1,
      // the next version of a published image is not a second copy of it
      copies: images.filter((p) => p !== path && facts.get(p)!.hash === hash && !(owner && ownerOf([owner], p) && basename(p) === basename(path))),
    }
  })
  return { ...docs, files, missing }
}
export type Library = ReturnType<typeof readLibrary>
export type MediaFile = Library["files"][number]

/** the bytes of an image in the library, and of nothing else */
export function imageBytes(root: string, path: string) {
  if (!imagePaths(root).includes(path)) return undefined
  return createStore(root).read(path)
}
