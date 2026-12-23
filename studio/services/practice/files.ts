/*
  Where practice is kept, and what of it may point at a write-up in public.

  A random id like `practice:abc` only helps the website once the write-up that
  names it is published: then the calendar knows both are one solve. Before that
  it would only tell a reader that something unpublished exists, so it stays in
  the private lists and in the draft.
*/
import { type Entry, parseEntries } from "../../../src/lib/activity"
import { calendarEntries, LEVELS, linkOf, type SolvedPlatform } from "../../../src/lib/solved"
import { damaged } from "../../../src/lib/shapes"
import { createStore } from "../../server/store"
import { Damaged } from "../backup"
import type { Changes } from "../journal"
import { publicArchive } from "./archive"
import type { Item, Own } from "./service"

export const LISTED = Object.keys(LEVELS) as SolvedPlatform[]
export type Synced = "cryptohack" | "pwncollege"
export const SYNCED: Synced[] = ["cryptohack", "pwncollege"]

export const PRIVATE = "data/activity/private"
export const OWN = `${PRIVATE}/practice.json`
export const listPath = (p: SolvedPlatform) => `${PRIVATE}/${p}-solved.json`
export const daysPath = (p: SolvedPlatform) => `data/activity/${p}-solved.json`
export const syncedPath = (p: Synced) => `data/activity/${p}.json`
/** what `bun run activity:add` logs by hand */
export const MANUAL = "data/activity/manual.json"
export const OWN_DAYS = "data/activity/practice.json"

export const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function readFile<T>(root: string, path: string, fallback: T): T {
  const store = createStore(root)
  if (store.hash(path) === null) return fallback
  store.sound(path)
  try {
    return JSON.parse(store.read(path).toString("utf8").replace(/^\uFEFF/, "")) as T
  } catch {
    throw new Damaged(damaged(path, "it is not complete json"))
  }
}

/** what public data may name: the ids and the addresses of published write-ups */
export const liveOf = (published: { id: string; uid?: string }[]) => new Set(published.flatMap((w) => (w.uid ? [w.id, w.uid] : [w.id])))

/** the days of a platform of your own, without names */
export function ownDays(id: string, items: Item[], live: Set<string>): Entry[] {
  const nth = new Map<string, number>()
  return items.filter((i) => i.day).sort((a, b) => a.day!.localeCompare(b.day!)).map((i) => {
    const n = (nth.get(i.day!) ?? 0) + 1
    nth.set(i.day!, n)
    return { id: `practice-${id}-${i.day}-${n}`, day: i.day!, source: "other", kind: "solve", count: 1, ...linkOf(i, live), origin: "import" }
  })
}

/** synced records know the published article you linked, so the calendar counts the two once */
export const withArticles = (entries: Entry[], about: Own["about"], live: Set<string>) =>
  entries.map(({ writeup: _, origin, ...e }): Entry => {
    const writeup = about[e.uid ?? e.id]?.writeup
    return { ...e, ...(writeup && live.has(writeup) && { writeup }), ...(origin && { origin }) }
  })

/**
 * After an article was published, moved or taken back: public records point at it
 * exactly while it is public. A list that does not match its public file is left
 * alone, only links to nothing public go.
 */
export function relink(root: string, changes: Changes, live: Set<string>, moved?: [from: string, to: string]) {
  const own = readFile<Partial<Own>>(root, OWN, {})
  const lists = LISTED.map((p) => [p, readFile<Item[]>(root, listPath(p), [])] as const)
  const all = [...lists.flatMap(([, items]) => items), ...Object.values(own.platforms ?? {}).flatMap((p) => p.items ?? []), ...Object.values(own.about ?? {})]
  if (moved && all.some((i) => i.writeup === moved[0])) {
    const files = [[OWN, own], ...lists.map(([p, items]) => [listPath(p), items])] as [string, unknown][]
    const before = files.map(([, value]) => JSON.stringify(value))
    for (const i of all) if (i.writeup === moved[0]) i.writeup = moved[1]
    files.forEach(([path, value], n) => { if (JSON.stringify(value) !== before[n]) changes.set(path, json(value)) })
  }

  const put = (path: string, next: (now: Entry[]) => Entry[]) => {
    const now = parseEntries(readFile(root, path, []))
    const made = next(now)
    if (!same(made, now)) changes.set(path, json(parseEntries(made)))
  }
  const bare = ({ uid: _, writeup: __, ...e }: Entry) => e
  const only = (now: Entry[], made: Entry[]) => same(now.map(bare), made.map(bare)) ? made
    : now.map(({ uid, writeup, origin, ...e }): Entry => ({ ...e, ...(uid && (!uid.startsWith("practice:") || live.has(uid)) && { uid }), ...(writeup && live.has(writeup) && { writeup }), ...(origin && { origin }) }))
  for (const [p, items] of lists) put(daysPath(p), (now) => only(now, calendarEntries(p, items, live)))
  put(OWN_DAYS, (now) => only(now, [
    ...Object.entries(own.platforms ?? {}).filter(([, p]) => p.custom && !p.archive && p.public).flatMap(([id, p]) => ownDays(id, p.items ?? [], live)),
    ...publicArchive({ platforms: {}, about: {}, backlog: [], ...own }, live).days,
  ]))
  for (const p of SYNCED) put(syncedPath(p), (now) => withArticles(now, own.about ?? {}, live))
}
