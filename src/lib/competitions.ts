/*
  Competition statistics, counted once from two public sources: recorded solves
  (data/competitions.json, typed by hand or imported) and published write-ups.
  A flat list per event, so /solved, a later chart or a studio can all use it.
*/
import { eventSlug } from "./activity"
import type { PublicEvent } from "./ctfd"

export type CompetitionWriteup = {
  id: string
  uid?: string
  title: string
  href: string
  category: string
  /** the event folder and its display name */
  slug: string
  event: string
  day?: string
}

export type CompetitionSolve = {
  key: string
  category: string
  day?: string
  name?: string
  href?: string
}

export type Competition = { name: string; total: number; solves: CompetitionSolve[] }

export function competitions(events: PublicEvent[], writeups: CompetitionWriteup[]) {
  const warnings: string[] = []
  const left = new Set(writeups.filter((w) => w.category !== "notes"))

  const rows = events.map((event): Competition => {
    const slug = eventSlug(event.name)
    const here = [...left].filter((w) => w.slug === slug || eventSlug(w.event) === slug)
    for (const w of here) left.delete(w)

    const taken = new Set<CompetitionWriteup>()
    const solves = event.solves.map((solve): CompetitionSolve => {
      const w = here.find((w) => !taken.has(w) && (solve.writeup === w.id || w.uid === `solve:${solve.uid}`))
      if (w) taken.add(w)
      return {
        key: `solve:${solve.uid}`,
        category: solve.category,
        day: solve.day ?? w?.day,
        name: w?.title ?? solve.name,
        href: w?.href,
      }
    })

    // an unlinked write-up may be one of the recorded solves: never count both
    const open = solves.filter((s) => !s.href)
    for (const w of here.filter((w) => !taken.has(w))) {
      const at = open.findIndex((s) => s.category === w.category)
      if (at < 0) {
        solves.push({ key: w.uid ?? w.id, category: w.category, day: w.day, name: w.title, href: w.href })
        continue
      }
      open.splice(at, 1)
      warnings.push(
        `${w.id} is not linked to a solve of "${event.name}", so it is counted as one of the recorded ${w.category} solves. ` +
          "link it with `bun run activity:ctfd`, or record the missing solve",
      )
    }
    return { name: event.name, total: solves.length, solves }
  })

  // events known only from their write-ups
  for (const list of Map.groupBy(left, (w) => w.slug).values()) {
    const solves = [...new Map(list.map((w) => [w.uid ?? w.id, w])).values()].map((w) => ({
      key: w.uid ?? w.id, category: w.category, day: w.day, name: w.title, href: w.href,
    }))
    rows.push({ name: list[0].event, total: solves.length, solves })
  }
  return { rows, warnings }
}
