/*
  Quick capture. A capture is nothing new: it is an ordinary private draft, so
  "write it up" later opens the very same text and pictures. The solve behind it
  is recorded the usual way. All that is kept here is which draft a capture became
  and where it stands, in a private list that is never published.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createStore, sha256, writeAtomic } from "../server/store"
import { Invalid, requireIgnored } from "./backup"
import { nameKey } from "../app/capture-match.js"
import { joinDocument, patchFrontmatter, splitDocument } from "./frontmatter"
import { eventCalled } from "./import/metadata"
import { slugOf } from "./import/sections"
import { readState } from "./practice/service"
import { check, createWriteup, eventChoices, find, listWriteups, moveWriteup, solveList, taken, writable } from "./writeups"

const LIST = ".studio/captures.json"
export const KINDS = ["practice", "competition", "archive", "unsure"] as const
export const STATES = ["solved", "doing", "later"] as const
export type Kind = (typeof KINDS)[number]
export type State = (typeof STATES)[number]

export type Ask = { key: string; title: string; category: string; kind: Kind; state: State; platform?: string; event?: string; year?: string }
export type Capture = { key: string; id: string | null; title: string; category: string; kind: Kind; state: State; platform?: string; event?: string; year?: string; created: string }

/** no write-ups there: they ask everyone not to publish solutions */
const NOTES_ONLY = "pwncollege"

function all(root: string): Capture[] {
  const file = join(root, LIST)
  if (!existsSync(file)) return []
  try {
    const found = JSON.parse(readFileSync(file, "utf8"))
    return Array.isArray(found) ? found.filter((c) => typeof c?.key === "string") : []
  } catch {
    // only labels are in here: the drafts themselves are untouched
    return []
  }
}

function keep(root: string, list: Capture[]) {
  requireIgnored(root, [LIST])
  writeAtomic(join(root, LIST), `${JSON.stringify(list, null, 1)}\n`)
}

/** the list, without the ones whose draft is gone */
export function listCaptures(root: string) {
  const drafts = new Set(listWriteups(root).map((w) => w.id))
  return all(root).filter((c) => c.id === null || drafts.has(c.id)).reverse()
}

const one = (root: string, key: string) => {
  const found = all(root).find((c) => c.key === key)
  if (!found) throw new Invalid("that capture is not there any more")
  return found
}

const change = (root: string, key: string, next: Partial<Capture>) => keep(root, all(root).map((c) => (c.key === key ? { ...c, ...next } : c)))

/** where the draft goes, and the event file a new folder needs */
function placeOf(root: string, ask: Ask) {
  if (ask.kind === "practice") {
    const state = readState(root)
    const platform = ask.platform ?? ""
    const own = Object.hasOwn(state.own.platforms, platform) ? state.own.platforms[platform] : undefined
    const built = ["cryptohack", "pwncollege", "picoctf", "portswigger", "tryhackme", "htb"].includes(platform)
    if (!built && !own?.custom) throw new Invalid("choose the platform it is from")
    return { folder: platform, name: own?.name ?? platform, kind: "platform" }
  }
  const said = ask.event?.trim() ?? ""
  if (!said) {
    if (ask.kind !== "unsure") throw new Invalid("which event is it from?")
    // not a competition, so publishing by accident never counts as taking part
    return { folder: "captures", name: "captures", kind: "platform" }
  }
  const name = ask.kind === "archive" && ask.year && !said.includes(ask.year) ? `${said} ${ask.year}` : said
  const known = eventCalled(name, eventChoices(root))
  const folder = known?.slug ?? slugOf(name)
  if (!folder) throw new Invalid("that event name makes no address. write it with a few latin letters")
  return { folder, name: known?.name ?? name, kind: ask.kind === "unsure" ? "platform" : "competition" }
}

export function startCapture(root: string, ask: Ask, now: Date): { id: string | null; resumed: boolean } {
  if (!/^[a-z0-9-]{8,64}$/.test(ask.key ?? "")) throw new Invalid("something is missing in that request")
  const before = all(root).find((c) => c.key === ask.key)
  // the same capture again: a save that was interrupted, or a second press
  if (before && (before.id === null || listWriteups(root).some((w) => w.id === before.id))) return { id: before.id, resumed: true }

  if (!ask.title?.trim()) throw new Invalid("it needs a title, any title")
  const title = check("title", ask.title.trim()) as string
  const category = check("category", ask.category) as string
  if (!KINDS.includes(ask.kind)) throw new Invalid("say how it is being solved")
  if (!STATES.includes(ask.state)) throw new Invalid("choose where you are with it")
  const place = placeOf(root, ask)

  let id: string | null = null
  if (!(ask.kind === "practice" && place.folder === NOTES_ONLY)) {
    const stem = slugOf(title) || `challenge-${now.toISOString().slice(0, 10).replaceAll("-", "")}`
    let slug = stem
    for (let n = 2; taken(root, `${place.folder}/${slug}`); n++) slug = `${stem}-${n}`
    const exists = eventChoices(root).some((e) => e.slug === place.folder && e.hasFolder)
    if (!exists) createStore(root).write(writable(root, `drafts/${place.folder}/event.yaml`), `${patchFrontmatter(`kind: ${place.kind}`, { name: place.name })}\n`, { expect: null })
    id = createWriteup(root, { title, category, event: place.folder, slug })
    if (ask.kind === "archive") setHead(root, id, { archive: true })
  }

  const { key, kind, state, platform, event, year } = ask
  keep(root, [...all(root).filter((c) => c.key !== key), { key, id, title, category, kind, state, platform, event, year, created: now.toISOString() }])
  return { id, resumed: false }
}

