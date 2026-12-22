/*
  Competition solves, typed by hand or read from a CTFd solve list
  (GET /api/v1/users/me/solves) saved to a file by you. Usernames, timestamps and
  flags are dropped here; only the day is kept. No prompts and no files: the
  command (or a later studio) does those.
*/
import { dayIn, eventSlug, looksLikeFlag, type Entry } from "./activity"

export type CtfSolve = {
  /** ours, random and stable: what a write-up can point at with "uid: solve:<uid>" */
  uid?: string
  /** the CTFd challenge id */
  ref?: number
  name: string
  category: string
  /** YYYY-MM-DD; absent means unknown */
  day?: string
  /** content id of the write-up you confirmed is about this solve */
  writeup?: string
}
export type CtfEvent = { name: string; showNames: boolean; solves: CtfSolve[] }

export type PublicSolve = {
  uid: string
  category: string
  day?: string
  /** only for events whose names you chose to publish */
  name?: string
  /** only once that write-up is published */
  writeup?: string
}
export type PublicEvent = {
  name: string
  total: number
  categories: [string, number][]
  solves: PublicSolve[]
}

/** letters only, so it can never look like a timestamp or an account number */
export const newUid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => "abcdefghijklmnopqrstuvwxyz"[n % 26]).join("")

export const withUids = (events: CtfEvent[]) =>
  events.map((e) => ({ ...e, solves: e.solves.map((s) => ({ ...s, uid: s.uid ?? newUid() })) }))

const KNOWN: [RegExp, string][] = [
  [/crypt/i, "crypto"],
  [/web/i, "web"],
  [/rev/i, "rev"],
  [/pwn|binary|exploit/i, "pwn"],
  [/forensic/i, "forensics"],
  [/misc/i, "misc"],
]

/** the site's own category where it has one, otherwise the event's wording */
export const siteCategory = (text: string) =>
  KNOWN.find(([pattern]) => pattern.test(text))?.[1] ?? text.trim().toLowerCase()

