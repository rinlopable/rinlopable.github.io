/*
  Turning platform replies into activity records, and merging them with what is
  already saved. Pure functions; the network and the files live in scripts/.
*/
import { createHash } from "node:crypto"
import { isDay, type Entry, type Overlap } from "./activity"

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")

/** "22 Jul 2021", the format in CryptoHack's own FAQ */
function cryptoHackDay(value: unknown) {
  const match = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(String(value))
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0
  const day = month
    ? `${match![3]}-${String(month).padStart(2, "0")}-${match![1].padStart(2, "0")}`
    : ""
  if (!isDay(day)) throw new Error(`unexpected date in the reply: ${value}`)
  return day
}

const slug = (text: string) =>
  text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-|-$/g, "")

export function parseCryptoHack(data: unknown, username: string, showNames: boolean): Entry[] {
  const reply = data as Record<string, unknown>
  // failures arrive with status 200 and a { code, message } body
  if (typeof reply?.message === "string" && "code" in reply) {
    throw new Error(`cryptohack says: ${reply.message}`)
  }
  if (typeof reply?.username !== "string" || !Array.isArray(reply.solved_challenges)) {
    throw new Error("unexpected reply: the api format may have changed")
  }
  if (reply.username.toLowerCase() !== username.toLowerCase()) {
    throw new Error("the reply is for another user")
  }
  return reply.solved_challenges.map((item: Record<string, unknown>) => {
    const { name, category, date } = item
    if (typeof name !== "string" || typeof category !== "string" || !name) {
      throw new Error("unexpected reply: a challenge without a name or category")
    }
    const key = `${category}/${name}`
    return {
      // hashed, so it stays the same whether or not names are shown
      id: `ch-${createHash("sha256").update(key).digest("hex").slice(0, 12)}`,
      day: cryptoHackDay(date),
      source: "cryptohack",
      kind: "solve",
      count: 1,
      category: "crypto",
      ...(showNames ? { title: name, uid: `cryptohack:${slug(category)}/${slug(name)}` } : {}),
      origin: "import",
    } satisfies Entry
  })
}

/**
 * Adds what is new and keeps everything saved earlier: a saved day and overlap
 * decision win, and records a reply no longer lists stay where they are.
 */
export function mergeImported(saved: Entry[], incoming: Entry[]) {
  const before = new Map(saved.map((e) => [e.id, e]))
  const added: Entry[] = []
  const existing: Entry[] = []
  const redated: { saved: Entry; day: string }[] = []

  const latest = new Map<string, Entry>()
  for (const entry of incoming) latest.set(entry.id, entry)

  for (const entry of latest.values()) {
    const old = before.get(entry.id)
    if (!old) {
      added.push(entry)
      continue
    }
    if (old.day !== entry.day) redated.push({ saved: old, day: entry.day })
    // the current choice about names applies to old records too
    existing.push({ ...entry, day: old.day, ...(old.overlap ? { overlap: old.overlap } : {}), ...(old.writeup ? { writeup: old.writeup } : {}) })
  }

  const missing = saved.filter((e) => !latest.has(e.id))
  const entries = [...existing, ...added, ...missing].sort(
    (a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id),
  )
  return { entries, added, existing, missing, redated }
}

/** which account records belong to, without writing its name down a second time */
export const accountMark = (username: string) =>
  createHash("sha256").update(username.trim().toLowerCase()).digest("hex").slice(0, 16)

/** what a check proves: this username, asked for these dojos. change either and it is not proven */
export const askedAs = (username: string, dojos: string[] = []) => accountMark([username.trim(), ...[...dojos].sort()].join("\n"))

/** the saved solves are another account's, so nothing of this one may go into them */
export const isMixed = ({ username, recordsOf }: { username?: string; recordsOf?: string }) =>
  Boolean(username && recordsOf && recordsOf !== accountMark(username))

const isUnnamed = (e: Entry) => !e.origin && !e.title && !e.uid && !e.writeup

const sameSlot = (a: Entry, b: Entry) =>
  a.day === b.day && a.source === b.source && a.kind === b.kind

/** days where an unnamed count meets imported solves you have not ruled on */
export function overlapsOf(manual: Entry[], imported: Entry[]) {
  const groups = new Map<string, { day: string; unnamed: number; records: Entry[] }>()
  for (const record of imported) {
    if (record.overlap) continue
    const counts = manual.filter((e) => isUnnamed(e) && sameSlot(e, record))
    if (!counts.length) continue
    const key = `${record.day} ${record.source} ${record.kind}`
    const group = groups.get(key) ?? {
      day: record.day,
      unnamed: counts.reduce((sum, e) => sum + e.count, 0),
      records: [],
    }
    group.records.push(record)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => a.day.localeCompare(b.day))
}

export const decide = (entries: Entry[], ids: string[], overlap: Overlap) =>
  entries.map((e) => (ids.includes(e.id) ? { ...e, overlap } : e))

/** imported solves that look like a named entry typed by hand */
export const sameNameAs = (manual: Entry[], imported: Entry[]) =>
  imported.flatMap((record) =>
    manual
      .filter((e) => e.title && record.title && sameSlot(e, record))
      .filter((e) => e.title!.toLowerCase() === record.title!.toLowerCase())
      .map((typed) => ({ typed, record })),
  )
