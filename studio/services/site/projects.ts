/*
  Projects. A draft lives in drafts/_projects/<slug>/, which git ignores and the
  website never reads. Publishing copies the text and only the pictures it uses to
  src/content/projects/<slug>/. Editing a published project makes a private copy
  first, so nothing public changes until you publish again.
*/
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isHref } from "../../../src/lib/site-schema"
import { PROJECT_STATUS } from "../../../src/lib/project-status"
import { Conflict, createStore, sha256 } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"
import { joinDocument, readHead, splitDocument } from "../frontmatter"
import type { Changes } from "../journal"
import { prune } from "../writeups"
import { tokenOf } from "./transaction"

export const DRAFTS = "drafts/_projects"
export const PUBLISHED = "src/content/projects"
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/
const IMAGE = /^[a-z0-9][a-z0-9-]{0,79}\.(png|jpg|gif|webp)$/

export type Meta = {
  name: string
  description: string
  stack: string[]
  categories: string[]
  tags: string[]
  github: string
  demo: string
  status: string
  startDate: string
  endDate: string
  team: boolean
  role: string
  contributions: string
  featured: boolean
  image: string
  gallery: string[]
}
const LISTS = ["stack", "categories", "tags", "gallery"] as const
const TEXTS = ["name", "description", "github", "demo", "status", "startDate", "endDate", "role", "contributions", "image"] as const
const blank = (): Meta => ({ name: "", description: "", stack: [], categories: [], tags: [], github: "", demo: "", status: "", startDate: "", endDate: "", team: false, role: "", contributions: "", featured: false, image: "", gallery: [] })

const must = (slug: string) => {
  if (!SLUG.test(slug)) throw new Invalid("the slug needs lowercase letters, numbers and dashes")
  return slug
}
const textPath = (top: string, slug: string) => `${top}/${slug}/index.md`

const slugsIn = (root: string, top: string) =>
  existsSync(join(root, top))
    ? readdirSync(join(root, top), { withFileTypes: true }).filter((d) => d.isDirectory() && SLUG.test(d.name) && existsSync(join(root, textPath(top, d.name)))).map((d) => d.name)
    : []

const picturesIn = (root: string, top: string, slug: string) =>
  existsSync(join(root, top, slug)) ? readdirSync(join(root, top, slug)).filter((n) => IMAGE.test(n)).sort() : []

const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" ? value.slice(0, 10) : "")

