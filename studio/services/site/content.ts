/*
  The website's words and links as studio works on them.

  applied   data/site-content.json, what this computer's website is built from
  draft     .studio/site-draft.json, yours alone until you apply it
  online    whatever you last committed and pushed. studio cannot see that unless you ask it to look

  A draft remembers the applied version it started from. If the file was changed
  somewhere else since, the parts you did not touch are taken from the file.
*/
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { check, ESSENTIAL, PAGES, type Content, type Problem } from "../../../src/lib/site-schema"
import { Conflict, createStore, setAside, sha256, writeAtomic } from "../../server/store"
import { Invalid } from "../backup"
import { listWriteups } from "../writeups"
import { fieldName } from "./names"
import { listProjects } from "./projects"
import { tokenOf } from "./transaction"
import type { Changes } from "../journal"

export const FILE = "data/site-content.json"
const DRAFT = ".studio/site-draft.json"
const MEDIA = ".studio/site-media"
const MAX = 200_000

type Draft = { base: Content; content: Content }
export const write = (content: Content) => Buffer.from(`${JSON.stringify(content, null, 2)}\n`)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/** the newest snapshot that still fits the rules, for a file that was broken by hand */
function lastGood(root: string) {
  const store = createStore(root)
  for (const name of store.snapshots(FILE)) {
    try {
      const { content } = check(JSON.parse(store.readSnapshot(FILE, name).toString("utf8")))
      if (content) return { name, content }
    } catch {
      // an older one then
    }
  }
}

export function readApplied(root: string): { content?: Content; problems: Problem[] } {
  if (!existsSync(join(root, FILE))) return { problems: [{ path: "", message: `${FILE} is missing` }] }
  try {
    return check(JSON.parse(readFileSync(join(root, FILE), "utf8").replace(/^\uFEFF/, "")))
  } catch {
    return { problems: [{ path: "", message: `${FILE} is not valid JSON` }] }
  }
}

const draftText = (root: string) => (existsSync(join(root, DRAFT)) ? readFileSync(join(root, DRAFT), "utf8") : "")
const revOf = (text: string) => (text ? sha256(text) : "")

const isDraft = (draft: unknown) => isObject(draft) && isObject(draft.base) && isObject(draft.content)

function readDraft(root: string): Draft | undefined {
  const text = draftText(root)
  if (!text) return undefined
  try {
    const draft = JSON.parse(text) as Draft
    if (isDraft(draft)) return draft
  } catch {
    // a half written draft is not worth more than the applied words
  }
  return undefined
}

/** the draft's changes on top of what the file says now. both changed: the draft, and you are told */
export function merge(base: unknown, current: unknown, draft: unknown, path = "", both: string[] = []): unknown {
  if (same(draft, base)) return current
  if (same(current, base) || same(current, draft)) return draft
  if (isObject(base) && isObject(current) && isObject(draft)) {
    const keys = [...new Set([...Object.keys(draft), ...Object.keys(current)])]
    return Object.fromEntries(keys.map((k) => [k, merge(base[k], current[k], draft[k], path ? `${path}.${k}` : k, both)]).filter(([, v]) => v !== undefined))
  }
  both.push(path)
  return draft
}

/* ---- what is different, in words ---- */

export type Change = { area: Area; field: string; before: string; after: string }
type Area = "words" | "navigation" | "sections" | "statistics" | "projects" | "sharing"

const areaOf = (path: string): Area =>
  /^(header|profiles|footer\.links|home\.links)/.test(path) ? "navigation"
  : path.startsWith("home.sections") ? "sections"
  : path.startsWith("stats") ? "statistics"
  : path.startsWith("projects") ? "projects"
  : path.startsWith("social") ? "sharing"
  : "words"

const SECTION_NAMES: Record<string, string> = { links: "links under the intro", activity: "activity calendar", writeups: "recent write-ups", stats: "public numbers" }
const linkText = (l: Record<string, unknown>) => `${l.label} → ${l.href ?? `your ${l.profile} profile`}${"show" in l && !l.show ? " (hidden)" : ""}`
function listText(path: string, list: unknown[]) {
  return list.map((item) => {
    if (typeof item === "string") return item
    const o = item as Record<string, unknown>
    if (path.endsWith("sections")) return `${SECTION_NAMES[o.id as string] ?? o.id}${o.show ? "" : " (hidden)"}`
    return linkText(o)
  }).join("\n")
}

export function differences(before: unknown, after: unknown, path = ""): Change[] {
  if (same(before, after)) return []
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((k) => differences(before[k], after[k], path ? `${path}.${k}` : k))
  }
  const show = (v: unknown) => (v === undefined ? "" : Array.isArray(v) ? listText(path, v) : typeof v === "boolean" ? (v ? "shown" : "not shown") : String(v))
  return [{ area: areaOf(path), field: path, before: show(before), after: show(after) }]
}

/* ---- things worth saying before they go out ---- */

function routes(root: string) {
  const known = new Set(PAGES)
  for (const w of listWriteups(root)) if (w.status !== "draft") known.add(`/writeups/${w.id}`)
  for (const name of ["cryptohack", "pwncollege", "picoctf", "portswigger", "tryhackme", "htb"]) known.add(`/solved/${name}`)
  return known
}

