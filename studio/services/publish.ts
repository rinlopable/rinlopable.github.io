/*
  Publishing on this machine only: it prepares the files you then commit.

  Each action is first worked out as a list of file changes, which is what the
  review screen shows. Running it saves the old contents to a journal, writes,
  builds the site, and puts everything back if anything fails. A journal left
  behind by a crash can be finished or undone. No git, no deployment.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import config from "../../astro.config"
import { frontmatter } from "../../scripts/writeups"
import { dayIn, eventSlug, parseEntries } from "../../src/lib/activity"
import { competitions } from "../../src/lib/competitions"
import { eventId, folderFor, lostEvent, publicFiles, type CtfEvent, type PublicEvent } from "../../src/lib/ctfd"
import { Conflict, createStore, hold, letGo, sha256 } from "../server/store"
import { damaged, textProblem } from "../../src/lib/shapes"
import { createBackup, Damaged, Invalid, requireIgnored, resolveBackupDir } from "./backup"
import { checkArticle, localPath, references, relativeLink, type Check } from "./checks"
import { readAliases } from "./import/aliases"
import { explain } from "./failure"
import { joinDocument, patchFrontmatter, readHead, splitDocument } from "./frontmatter"
import { places } from "./history"
import { effects } from "./publishing"
import { type Changes, createJournal, requireQuiet } from "./journal"
import { HIDDEN, look, telling } from "./media/image"
import { pathOf } from "./media/refs"
import { json, liveOf, readFile, relink } from "./practice/files"
import { publishingRules } from "./upcoming/service"
import { ctfEvents, filesIn, find, listWriteups, PUBLISHED, solveList, WORKING } from "./writeups"
import { once, snapshot } from "../server/snapshot"

export type Action = "publish" | "update" | "unpublish"
export type Request = { id: string; action: Action; date?: string; slug?: string; markUpdated?: boolean; solve?: string }

export const SOLVES = "data/competitions.json"
export const CALENDAR = "data/activity/ctf-solved.json"
export const PRIVATE_LIST = "data/activity/private/ctfd.json"
/** "none of these", said out loud */
export const NO_SOLVE = "none"
const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i

const read = (root: string, path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path)) : null)
const textOf = (root: string, path: string) => read(root, path)?.toString("utf8")
const isDraftText = (text: string) => {
  const data = frontmatter(text)
  return !data || (data.draft !== undefined && data.draft !== false)
}
const idOf = (path: string, top: string) =>
  path.slice(top.length + 1).replace(/\.md$/, "").replace(/\/index$/, "").toLowerCase()

/** the frontmatter of a published write-up, or nothing for a draft or no file */
function publicHead(content: Buffer | null | undefined) {
  if (!content) return null
  const text = content.toString("utf8")
  return isDraftText(text) ? null : frontmatter(text)!
}

/** the published write-ups as they will be once `changes` are on disk */
function publishedAfter(root: string, changes: Changes) {
  const paths = new Set([...once(`published:${root}`, () => filesIn(root, PUBLISHED)), ...[...changes.keys()].filter((p) => p.startsWith(`${PUBLISHED}/`))])
  return [...paths].flatMap((path) => {
    const inside = path.slice(PUBLISHED.length + 1)
    if (!path.endsWith(".md") || inside.split("/").some((p) => p.startsWith("_"))) return []
    // a plan asks this several times over: what is on disk is parsed once for all of them
    const data = changes.has(path) ? publicHead(changes.get(path)) : once(`head:${root}/${path}`, () => publicHead(read(root, path)))
    return data ? [{ id: idOf(path, PUBLISHED), data }] : []
  })
}

export { json }

/** writes only what differs, ignoring line endings */
function changeText(root: string, changes: Changes, path: string, next: Buffer) {
  if (textOf(root, path)?.replaceAll("\r\n", "\n") !== next.toString("utf8").replaceAll("\r\n", "\n")) changes.set(path, next)
}

/** the public competition files, made the same way as `bun run activity:ctfd` makes them */
function competitionFiles(root: string, changes: Changes, renamed: [string, string] | undefined, checks: Check[], time?: { uid: string; time: string }) {
  const events = structuredClone(ctfEvents(root)) as CtfEvent[]
  if (!events.length) return
  let touched = false
  for (const solve of events.flatMap((e) => e.solves)) {
    if (renamed && solve.writeup === renamed[0]) {
      solve.writeup = renamed[1]
      touched = true
    }
    if (time && solve.uid === time.uid) {
      solve.time = time.time
      touched = true
    }
  }
  if (touched) changes.set(PRIVATE_LIST, json(events))
  publicLists(root, changes, events, checks)
}