function parse(text: string): { meta: Meta; body: string } {
  const { head, body } = splitDocument(text)
  const data = readHead(head)
  const meta = blank()
  for (const key of TEXTS) meta[key] = key.endsWith("Date") ? day(data[key]) : String(data[key] ?? "")
  for (const key of LISTS) meta[key] = Array.isArray(data[key]) ? (data[key] as unknown[]).map(String) : []
  meta.image = meta.image.replace(/^\.\//, "")
  meta.team = data.team === true
  meta.featured = data.featured === true
  return { meta, body }
}

function document({ meta, body }: { meta: Meta; body: string }) {
  const lines: string[] = []
  const add = (key: string, value: unknown) => lines.push(`${key}: ${JSON.stringify(value)}`)
  add("name", meta.name)
  add("description", meta.description)
  for (const key of ["stack", "categories", "tags"] as const) if (meta[key].length) add(key, meta[key])
  for (const key of ["github", "demo", "status", "role", "contributions"] as const) if (meta[key]) add(key, meta[key])
  // the card on the projects page links here
  const link = meta.demo || meta.github
  if (link) add("link", link)
  for (const key of ["startDate", "endDate"] as const) if (meta[key]) lines.push(`${key}: ${meta[key]}`)
  if (meta.team) add("team", true)
  if (meta.featured) add("featured", true)
  if (meta.image) add("image", `./${meta.image}`)
  if (meta.gallery.length) add("gallery", meta.gallery)
  return joinDocument({ bom: "", head: lines.join("\n"), gap: "\n", body: body.replace(/\r\n/g, "\n"), eol: "\n" })
}

/** what the person sent, held to the shapes above. a draft may still be missing things */
function cleaned(input: unknown, pictures: string[]): Meta {
  const data = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  const meta = blank()
  const short = (value: unknown, max: number) => {
    const text = String(value ?? "")
    if (text.length > max) throw new Invalid(`one of the fields is longer than ${max} characters`)
    return text.replace(/[\u0000-\u001f]+/g, " ")
  }
  for (const key of TEXTS) meta[key] = short(data[key], key === "contributions" ? 2000 : 300).trim()
  for (const key of LISTS) {
    const list = Array.isArray(data[key]) ? data[key] : []
    if (list.length > 40) throw new Invalid(`too many ${key}`)
    meta[key] = [...new Set(list.map((v) => short(v, 60).trim()).filter(Boolean))]
  }
  for (const key of ["github", "demo"] as const) {
    if (meta[key] && !(meta[key].startsWith("https://") && isHref(meta[key]))) throw new Invalid(`the ${key} address has to start with https://`)
  }
  for (const key of ["startDate", "endDate"] as const) {
    if (meta[key] && !(/^\d{4}-\d{2}-\d{2}$/.test(meta[key]) && new Date(`${meta[key]}T00:00:00Z`).toISOString().startsWith(meta[key]))) throw new Invalid("dates look like 2026-03-31")
  }
  if (meta.status && !(PROJECT_STATUS as readonly string[]).includes(meta.status)) throw new Invalid("unknown status")
  meta.team = data.team === true
  meta.featured = data.featured === true
  if (meta.image && !pictures.includes(meta.image)) meta.image = ""
  meta.gallery = meta.gallery.filter((name) => pictures.includes(name))
  return meta
}

export function listProjects(root: string) {
  const drafts = slugsIn(root, DRAFTS)
  const published = slugsIn(root, PUBLISHED)
  return [...new Set([...drafts, ...published])].sort().map((slug) => {
    const top = drafts.includes(slug) ? DRAFTS : PUBLISHED
    let meta = blank()
    let broken = false
    try {
      meta = parse(readFileSync(join(root, textPath(top, slug)), "utf8")).meta
    } catch {
      broken = true
    }
    const state = !published.includes(slug) ? "draft" : drafts.includes(slug) ? "changed" : "published"
    return { slug, name: meta.name || slug, description: meta.description, status: meta.status, featured: meta.featured, startDate: meta.startDate, state, broken }
  })
}

export function openProject(root: string, slug: string) {
  must(slug)
  const drafts = slugsIn(root, DRAFTS).includes(slug)
  const published = slugsIn(root, PUBLISHED).includes(slug)
  if (!drafts && !published) throw new Invalid("there is no such project")
  const top = drafts ? DRAFTS : PUBLISHED
  const text = readFileSync(join(root, textPath(top, slug)), "utf8")
  return { slug, state: !published ? "draft" : drafts ? "changed" : "published", hash: sha256(text), pictures: picturesIn(root, top, slug), ...parse(text) }
}

function writeDraft(root: string, path: string, data: string | Uint8Array, expect: string | null) {
  requireIgnored(root, [path])
  createStore(root).write(path, data, { expect })
}

export function createProject(root: string, name: string, slug: string) {
  must(slug)
  if (!name.trim()) throw new Invalid("the project needs a name")
  if (slugsIn(root, DRAFTS).includes(slug) || slugsIn(root, PUBLISHED).includes(slug) || existsSync(join(root, PUBLISHED, `${slug}.md`))) {
    throw new Invalid(`there is already a project at ${slug}`)
  }
  writeDraft(root, textPath(DRAFTS, slug), document({ meta: { ...blank(), name: name.trim() }, body: "" }), null)
  return { slug }
}

/** the private copy of a published project, made the first time you change it */
function ensureDraft(root: string, slug: string) {
  if (slugsIn(root, DRAFTS).includes(slug)) return
  const store = createStore(root)
  for (const name of picturesIn(root, PUBLISHED, slug)) {
    const to = `${DRAFTS}/${slug}/${name}`
    writeDraft(root, to, store.read(`${PUBLISHED}/${slug}/${name}`), store.hash(to))
  }
  writeDraft(root, textPath(DRAFTS, slug), store.read(textPath(PUBLISHED, slug)), null)
}

export function saveProject(root: string, slug: string, input: { meta?: unknown; body?: unknown; hash?: unknown }) {
  const open = openProject(root, slug)
  if (input.hash !== open.hash) throw new Conflict("this project was changed somewhere else. open it again")
  const body = String(input.body ?? "")
  if (body.length > 200_000) throw new Invalid("the description is too long")
  const meta = cleaned(input.meta, open.pictures)
  const text = document({ meta, body })
  if (document({ meta: open.meta, body: open.body }) === text) return open
  ensureDraft(root, slug)
  writeDraft(root, textPath(DRAFTS, slug), text, createStore(root).hash(textPath(DRAFTS, slug)))
  return openProject(root, slug)
}

export function addPicture(root: string, slug: string, name: string, format: string, bytes: Uint8Array) {
  openProject(root, slug)
  ensureDraft(root, slug)
  const stem = name.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "image"
  let file = `${stem}.${format}`
  for (let n = 2; existsSync(join(root, DRAFTS, slug, file)); n++) file = `${stem}-${n}.${format}`
  writeDraft(root, `${DRAFTS}/${slug}/${file}`, bytes, null)
  return { name: file }
}

export function pictureOf(root: string, slug: string, name: string) {
  must(slug)
  if (!IMAGE.test(name)) throw new Invalid("not a picture of this project")
  for (const top of [DRAFTS, PUBLISHED]) if (existsSync(join(root, top, slug, name))) return readFileSync(join(root, top, slug, name))
  throw new Invalid("that picture is not there any more")
}

export function duplicateProject(root: string, slug: string) {
  const source = openProject(root, slug)
  const top = source.state === "published" ? PUBLISHED : DRAFTS
  const taken = new Set([...slugsIn(root, DRAFTS), ...slugsIn(root, PUBLISHED)])
  let next = `${slug}-copy`
  for (let n = 2; taken.has(next); n++) next = `${slug}-copy-${n}`
  const store = createStore(root)
  for (const name of source.pictures) writeDraft(root, `${DRAFTS}/${next}/${name}`, store.read(`${top}/${slug}/${name}`), null)
  writeDraft(root, textPath(DRAFTS, next), document({ meta: { ...source.meta, name: `${source.meta.name} (copy)`, featured: false }, body: source.body }), null)
  return { slug: next }
}

/** only the private copy: a published project is unpublished first */
export function removeDraft(root: string, slug: string) {
  must(slug)
  if (!slugsIn(root, DRAFTS).includes(slug)) throw new Invalid("there is no private copy to remove. unpublish the project first")
  const store = createStore(root)
  for (const name of [...picturesIn(root, DRAFTS, slug), "index.md"]) {
    const path = `${DRAFTS}/${slug}/${name}`
    store.trash(path, store.hash(path)!)
  }
  prune(root, `${DRAFTS}/${slug}`)
  return {}
}

/** the pictures a published project needs: its cover, its gallery and the ones its text shows */
const used = (meta: Meta, body: string, pictures: string[]) =>
  pictures.filter((name) => name === meta.image || meta.gallery.includes(name) || body.includes(name))

export type ProjectAction = "publish" | "unpublish"

export function planProject(root: string, slug: string, action: ProjectAction) {
  const open = openProject(root, slug)
  const store = createStore(root)
  const changes: Changes = new Map()
  const errors: string[] = []
  const warnings: string[] = []
  const publicFiles = [...picturesIn(root, PUBLISHED, slug), "index.md"].filter((n) => existsSync(join(root, PUBLISHED, slug, n)))

  if (action === "publish") {
    if (open.state === "published") errors.push("there is nothing new to publish")
    const { meta, body } = open
    if (!meta.name.trim()) errors.push("give the project a name")
    if (!meta.description.trim()) errors.push("write the short description: it is what the card says")
    if (!meta.demo && !meta.github) errors.push("add a github or live demo address: the card links there")
    if (meta.startDate && meta.endDate && meta.endDate < meta.startDate) errors.push("it ends before it starts")
    if (/(flag|ctf)\{[^}]+\}/i.test(`${body} ${meta.description} ${meta.contributions}`)) warnings.push("something in the text looks like a flag")
    if (body.trim()) warnings.push("the long description, gallery and role are saved with the project but not shown yet: the project page is still to be designed")
    const keep = used(meta, body, open.pictures)
    for (const name of keep) changes.set(`${PUBLISHED}/${slug}/${name}`, store.read(`${DRAFTS}/${slug}/${name}`))
    changes.set(textPath(PUBLISHED, slug), store.read(textPath(DRAFTS, slug)))
    for (const name of publicFiles) if (name !== "index.md" && !keep.includes(name)) changes.set(`${PUBLISHED}/${slug}/${name}`, null)
    // the private copy goes away once it is what the website has
    for (const name of [...open.pictures, "index.md"]) changes.set(`${DRAFTS}/${slug}/${name}`, null)
  } else {
    if (open.state === "draft") errors.push("this project is not published")
    for (const name of publicFiles) {
      const from = `${PUBLISHED}/${slug}/${name}`
      const to = `${DRAFTS}/${slug}/${name}`
      // a newer private copy stays as it is
      if (!existsSync(join(root, to))) changes.set(to, store.read(from))
      changes.set(from, null)
    }
    warnings.push("files you already pushed stay in the history of your public repository")
  }

  const same = [...changes].filter(([path, data]) => data && store.hash(path) === sha256(data))
  for (const [path] of same) changes.delete(path)
  requireIgnored(root, [...changes.keys()])
  return { changes, review: { name: open.meta.name, action, errors, warnings, files: [...changes.keys()] }, token: tokenOf(root, changes) }
}
