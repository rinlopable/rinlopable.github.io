/*
  CTFd solve lists (GET /api/v1/users/me/solves), saved to a file by you.
  Usernames, timestamps and flags are dropped here; only the day is kept.
*/
import { dayIn, eventSlug, looksLikeFlag, type Entry } from "./activity"

export type CtfSolve = { ref?: number; name: string; category: string; day?: string }
export type CtfEvent = { name: string; showNames: boolean; solves: CtfSolve[] }

export type PublicEvent = {
  name: string
  total: number
  categories: [string, number][]
  /** only for events whose names you chose to publish */
  solves?: { name: string; category: string; day?: string }[]
}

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

/** the challenge id decides; name and category only where an id is missing */
const same = (a: CtfSolve, b: CtfSolve) =>
  a.ref !== undefined && b.ref !== undefined
    ? a.ref === b.ref
    : a.name.toLowerCase() === b.name.toLowerCase() && a.category === b.category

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
    if (!solves.some((s) => same(s, solve))) solves.push(solve)
  }
  return solves
}

/** nothing saved is ever dropped, and a saved date is never replaced */
export function mergeSolves(saved: CtfSolve[], incoming: CtfSolve[]) {
  const solves = saved.map((s) => ({ ...s }))
  const added: CtfSolve[] = []
  let dated = 0
  for (const solve of incoming) {
    const old = solves.find((s) => same(s, solve))
    if (!old) {
      solves.push(solve)
      added.push(solve)
    } else {
      old.ref ??= solve.ref
      if (!old.day && solve.day) {
        old.day = solve.day
        dated++
      }
    }
  }
  return { solves, added, dated }
}

export function publicEvent({ name, showNames, solves }: CtfEvent): PublicEvent {
  const categories = [...Map.groupBy(solves, (s) => s.category)]
    .map(([category, list]): [string, number] => [category, list.length])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return {
    name,
    total: solves.length,
    categories,
    ...(showNames && {
      solves: solves.map((s) => ({
        name: looksLikeFlag(s.name) ? "(hidden)" : s.name,
        category: s.category,
        ...(s.day && { day: s.day }),
      })),
    }),
  }
}

export type Writeup = { id: string; title: string; uid?: string }

/**
 * Which write-up is about which solve. "uid: ctfd:<event>/<challenge id>" in the
 * write-up says so outright; otherwise its title must equal the challenge name.
 */
export function linkWriteups({ name, solves }: CtfEvent, writeups: Writeup[]) {
  const slug = eventSlug(name)
  const here = writeups.filter((w) => w.id.split("/")[0] === slug)
  const links = new Map<CtfSolve, string>()
  const claim = (matches: (w: Writeup, s: CtfSolve) => boolean) => {
    for (const w of here) {
      if ([...links.values()].includes(w.id)) continue
      const found = solves.filter((s) => !links.has(s) && matches(w, s))
      // two challenges of one name cannot be told apart by title
      if (found.length === 1) links.set(found[0], w.id)
    }
  }
  claim((w, s) => w.uid === `ctfd:${slug}/${s.ref}`)
  claim((w, s) => !w.uid?.startsWith("ctfd:") && w.title.toLowerCase() === s.name.toLowerCase())
  return { links, unmatched: here.filter((w) => ![...links.values()].includes(w.id)) }
}

/** calendar records for the dated solves; nameless unless the event is published */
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