/** whether the public files know solves this list does not: then nothing may be built on it */
export function lostFrom(root: string, events: CtfEvent[]) {
  let published: PublicEvent[]
  const content = textOf(root, SOLVES) ?? "[]"
  const problem = textProblem(SOLVES, content)
  if (problem) throw new Damaged(damaged(SOLVES, problem))
  published = JSON.parse(content.replace(/^\uFEFF/, "")) as PublicEvent[]
  return lostEvent(events, published)
}

/** what the website gets from this list, with the write-ups as they will be. `before` is the list it came from */
export function publicLists(root: string, changes: Changes, events: CtfEvent[], checks: Check[], before = events) {
  if (events.some((e) => e.solves.some((s) => !s.uid))) {
    checks.push({ level: "error", message: "some recorded solves have no id yet. run `bun run activity:ctfd` once, then try again" })
    return
  }
  const lost = lostFrom(root, before)
  if (lost) {
    checks.push({ level: "error", message: `your private solve list is missing solves of "${lost.name}". restore it from a backup first` })
    return
  }

  const writeups = publishedAfter(root, changes).map(({ id, data }) => ({
    id,
    title: String(data.title ?? ""),
    uid: typeof data.uid === "string" ? data.uid : undefined,
    category: typeof data.category === "string" ? data.category : undefined,
    archive: data.archive === true,
  }))
  // an archived write-up is never about a recorded competition solve
  const { competitions: publicList, calendar } = publicFiles(events, writeups.filter((w) => !w.archive))
  // no solves anywhere: the same as having no such file
  if (publicList.length) changeText(root, changes, SOLVES, json(publicList))
  else if (textOf(root, SOLVES) !== undefined) changes.set(SOLVES, null)
  changeText(root, changes, CALENDAR, json(parseEntries(calendar)))

  // the folder's own event name, so a write-up is matched to its competition
  const names = new Map(writeups.map((w) => {
    const slug = w.id.split("/")[0]
    const name = [`${PUBLISHED}/${slug}/event.yaml`, `drafts/${slug}/event.yaml`].map((p) => yamlOf(textOf(root, p))?.name).find(Boolean)
    return [slug, typeof name === "string" ? name : slug]
  }))
  const rows = writeups.map((w) => ({
    id: w.id,
    uid: w.uid,
    archive: w.archive,
    title: w.title,
    href: `/writeups/${w.id}`,
    category: w.category ?? "misc",
    slug: w.id.split("/")[0],
    event: names.get(w.id.split("/")[0]) ?? w.id.split("/")[0],
  }))
  for (const warning of competitions(publicList, rows).warnings) checks.push({ level: "warning", message: `possible double count: ${warning}` })
}

const yamlOf = (text: string | undefined) => (text === undefined ? undefined : (Bun.YAML.parse(text) as Record<string, unknown> | null) ?? {})
const orderOf = (data: Record<string, unknown> | undefined) =>
  Array.isArray(data?.order) ? (data.order as unknown[]).map(String) : []

/** the public event.yaml: its order names published write-ups only, and never the team */
function eventFile(root: string, changes: Changes, event: string, renamed: [string, string] | undefined, checks: Check[]) {
  const path = `${PUBLISHED}/${event}/event.yaml`
  const draftPath = `drafts/${event}/event.yaml`
  const current = textOf(root, path)
  const draft = textOf(root, draftPath)
  const published = publishedAfter(root, changes).flatMap(({ id }) => (id.startsWith(`${event}/`) ? [id.slice(event.length + 1)] : []))
  const rename = (slug: string) => (renamed && slug === renamed[0].split("/")[1] ? renamed[1].split("/")[1] : slug)
  const wanted = [...new Set([...orderOf(yamlOf(draft)), ...orderOf(yamlOf(current))].map(rename))]

  if (!published.length) {
    // nothing public is left in this group: keep its details with the drafts
    if (current !== undefined) {
      if (draft === undefined) changes.set(draftPath, Buffer.from(current))
      changes.set(path, null)
    }
    return
  }
  const source = current ?? draft
  if (source === undefined) return
  const order = wanted.length ? [...wanted.filter((s) => published.includes(s)), ...published.filter((s) => !wanted.includes(s)).sort()] : []
  const hidden = wanted.filter((s) => !published.includes(s))
  if (hidden.length) checks.push({ level: "info", message: `left out of the public event file because they are not published: ${hidden.join(", ")}` })
  if (yamlOf(source)!.team !== undefined) checks.push({ level: "info", message: "the team name is not copied to the public event file" })

  const patched = patchFrontmatter(source.replaceAll("\r\n", "\n").replace(/\n+$/, ""), {
    team: undefined,
    order: order.length ? order : undefined,
  })
  changeText(root, changes, path, Buffer.from(`${patched}\n`))
  // unpublishing needs the full order to stay somewhere private
  if (draft === undefined && current !== undefined && hidden.length) changes.set(draftPath, Buffer.from(current))
}

