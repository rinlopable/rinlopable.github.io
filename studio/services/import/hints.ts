/*
  Which of your solves a markdown file may be about, and what its folders suggest.
  A solve is linked by itself only when the file names the same event and there is
  no second reading. Everything else is offered, and you decide.
*/
import { categoryNamed, type Category } from "../../../src/lib/categories"
import type { solveList } from "../writeups"
import { type EventChoice, eventCalled } from "./metadata"
import type { Document, Section } from "./sections"

type Solve = ReturnType<typeof solveList>[number]
export type Hint = { solve?: { uid: string; name: string; event: string }; category?: Category; event?: string }

export const nameKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "")

/** the event the file or you gave, as its folder name. "" when nobody said */
function eventOf(section: Section, doc: Document, events: EventChoice[]) {
  const said = section.eventName || String(doc.pieces.find((p) => section.marks.some((m) => m.piece === p.id))?.facts?.find((f) => f.field === "event" && f.sure)?.value ?? "")
  return said ? (eventCalled(said, events)?.slug ?? "?") : section.event
}

function sameName(section: Section, doc: Document, events: EventChoice[], solves: Solve[]) {
  const piece = doc.pieces.find((p) => section.marks.some((m) => m.piece === p.id))
  // a solve in your competitions is not a practice solve or a note
  if (section.solveKind && section.solveKind !== "competition") return { piece, event: "", found: [] as Solve[] }
  const event = eventOf(section, doc, events)
  const name = nameKey(section.title)
  return { piece, event, found: name ? solves.filter((s) => nameKey(s.name) === name && (!event || s.eventSlug === event)) : [] }
}

/** the solves to link without asking, by section id */
export function certain(sections: Section[], doc: Document, events: EventChoice[], solves: Solve[]) {
  const picked = sections.flatMap((section) => {
    const { piece, event, found } = sameName(section, doc, events, solves)
    const only = event && found.length === 1 ? found[0] : undefined
    if (!only || only.writeup) return []
    // a linked solve's record fills the draft, so nothing the file says may differ from it
    const record: Record<string, unknown> = { category: only.category, solved: only.day, solvedTime: only.time, points: only.points, difficulty: only.difficulty, challengeAuthor: only.author }
    const differs = piece?.facts?.some((f) => record[f.field] !== undefined && f.value !== undefined && String(record[f.field]).toLowerCase() !== String(f.value).toLowerCase())
    return differs ? [] : [[section.id, only.uid] as const]
  })
  // two files that claim one solve: neither is certain
  return new Map(picked.filter(([, uid]) => picked.filter((p) => p[1] === uid).length === 1))
}

export function hintsFor(sections: Section[], doc: Document, events: EventChoice[], solves: Solve[]): Record<string, Hint> {
  return Object.fromEntries(sections.map((section) => {
    const { piece, found } = sameName(section, doc, events, solves)
    const free = found.filter((s) => !s.writeup)
    const folders = (piece?.about?.folder ?? "").split("/").filter(Boolean).reverse()
    const hint: Hint = {}
    if (!section.solve && free.length === 1) hint.solve = { uid: free[0].uid, name: free[0].name, event: free[0].event }
    if (!section.meta.category && !piece?.facts?.some((f) => f.field === "category")) {
      const category = folders.map((f) => categoryNamed(f)).find((c) => c && c !== "notes")
      if (category) hint.category = category
    }
    if (!section.eventName && !section.event && !piece?.facts?.some((f) => f.field === "event")) {
      const known = folders.map((f) => eventCalled(f, events)).find(Boolean)
      if (known) hint.event = known.name
    }
    return [section.id, hint]
  }))
}
