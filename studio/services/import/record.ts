/*
  Chosen sections that are also solves of yours. You say so for each one: that a
  document has a section, or names someone, proves nothing. What is recorded comes
  from the details of the draft, and goes through the same rules, numbers and files
  as adding it on the competitions page.
*/
import { dayIn } from "../../../src/lib/activity"
import { type CtfSolve, eventId } from "../../../src/lib/ctfd"
import { createStore, sha256 } from "../../server/store"
import { Invalid } from "../backup"
import { matchOf, readRow, rowOf } from "../competitions/rows"
import { type AddRow, type Op, planChange } from "../competitions/service"
import { PRIVATE_LIST } from "../publish"
import { ctfEvents, eventChoices } from "../writeups"
import { isShared } from "./metadata"
import type { Section, Work } from "./sections"

export type Recorded = {
  /** "practice", "archive" and "record-link" are planned by the practice service, next to this */
  choice: "draft" | "new" | "other" | "link" | "practice" | "archive" | "record-link"
  /** a solve you have that this may be */
  match?: { uid: string; name: string; why: string; writeup?: string }
  /** why it cannot be recorded like this */
  problem?: string
  /** the competition is not in your list yet, so recording adds it */
  newCompetition?: boolean
}

/** always the same for the same section, so what you reviewed is what is written. letters only, like every solve id */
export function uidFor(session: string, section: string, used: Set<string>) {
  for (let n = 0; ; n++) {
    const uid = [...Buffer.from(sha256(`${session}/${section}/${n}`), "hex").subarray(0, 12)].map((b) => "abcdefghijklmnopqrstuvwxyz"[b % 26]).join("")
    if (!used.has(uid)) return uid
  }
}

type Item = { section: Section; uid?: string; title: string; event: { slug: string; name: string; competition?: string }; meta: Record<string, unknown> }

export function recordPlan(root: string, items: Item[], work: Work, now: Date) {
  const events = ctfEvents(root)
  const choices = eventChoices(root)
  const base = createStore(root).hash(PRIVATE_LIST)
  const groups: Extract<Op, { type: "import" }>["groups"] = []
  const bySlug = new Map<string, (typeof groups)[number]>()
  const order: number[] = []
  const linked = new Map(events.flatMap((e) => e.solves.map((s) => [s.uid, s] as const)))

  const found = items.map(({ section, uid, title, event, meta }, i): Recorded => {
    const choice = section.solve ? "link" : section.record === "link" ? "record-link" : (section.record || "draft")
    if (choice === "link" || choice === "practice" || choice === "archive" || choice === "record-link") return { choice }
    const row = rowOf({ name: title, category: meta.category as string, day: meta.solved, time: meta.solvedTime, points: meta.points, difficulty: meta.difficulty, author: meta.challengeAuthor, tags: meta.tags } as Partial<CtfSolve>)
    const known = events.find((e) => eventId(e) === event.competition)
    const match = known && matchOf(readRow(row, dayIn(now)).solve, known.solves)
    const result: Recorded = {
      choice,
      ...(match?.with.uid && { match: { uid: match.with.uid, name: match.with.name, why: match.why } }),
      ...(!known && event.slug && { newCompetition: true }),
    }
    if (choice === "draft") return result
    if (!event.slug || !title) return { ...result, problem: "its title and event come first" }
    if ((choices.find((c) => c.slug === event.slug)?.kind ?? (work.defaults.archive ? "platform" : "competition")) !== "competition") return { ...result, problem: `“${event.name}” is not a competition, so it has no competition solves` }
    const input: AddRow = { row, uid, decision: choice === "other" ? "add" : "" }
    let group = bySlug.get(event.slug)
    if (!group) {
      const shared = isShared(event, work) ? work.defaults : {}
      group = known
        ? { event: eventId(known), rows: [] }
        : { fields: { name: event.name, folder: event.slug, stage: shared.stage, start: shared.start, end: shared.end }, rows: [] }
      bySlug.set(event.slug, group)
      groups.push(group)
    }
    group.rows.push(input)
    return result
  })
  // rows are numbered through all groups, in the order of the groups
  for (const group of groups) for (const { uid } of group.rows) order.push(items.findIndex((x) => x.uid === uid))

  const op: Op = { type: "import", groups }
  try {
    const plan = planChange(root, op, base, now)
    for (const r of plan.preview.rows) {
      const at = found[order[r.index]]
      if (r.state === "wrong") at.problem = Object.entries(r.problems ?? {}).map(([key, why]) => `${key === "day" ? "solved date" : key}: ${why}`).join("; ")
      // also one that is plainly the same: its draft would name a solve that is never made
      if (r.state === "decide" || r.state === "skip") at.problem = `you may have this one already: ${r.recorded}, ${r.why}`
    }
    for (const { section, title } of items) if (section.solve && linked.has(section.solve)) plan.preview.links.push(`${linked.get(section.solve)!.name} ↔ ${title} (new draft)`)
    for (const r of plan.preview.rows) if (r.state === "new") plan.preview.links.push(`${items[order[r.index]].title} ↔ its new draft`)
    return { found, base, preview: plan.preview, files: plan.files, changes: plan.changes, competition: plan.opened }
  } catch (error) {
    if (!(error instanceof Invalid) || !groups.length) throw error
    // a name or a date the competition cannot have: said here, and nothing is recorded
    const plan = planChange(root, { type: "import", groups: [] }, base, now)
    plan.preview.errors.push(error.message)
    return { found, base, preview: plan.preview, files: [], changes: new Map<string, Buffer | null>(), competition: "" }
  }
}