const headCover = (head: string) => {
  try {
    const { cover } = readHead(head)
    return typeof cover === "string" ? cover : ""
  } catch {
    return ""
  }
}

const day = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" && value ? value.slice(0, 10) : undefined

export function privateNames(root: string, event: string) {
  const names: string[] = []
  for (const path of [`drafts/${event}/event.yaml`, `${PUBLISHED}/${event}/event.yaml`]) {
    const team = yamlOf(textOf(root, path))?.team
    if (typeof team === "string") names.push(team)
  }
  for (const e of ctfEvents(root)) if (e.team && folderFor(e) === event) names.push(e.team)
  for (const account of Object.values(readFile<Record<string, { username?: string }>>(root, "data/activity/private/accounts.json", {}))) {
    if (account?.username) names.push(account.username)
  }
  // your own names are for finding your sections, not for readers
  return [...new Set([...names, ...readAliases(root)])]
}

/** `together`: ids going out in the same batch, so they may name each other. `numbers: false` skips counting */
export type PlanOptions = { together?: Set<string>; numbers?: boolean }

export const plan = (...args: Parameters<typeof planNow>) => snapshot(() => planNow(...args))

function planNow(root: string, input: Request, now: Date, { together = new Set<string>(), numbers: counting = true }: PlanOptions = {}) {
  const { id, action } = input
  const doc = find(root, id)
  const changes: Changes = new Map()
  const checks: Check[] = []
  const add = (level: Check["level"], message: string) => checks.push({ level, message })

  const inSrc = doc.path.startsWith(`${PUBLISHED}/`)
  const live = doc.status === "published"
  if (action === "publish" && live) throw new Invalid("this is already published. apply its changes instead")
  if (action !== "publish" && !live) throw new Invalid("this is not published")
  const copy = `${WORKING}/${id}/index.md`
  const working = inSrc && existsSync(join(root, copy))

  const slug = input.slug?.trim() || id.split("/")[1]
  const event = id.split("/")[0]
  const next = action === "update" ? `${event}/${slug}` : id
  const renamed: [string, string] | undefined = next !== id ? [id, next] : undefined
  if (action === "publish" && event === "captures") add("error", "it is still in “captures”. open it and choose where it belongs first")
  if (action === "update" && !working && !renamed) throw new Invalid("there are no changes to apply")
  if (action === "unpublish" && working) throw new Invalid("apply or discard the working copy first, then unpublish")
  if (renamed) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Invalid("the slug needs lowercase letters, numbers and dashes")
    add("warning", `the address changes: links to /writeups/${id}/ will stop working. there is no redirect`)
  }

  const source = working ? copy : doc.path
  const sourceFolder = doc.path.endsWith("/index.md") ? doc.path.slice(0, -"/index.md".length) : null
  const raw = readFileSync(join(root, source), "utf8")
  const parts = splitDocument(raw)
  let data: Record<string, unknown> = {}
  try {
    data = readHead(parts.head)
    if (!parts.head.trim()) add("error", "there is no frontmatter")
  } catch {
    throw new Invalid("the frontmatter cannot be read. fix it in your editor first; nothing was changed")
  }
  const body = parts.body.replaceAll("\r\n", "\n")

  const uid = typeof data.uid === "string" ? data.uid : undefined
  const solves = ctfEvents(root).flatMap((e) => e.solves.map((s) => ({ ...s, event: e.name, showNames: (e as CtfEvent).showNames })))
  const known = solveList(root)
  const free = known.filter((s) => !s.writeup)
  const linkedId = uid?.startsWith("solve:") ? uid.slice(6) : uid ? undefined : known.find((s) => s.writeup === id)?.uid
  let linked = solves.find((s) => linkedId && s.uid === linkedId)

  // nobody said which solve this is: offer the free ones, never pick one
  const inEvent = listWriteups(root).find((w) => w.id === id)!.group
  const eventIs = (s: { eventSlug: string }) => s.eventSlug === event || s.eventSlug === eventSlug(inEvent.name)
  const candidates = action !== "publish" || linked || uid || inEvent.kind !== "competition" || data.category === "notes" || data.archive === true
    ? []
    : known.some(eventIs) ? free.filter(eventIs) : free
  if (candidates.length && input.solve !== NO_SOLVE) {
    if (input.solve) {
      if (!candidates.some((s) => s.uid === input.solve)) throw new Invalid("that solve is not free to link")
      linked = solves.find((s) => s.uid === input.solve)
    } else add("error", "choose which recorded solve this is about, so it is never counted twice")
  }
  if (uid?.startsWith("solve:") && solves.length && !linked) add("error", `the linked solve does not exist: ${uid}`)
  if (uid && listWriteups(root).some((w) => w.id !== id && w.uid === uid && w.status === "published")) {
    add("error", `another published write-up already uses the id ${uid}`)
  }

  const today = dayIn(now)
  const originalDate = day(data.date) ?? (inSrc ? day(frontmatter(textOf(root, doc.path)!)?.date) : undefined)
  const date = input.date || originalDate || today
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new Invalid("the publication date must be a real date")
  }
  if (action !== "unpublish" && date > today) add("warning", "the publication date is in the future; the site shows the article right away anyway")
  if (data.archive === true && action !== "unpublish") {
    add("info", "from your ctf archive: it counts as practice, never as taking part in the event")
    if (!uid?.startsWith("practice:")) add("warning", "it isn't linked to a solve in your archive, so it adds nothing to your solve totals. link it first if it should")
  }
  if (action === "publish" && originalDate) add("info", `it keeps its earlier publication date, ${originalDate}`)

  // where images are looked for, nearest first
  const folders = [...(working ? [`${WORKING}/${id}`] : []), ...(sourceFolder ? [sourceFolder] : [])]
  const find_ = (path: string) => folders.map((f) => `${f}/${path}`).find((p) => !path.includes("..") && existsSync(join(root, p)))
  const assets = [...new Set(folders.flatMap((f) => filesIn(root, f).filter((p) => p.startsWith(`${f}/assets/`)).map((p) => p.slice(f.length + 1))))]
  const wanted = [...new Set([
    ...references(body).filter((r) => r.image && relativeLink(r.target)).map((r) => localPath(r.target)),
    ...(typeof data.cover === "string" && data.cover ? [localPath(data.cover)] : []),
  ])].filter((path) => IMAGE.test(path) && find_(path))

  const folderForm = sourceFolder !== null || wanted.length > 0
  let destination = ""

  if (action === "unpublish") {
    destination = sourceFolder ? `drafts/${id}/index.md` : `drafts/${id}.md`
    for (const other of [`drafts/${id}/index.md`, `drafts/${id}.md`]) {
      if (existsSync(join(root, other))) add("error", `there is already a draft at ${other}`)
    }
    changes.set(destination, Buffer.from(joinDocument({ ...parts, head: patchFrontmatter(parts.head, { draft: true }) })))
    changes.set(doc.path, null)
    for (const path of sourceFolder ? filesIn(root, sourceFolder) : []) {
      if (path === doc.path) continue
      const to = `drafts/${id}/${path.slice(sourceFolder!.length + 1)}`
      const there = read(root, to)
      if (there && sha256(there) !== sha256(read(root, path)!)) add("error", `a different file is already at ${to}`)
      else if (!there) changes.set(to, read(root, path))
      changes.set(path, null)
    }
    add("info", "unpublishing here does not remove it from git history, or from copies others have made")
  } else {
    destination = inSrc && !renamed ? doc.path : `${PUBLISHED}/${next}${folderForm ? "/index.md" : ".md"}`
    if (destination !== doc.path || !inSrc) {
      const clash = [`${PUBLISHED}/${next}`, `${PUBLISHED}/${next}.md`].some((p) => p !== doc.path && existsSync(join(root, p)))
      if (clash || listWriteups(root).some((w) => w.id === next && w.id !== id)) add("error", `there is already a write-up at ${next}`)
    }
    const head = patchFrontmatter(parts.head, {
      draft: undefined,
      date,
      // the day is public, the exact time is nobody else's business
      solvedTime: undefined,
      ...(input.markUpdated && action === "update" && { updated: today }),
      // the link to the solve travels with the file
      ...(!uid && linked?.uid && { uid: `solve:${linked.uid}` }),
    })
    changes.set(destination, Buffer.from(joinDocument({ ...parts, head })))

    const target = destination.endsWith("/index.md") ? destination.slice(0, -"/index.md".length) : `${PUBLISHED}/${event}`
    for (const path of wanted) {
      const from = find_(path)!
      const to = `${target}/${path}`
      const content = read(root, from)!
      if (!read(root, to) || sha256(read(root, to)!) !== sha256(content)) changes.set(to, content)
      // a draft's own picture moves; anything unused stays private where it is
      if (!inSrc && from !== to) changes.set(from, null)
    }
    for (const path of wanted) {
      const tells = telling(look(read(root, find_(path)!)!)?.hidden ?? [])
      if (tells.length) checks.push({ level: "warning", message: `${path} carries ${tells.map((h) => HIDDEN[h]).join(", ")}. take it out in the media library first`, personal: true })
    }
    // a public picture this change stops using would stay in the public folder: an old name, or what you wanted gone
    if (working && sourceFolder) {
      const was = splitDocument(readFileSync(join(root, doc.path), "utf8"))
      const cover = headCover(was.head)
      const had = new Set([...references(was.body.replaceAll("\r\n", "\n")).filter((r) => relativeLink(r.target)).map((r) => localPath(r.target)), ...(cover ? [localPath(cover)] : [])])
      const elsewhere = new Set(listWriteups(root).filter((w) => w.id !== id && w.status === "published").flatMap((w) => {
        const text = readFileSync(join(root, w.path), "utf8")
        return references(text.replaceAll("\r\n", "\n")).filter((r) => relativeLink(r.target)).map((r) => pathOf(w.path.slice(0, w.path.lastIndexOf("/")), r.target))
      }))
      for (const path of had) {
        const at = `${sourceFolder}/${path}`
        if (!IMAGE.test(path) || wanted.includes(path) || body.includes(path) || elsewhere.has(at) || !read(root, at)) continue
        changes.set(at, null)
        add("info", `${path} is not used any more, so it leaves the public folder. git history still has it`)
      }
    }
    if (!inSrc) changes.set(doc.path, null)
    if (renamed) {
      for (const path of sourceFolder ? filesIn(root, sourceFolder) : [doc.path]) {
        if (path === doc.path) changes.set(path, null)
        else {
          const to = `${PUBLISHED}/${next}/${path.slice(sourceFolder!.length + 1)}`
          // never the old picture over its new version, or one that was just taken out
          if (!changes.has(to) && changes.get(path) !== null) changes.set(to, read(root, path))
          changes.set(path, null)
        }
      }
    }
    if (working) {
      for (const path of filesIn(root, `${WORKING}/${id}`)) changes.set(path, null)
    }
  }

  // it moves to the solve it belongs to, when there is one without a time
  const exact = action !== "unpublish" && typeof data.solvedTime === "string" ? data.solvedTime : undefined
  const time = exact && linked?.uid && linked.day && linked.day === day(data.solved) && !linked.time ? { uid: linked.uid, time: exact } : undefined
  if (exact) add("info", `the exact solve time, ${exact}, is not published. ${time ? "it moves to your private solve list" : linked?.time ? "your private solve list has one already" : "the draft's version history keeps it"}`)

  eventFile(root, changes, event, renamed, checks)
  // while the solve still has to be chosen, that one question is enough
  const undecided = candidates.length > 0 && !input.solve
  const counted: Check[] = []
  competitionFiles(root, changes, renamed, counted, time)
  checks.push(...counted.filter((c) => !undecided || c.level === "error"))

  const after_ = publishedAfter(root, changes)
  const published = new Set(after_.map((w) => w.id))
  relink(root, changes, liveOf(after_.map(({ id, data }) => ({ id, uid: typeof data.uid === "string" ? data.uid : undefined }))), renamed)
  if (action !== "unpublish") {
    const others = listWriteups(root).filter((w) => w.status === "draft" && w.id !== id && !together.has(w.id))
    checks.push(...checkArticle({
      meta: { ...data, title: data.title ?? "", category: data.category ?? "" },
      body,
      has: (path) => find_(path) !== undefined,
      assets,
      published: new Set([...published, ...together]),
      draftTitles: others.map((w) => w.title),
      privateNames: privateNames(root, event),
    }))
    if (inSrc && working && doc.path && existsSync(join(root, WORKING, id, "base.txt")) && readFileSync(join(root, WORKING, id, "base.txt"), "utf8") !== createStore(root).hash(doc.path)) {
      add("warning", "the published file changed after you started this working copy. read the changes carefully")
    }
    // only from dates you recorded. an event is still on during its last day
    const during = ctfEvents(root).find((e) => folderFor(e) === event)
    const saved = publishingRules(root, event, during && eventId(during), now)
    for (const warning of saved.warnings) add("warning", warning)
    if (during?.start && during.start > today) add("warning", `“${during.name}” starts on ${during.start}. publishing about it before or during the event usually breaks its rules`)
    else if (saved.endKnown) { /* the saved competition knows the hour it ends */ }
    else if (during?.end && during.end >= today) add("warning", `“${during.name}” is still running: it ends on ${during.end}. write-ups are usually not allowed before it is over`)
    else if (during?.start && !during.end) add("info", `studio does not know when “${during.name}” ended, so it cannot tell if it is over`)
    if (linked?.showNames) add("warning", `names are public for ${linked.event}: every recorded challenge name there, drafts included, is published`)
  }

  const store = createStore(root)
  const files = [...changes]
    .map(([path, content]) => ({
      path,
      change: content === null ? "remove" : existsSync(join(root, path)) ? "change" : "add",
      public: (path.startsWith("src/") || path.startsWith("data/")) && !path.startsWith("data/activity/private/"),
      before: store.hash(path),
      after: content === null ? null : sha256(content),
    }))
    .sort((a, b) => Number(b.public) - Number(a.public) || a.path.localeCompare(b.path))

  const groupName = listWriteups(root).find((w) => w.id === id)!.group.name
  const parsed = (text: string) => {
    const p = splitDocument(text)
    let meta: Record<string, unknown> = {}
    try {
      meta = Object.fromEntries(Object.entries(readHead(p.head)).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v]))
    } catch {}
    return { meta, body: p.body.replaceAll("\r\n", "\n") }
  }
  const after = changes.get(destination)!.toString("utf8")
  // what the website's numbers do. a list that cannot be counted is said elsewhere
  let numbers: ReturnType<typeof effects> | null = null
  try {
    if (counting) numbers = effects(root, changes, now)
  } catch {}

  return {
    changes,
    destination,
    token: sha256(JSON.stringify([action, id, next, date, files.map((f) => [f.path, f.before, f.after])])),
    review: {
      id,
      next,
      action,
      date,
      effects: numbers,
      /** never been public before */
      isNew: action === "publish" && !originalDate,
      archive: data.archive === true,
      title: String(data.title ?? ""),
      category: String(data.category ?? ""),
      group: groupName,
      url: new URL(`/writeups/${next}/`, config.site!).href,
      oldUrl: renamed && new URL(`/writeups/${id}/`, config.site!).href,
      solved: day(data.solved),
      written: day(data.written),
      tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
      difficulty: data.difficulty ? String(data.difficulty) : undefined,
      points: typeof data.points === "number" ? data.points : undefined,
      challengeAuthor: data.challengeAuthor ? String(data.challengeAuthor) : undefined,
      minutes: Math.max(1, Math.ceil(body.split(/\s+/).filter(Boolean).length / 200)),
      choices: candidates.map((s) => ({ uid: s.uid, name: s.name, category: s.category, day: s.day, event: s.event })),
      chosen: candidates.length ? input.solve : undefined,
      solve: linked && { name: linked.name, category: linked.category, day: linked.day, event: linked.event },
      article: parsed(after),
      before: action === "update" ? parsed(readFileSync(join(root, doc.path), "utf8")) : undefined,
      files: files.map(({ path, change, public: open }) => ({ path, change, public: open })),
      checks,
    },
    files,
  }
}