export function warningsFor(root: string, content: Content) {
  const known = routes(root)
  const out: string[] = []
  const inside = [
    ...content.header.filter((l) => l.show), ...content.footer.links.filter((l) => l.show), ...content.home.links.filter((l) => l.show),
    content.home.cards.school.link, content.home.cards.ctf.link,
  ]
  const broken = new Set(inside.flatMap((l) => {
    const to = l.href
    if (!to?.startsWith("/")) return []
    const path = to.split(/[?#]/)[0].replace(/(.)\/$/, "$1")
    return known.has(path) || path.startsWith("/tags/") || /\.(xml|txt|pdf|png|svg|ico)$/.test(path) ? [] : [`${l.label} points at ${to}, and there is no such page`]
  }))
  out.push(...broken)
  for (const page of ESSENTIAL) {
    if (!content.header.some((l) => l.show && l.href === page)) out.push(`the header no longer leads to ${page}`)
  }
  if (content.home.sections.every((s) => !s.show)) out.push("every section of the home page is hidden")
  if (!content.home.bio.includes("{")) out.push("the bio has no words that open a card")
  if (!content.profiles.some((p) => p.href.startsWith("https://github.com/"))) out.push("there is no github profile, so the card about you loses its picture and handle")
  if (content.home.sections.find((s) => s.id === "stats")?.show && !["radar", "categories", "platforms", "competitions"].some((k) => content.stats[k as "radar"])) {
    out.push("the numbers section is switched on but no chart is chosen, so it shows nothing")
  }
  return out
}

/* ---- the draft ---- */

export function siteState(root: string) {
  const applied = readApplied(root)
  const draft = readDraft(root)
  const current = applied.content
  const both: string[] = []
  const content = draft ? (current ? (merge(draft.base, current, draft.content, "", both) as Content) : draft.content) : current
  const changes = current && content ? differences(current, content) : []
  return {
    content,
    applied: current,
    rev: revOf(draftText(root)),
    hasDraft: Boolean(draft) && changes.length > 0,
    broken: current ? undefined : { problems: applied.problems, recover: lastGood(root)?.name },
    problems: content ? check(content).problems : [],
    warnings: content ? warningsFor(root, content) : [],
    outside: draft && current && !same(draft.base, current) ? differences(draft.base, current).map((c) => c.field) : [],
    both,
    changes,
    versions: createStore(root).snapshots(FILE),
    projects: listProjects(root),
  }
}

export function saveDraft(root: string, content: unknown, rev: string) {
  if (revOf(draftText(root)) !== rev) throw new Conflict("the draft was changed in another tab. reload this page before you go on")
  if (!isObject(content)) throw new Invalid("that is not the site's content")
  const current = readApplied(root).content
  const old = readDraft(root)
  const base = old && current ? (merge(old.base, current, old.base) as Content) : (current ?? old?.base ?? (content as Content))
  // saved as typed, even while something in it is not right yet. applying checks it
  const next = current && old ? (merge(old.base, current, content) as Content) : (content as Content)
  const text = JSON.stringify({ base, content: next }, null, 2)
  if (text.length > MAX) throw new Invalid("that is more text than the site page takes")
  // an unreadable draft is not shown, and not lost either
  setAside(join(root, DRAFT), isDraft)
  if (current && same(next, current)) rmSync(join(root, DRAFT), { force: true })
  else writeAtomic(join(root, DRAFT), text)
  return siteState(root)
}

export function discardDraft(root: string, rev: string) {
  if (revOf(draftText(root)) !== rev) throw new Conflict("the draft was changed in another tab. reload this page before you go on")
  rmSync(join(root, DRAFT), { force: true })
  rmSync(join(root, MEDIA), { recursive: true, force: true })
  return siteState(root)
}

/** an earlier applied version becomes the draft, to be looked at before it is applied */
export function useVersion(root: string, name: string, rev: string) {
  const text = createStore(root).readSnapshot(FILE, name).toString("utf8")
  const { content } = check(JSON.parse(text))
  if (!content) throw new Invalid("that version does not fit today's rules, so studio cannot open it")
  if (revOf(draftText(root)) !== rev) throw new Conflict("the draft was changed in another tab. reload this page before you go on")
  const current = readApplied(root).content
  setAside(join(root, DRAFT), isDraft)
  writeAtomic(join(root, DRAFT), JSON.stringify({ base: current ?? content, content }, null, 2))
  return siteState(root)
}

/* ---- the social picture ---- */

/** kept privately until applied. its name comes from its contents */
export function keepPicture(root: string, bytes: Buffer, format: "png" | "jpg" | "webp") {
  const name = `card-${sha256(bytes).slice(0, 12)}.${format}`
  writeAtomic(join(root, MEDIA, name), bytes)
  return `data/site-media/${name}`
}

export function pictureBytes(root: string, path: string) {
  if (!/^data\/site-media\/[a-z0-9-]+\.(png|jpg|webp)$/.test(path)) throw new Invalid("not a picture of the site")
  const name = path.split("/").at(-1)!
  for (const at of [join(root, MEDIA, name), join(root, path)]) if (existsSync(at)) return readFileSync(at)
}

/* ---- applying ---- */

export function plannedChanges(root: string) {
  const state = siteState(root)
  const changes: Changes = new Map()
  const errors = [...state.problems.map((p) => `${fieldName(p.path)}: ${p.message}`)]
  if (state.content && (state.broken || state.changes.length)) {
    changes.set(FILE, write(state.content))
    const image = state.content.social?.image
    if (image && createStore(root).hash(image) === null) {
      const bytes = pictureBytes(root, image)
      if (bytes) changes.set(image, bytes)
      else errors.push("the social picture is not there any more. choose it again")
    }
  }
  return {
    changes,
    review: { fields: state.changes, warnings: state.warnings, errors, technical: state.problems.map((p) => p.path), outside: state.outside, both: state.both, files: [...changes.keys()] },
    token: tokenOf(root, changes),
  }
}

export function applied(root: string) {
  rmSync(join(root, DRAFT), { force: true })
  rmSync(join(root, MEDIA), { recursive: true, force: true })
}

export const hashOfContent = (content: Content) => sha256(JSON.stringify(content)).slice(0, 16)