function setHead(root: string, id: string, updates: Record<string, unknown>) {
  const doc = find(root, id)
  const store = createStore(root)
  const raw = store.read(doc.current)
  const parts = splitDocument(raw.toString("utf8"))
  store.write(writable(root, doc.current), joinDocument({ ...parts, head: patchFrontmatter(parts.head, updates) }), { expect: sha256(raw) })
}

/** ties an unfinished capture to its backlog entry. solving that later keeps the same id */
export function bindCapture(root: string, key: string, uid: string) {
  const capture = one(root, key)
  if (!readState(root).own.backlog.some((t) => t.uid === uid)) throw new Invalid("that one is not in your backlog")
  if (!capture.id) return
  const doc = find(root, capture.id)
  if (doc.status === "draft" && !doc.uid) setHead(root, capture.id, { uid: `practice:${uid}` })
}

export function finishCapture(root: string, key: string, state: State) {
  one(root, key)
  if (!STATES.includes(state)) throw new Invalid("choose where you are with it")
  change(root, key, { state })
}

/** where an event-less capture waits. nothing is published from here */
export const LOOSE = "captures"
export const HOW = ["competition", "archive", "practice"] as const
export type How = (typeof HOW)[number]

/** the event and address to offer for a capture. every part of it can be changed */
export function suggestPlace(root: string, id: string) {
  const doc = find(root, id)
  const capture = all(root).find((c) => c.id === id)
  const [folder, slug] = id.split("/")
  const events = eventChoices(root)
  const solved = solveList(root).find((s) => nameKey(s.name) === nameKey(doc.title))
  const said = capture?.event?.trim() || (capture?.kind === "practice" ? capture.platform : "") || (folder === LOOSE ? solved?.event : doc.group.name) || ""
  const event = capture?.kind === "archive" && capture.year && said && !said.includes(capture.year) ? `${said} ${capture.year}` : said
  return { id, event, slug, events: events.filter((e) => e.slug !== LOOSE).map((e) => e.name) }
}

/**
 * Gives a private draft its event and address. The text, the pictures and the
 * solve it belongs to go along. Everything is checked before anything is written.
 */
export function placeCapture(root: string, id: string, to: { event: string; slug: string; how?: How }) {
  const doc = find(root, id)
  if (doc.status !== "draft" || !doc.inPlace || !doc.folder) throw new Invalid("only a private draft can be moved")
  const said = to.event?.trim() ?? ""
  if (!said) throw new Invalid("which event or platform is it from?")
  const events = eventChoices(root)
  const known = events.find((e) => e.slug === said) ?? eventCalled(said, events)
  const folder = known?.slug ?? slugOf(said)
  if (!folder || folder === LOOSE) throw new Invalid("that name makes no address. write it with a few latin letters")
  const slug = to.slug?.trim() ?? ""
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Invalid("the slug needs lowercase letters, numbers and dashes")
  const next = `${folder}/${slug}`
  if (next !== id && taken(root, next)) throw new Invalid(`there is already a write-up at ${next}`)
  const fresh = !events.some((e) => e.slug === folder && e.hasFolder)
  if (fresh && !known && !HOW.includes(to.how!)) throw new Invalid("was it a competition or practice?")

  if (fresh) {
    const kind = to.how === "practice" ? "platform" : "competition"
    createStore(root).write(writable(root, `drafts/${folder}/event.yaml`), `${patchFrontmatter(`kind: ${kind}`, { name: known?.name ?? said })}\n`, { expect: null })
  }
  if (to.how === "archive") setHead(root, id, { archive: true })
  const moved = moveWriteup(root, id, { event: folder, slug, hash: createStore(root).hash(doc.path)! })
  const list = all(root)
  if (list.some((c) => c.id === id)) keep(root, list.map((c) => (c.id === id ? { ...c, id: moved, event: known?.name ?? said } : c)))
  return moved
}