/* the transaction */

export type Build = (root: string) => Promise<{ ok: boolean; log: string }>

const BUILD_MINUTES = 5

/** one fixed command, nothing from a request reaches it */
const builder = (command: string[]): Build => async (root) => {
  const child = Bun.spawn([process.execPath, ...command], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" } })
  let late = ""
  const timer = setTimeout(() => {
    late = `\nstudio stopped the build after ${BUILD_MINUTES} minutes`
    child.kill()
  }, BUILD_MINUTES * 60_000)
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { ok: code === 0, log: `${out}\n${errors}${late}`.trim().slice(-20_000) }
}

export const siteBuild: Build = builder(["run", "build"])
/** without the type check, for publishing where the deployment runs it anyway */
export const quickSiteBuild: Build = builder(["run", "astro", "build", "--force"])

/** `moves`: where each article's history goes, for a batch. `ids`: what a batch holds */
type Note = { action: Action | "batch"; id: string; next: string; ids?: string[]; moves?: [string, string][] }
const journalOf = (root: string) => createJournal<Note>(root, "publish")
type Journal = NonNullable<ReturnType<ReturnType<typeof journalOf>["pending"]>>
export const pendingPublish = (root: string) => journalOf(root).pending()

type Sending = { root: string; backupDir: string; now: Date; build: Build; onWrite?: () => void }
type Work = { files: Parameters<ReturnType<typeof journalOf>["start"]>[0]; changes: Changes }

export function ready(root: string) {
  requireQuiet(root, "publish")
  if (pendingPublish(root)) throw new Conflict("an earlier publish was interrupted. finish it or undo it first")
}

/** a backup, the versions as they are, then every file or none of them, and a build */
export async function send({ root, backupDir, now, build, onWrite }: Sending, work: Work, note: Note) {
  requireIgnored(root, work.files.map((f) => f.path))
  createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-publish", now })
  const store = createStore(root)
  for (const id of note.ids ?? [note.id]) for (const path of places(id)) if (store.hash(path) !== null) store.snapshot(path, now, "publish")

  const journals = journalOf(root)
  const journal = journals.start(work.files, work.changes, note, now)

  try {
    journals.apply(journal, "after")
    onWrite?.()
  } catch (error) {
    journals.apply(journal, "before")
    journals.clear()
    throw error
  }
  return settle(root, journal, build)
}

type Run = Request & Sending & { token: string }

export async function publish({ root, backupDir, token, now, build, onWrite, ...input }: Run) {
  ready(root)
  const work = plan(root, input, now)
  if (work.token !== token) throw new Conflict("files changed since the review. look at it again")
  const errors = work.review.checks.filter((c) => c.level === "error")
  if (errors.length) throw new Invalid(`fix these first: ${errors.map((e) => e.message).join("; ")}`)
  return send({ root, backupDir, now, build, onWrite }, work, { action: input.action, id: work.review.id, next: work.review.next })
}

/** builds the site with the changes in place; a failure undoes them */
async function settle(root: string, journal: Journal, build: Build) {
  const journals = journalOf(root)
  let result: Awaited<ReturnType<Build>>
  // what was approved stays as approved until the build has seen it
  const release = hold(root, journal.ids ?? [journal.id, journal.next], journal.ops.map((o) => o.path))
  try {
    result = await build(root)
  } catch (error) {
    result = { ok: false, log: (error as Error).message }
  } finally {
    release()
  }
  if (!result.ok) {
    const skipped = journals.apply(journal, "before")
    journals.clear()
    return { ok: false as const, ...explain(result.log, root), skipped, files: [] as string[] }
  }
  const store = createStore(root)
  for (const [from, to] of journal.moves ?? [[journal.id, journal.next]]) {
    if (from !== to) places(from).forEach((path, i) => store.moveHistory(path, places(to)[i]))
  }
  journals.clear()
  return { ok: true as const, log: result.log, skipped: [] as string[], files: journal.ops.map((o) => o.path) }
}

export async function recoverPublish(root: string, direction: "finish" | "undo", build: Build) {
  letGo(root)
  const journals = journalOf(root)
  const journal = journals.pending()
  if (!journal) throw new Invalid("there is nothing to recover")
  if (direction === "undo") {
    const skipped = journals.apply(journal, "before")
    journals.clear()
    return { ok: true, skipped, log: "", files: [] as string[] }
  }
  const skipped = journals.apply(journal, "after")
  if (skipped.length) {
    journals.apply(journal, "before")
    journals.clear()
    return { ok: false, skipped, log: "files were edited since, so it was undone instead", files: [] as string[] }
  }
  return settle(root, journal, build)
}