/** CTFd stores UTC; a time without a zone is read as that */
function dayOfSolve(value: unknown, today: string) {
  if (value === undefined || value === null || value === "") return undefined
  const text = String(value)
  const zoned = /(z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`
  const time = new Date(zoned)
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text) || Number.isNaN(time.getTime())) {
    throw new Error(`unreadable solve time: ${text}`)
  }
  const day = dayIn(time)
  if (day > today) throw new Error(`solve dated in the future: ${day}`)
  return day
}

const sameRef = (a: CtfSolve, b: CtfSolve) => a.ref !== undefined && a.ref === b.ref

/** same name and category, and no ids that settle it: only you can tell */
export const looksAlike = (a: CtfSolve, b: CtfSolve) =>
  (a.ref === undefined || b.ref === undefined) &&
  a.name.toLowerCase() === b.name.toLowerCase() &&
  a.category === b.category

export function parseCtfd(input: unknown, today: string): CtfSolve[] {
  const reply = input as { success?: unknown; data?: unknown }
  if (reply?.success !== true || !Array.isArray(reply.data)) {
    throw new Error('not a CTFd solve list: expected { "success": true, "data": [...] }')
  }
  const rows = reply.data as Record<string, any>[]
  if (new Set(rows.map((r) => r?.user?.id ?? r?.user).filter((u) => u != null)).size > 1) {
    throw new Error("this is a team list with several members. save /api/v1/users/me/solves instead")
  }
  const solves: CtfSolve[] = []
  for (const row of rows) {
    if (row?.type !== undefined && row.type !== "correct") continue
    const { name, category, id } = row?.challenge ?? {}
    if (typeof name !== "string" || !name.trim()) throw new Error("a solve has no challenge name")
    const ref = id ?? row.challenge_id
    const day = dayOfSolve(row.date, today)
    const solve: CtfSolve = {
      ...(typeof ref === "number" && { ref }),
      name: name.trim(),
      category: siteCategory(typeof category === "string" && category.trim() ? category : "misc"),
      ...(day && { day }),
    }
    if (!solves.some((s) => sameRef(s, solve))) solves.push(solve)
  }
  return solves
}

/**
 * Nothing saved is ever dropped, and a saved date is never replaced. A look-alike
 * is merged only when `confirm` says so; with no answer it is neither merged nor
 * added, and comes back in `ambiguous`.
 */
export function mergeSolves(
  saved: CtfSolve[],
  incoming: CtfSolve[],
  confirm: (saved: CtfSolve, incoming: CtfSolve) => boolean | undefined = () => undefined,
) {
  const solves = saved.map((s) => ({ ...s }))
  const added: CtfSolve[] = []
  const ambiguous: { saved: CtfSolve; incoming: CtfSolve }[] = []
  const claimed = new Set<CtfSolve>()
  let dated = 0
  for (const solve of incoming) {
    let old = solves.find((s) => sameRef(s, solve))
    let open = false
    if (!old) {
      for (const candidate of solves.filter((s) => !claimed.has(s) && looksAlike(s, solve))) {
        const answer = confirm(candidate, solve)
        if (answer === undefined) {
          ambiguous.push({ saved: candidate, incoming: solve })
          open = true
        }
        if (answer !== false) {
          old = answer ? candidate : undefined
          break
        }
      }
    }
    if (open) continue
    if (!old) {
      const copy = { ...solve, uid: solve.uid ?? newUid() }
      solves.push(copy)
      added.push(copy)
      claimed.add(copy)
    } else {
      claimed.add(old)
      old.ref ??= solve.ref
      if (!old.day && solve.day) {
        old.day = solve.day
        dated++
      }
    }
  }
  return { solves, added, dated, ambiguous }
}

export function publicEvent({ name, showNames, solves }: CtfEvent, writeups: Writeup[] = []): PublicEvent {
  const categories = [...Map.groupBy(solves, (s) => s.category)]
    .map(([category, list]): [string, number] => [category, list.length])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const { links } = linkWriteups({ name, showNames, solves }, writeups)
  return {
    name,
    total: solves.length,
    categories,
    solves: solves.map((s) => {
      const writeup = links.get(s)
      return {
        uid: s.uid ?? "",
        category: s.category,
        ...(s.day && { day: s.day }),
        ...(showNames && { name: looksLikeFlag(s.name) ? "(hidden)" : s.name }),
        ...(writeup && { writeup }),
      }
    }),
  }
}

export type Writeup = { id: string; title: string; uid?: string; category?: string }

/**
 * What the public file has and the private list lacks, by uid, so renaming a
 * competition is not mistaken for losing it. Building on such a list would erase solves.
 */
export const lostEvent = (local: CtfEvent[], published: PublicEvent[]) => {
  const known = new Set(local.flatMap((e) => e.solves.map((s) => s.uid)))
  return published.find((p) => {
    if (p.solves?.length && p.solves.every((s) => s.uid)) return p.solves.some((s) => !known.has(s.uid))
    const same = local.find((e) => eventSlug(e.name) === eventSlug(p.name))
    return !same || same.solves.length < p.total
  })
}

/**
 * Which write-up is about which solve. A uid in the write-up ("solve:<uid>" or
 * "ctfd:<event>/<challenge id>"), or a link you confirmed, says so outright and
 * holds whatever the folder or the competition is called. The uid comes first: it
 * travels with the file, while a path can be reused by another write-up.
 * A matching title is only a suggestion to ask about.
 */
export function linkWriteups({ name, solves }: CtfEvent, writeups: Writeup[]) {
  const slug = eventSlug(name)
  const here = writeups.filter((w) => w.id.split("/")[0] === slug)
  const links = new Map<CtfSolve, string>()
  const claim = (matches: (w: Writeup, s: CtfSolve) => boolean) => {
    for (const w of writeups) {
      if ([...links.values()].includes(w.id)) continue
      const found = solves.find((s) => !links.has(s) && matches(w, s))
      if (found) links.set(found, w.id)
    }
  }
  claim((w, s) => !!s.uid && w.uid === `solve:${s.uid}`)
  claim((w, s) => s.writeup === w.id && !w.uid?.startsWith("solve:"))
  claim((w, s) => w.uid === `ctfd:${slug}/${s.ref}`)

  const unmatched = here.filter((w) => ![...links.values()].includes(w.id) && !w.uid?.startsWith("solve:"))
  const suggestions = unmatched.flatMap((writeup) =>
    solves
      .filter((s) => !links.has(s) && !s.writeup && s.name.toLowerCase() === writeup.title.toLowerCase())
      .map((solve) => ({ solve, writeup })),
  )
  return { links, unmatched, suggestions }
}

export function ctfEntries(events: CtfEvent[], writeups: Writeup[] = []): Entry[] {
  return events.flatMap((event) => {
    const { links } = linkWriteups(event, writeups)
    const seen = new Map<string, number>()
    return event.solves
      .filter((s) => s.day)
      .sort((a, b) => a.day!.localeCompare(b.day!) || a.category.localeCompare(b.category))
      .map((s): Entry => {
        const nth = (seen.get(s.day!) ?? 0) + 1
        seen.set(s.day!, nth)
        const writeup = links.get(s)
        return {
          id: `ctf-${eventSlug(event.name)}-${s.day}-${nth}`,
          ...(s.uid && { uid: `solve:${s.uid}` }),
          day: s.day!,
          source: "ctf",
          kind: "solve",
          count: 1,
          event: event.name,
          category: s.category,
          ...(event.showNames && !looksLikeFlag(s.name) && { title: s.name }),
          ...(writeup && { writeup }),
          origin: "import",
        }
      })
  })
}

/* Manual tracking. Each returns a new list; nothing is changed in place. */

export type NewSolve = { name: string; category: string; day?: string }

/** one solve per line: name | category | date ("u" or nothing means unknown) */
export function parseBulk(lines: string[], today: string, parse: (text: string, today: string) => string | undefined) {
  const solves: NewSolve[] = []
  const problems: string[] = []
  lines.forEach((line, i) => {
    if (!line.trim()) return
    const [name = "", category = "", date = "", ...rest] = line.split("|").map((part) => part.trim())
    const unknown = date === "" || /^(u|unknown|\?)$/i.test(date)
    const day = unknown ? undefined : parse(date, today)
    const problem = !name || !category
      ? "needs a name and a category"
      : rest.length
        ? "too many | in the line"
        : looksLikeFlag(name)
          ? "that looks like a flag"
          : !unknown && !day
            ? `not a past date: ${date}`
            : undefined
    if (problem) problems.push(`line ${i + 1}: ${problem}`)
    else solves.push({ name, category: siteCategory(category), ...(day && { day }) })
  })
  return { solves, problems }
}

const sameEvent = (name: string) => (e: CtfEvent) => eventSlug(e.name) === eventSlug(name)

export function addSolves(events: CtfEvent[], name: string, solves: CtfSolve[]) {
  const old = events.find(sameEvent(name))
  const event: CtfEvent = {
    name: old?.name ?? name,
    showNames: old?.showNames ?? false,
    solves: [...(old?.solves ?? []), ...solves.map((s) => ({ ...s, uid: s.uid ?? newUid() }))],
  }
  return old ? events.map((e) => (e === old ? event : e)) : [...events, event]
}

/** replaces one solve, or removes it; an event with nothing left goes too */
export function editSolve(events: CtfEvent[], name: string, uid: string, next?: CtfSolve) {
  return events
    .map((e) =>
      sameEvent(name)(e)
        ? { ...e, solves: e.solves.flatMap((s) => (s.uid !== uid ? [s] : next ? [{ ...next, uid }] : [])) }
        : e,
    )
    .filter((e) => e.solves.length)
}
