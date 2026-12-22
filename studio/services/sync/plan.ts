/*
  What a platform said, next to what you have. Nothing is written here.

  A solve is recognised by the platform's own id, never by its title alone. What
  is saved stays: a solve the platform stops listing, a day you already have, your
  notes, tags and links. Wherever only you can know, it is a question, and the
  answer is part of the plan you confirm.
*/
import { dayIn, type Entry, parseEntries } from "../../../src/lib/activity"
import type { Ledger } from "../../../src/lib/pwncollege"
import { decide, mergeImported, overlapsOf, sameNameAs } from "../../../src/lib/sync"
import { createStore, sha256 } from "../../server/store"
import { joinDocument, patchFrontmatter, splitDocument } from "../frontmatter"
import type { Changes } from "../journal"
import { measure, unmeasured } from "../preview"
import { plain } from "../competitions/rows"
import { json, liveOf, MANUAL, OWN, readFile, same, type Synced, syncedPath, withArticles } from "../practice/files"
import { matchOf } from "../practice/rows"
import { clean, distinct, keyOf, type Preview as PracticePreview, readState, readSynced, says, syncedItem } from "../practice/service"
import { listWriteups, writable } from "../writeups"
import { nameOf } from "./platforms"

export const LEDGER = "data/activity/private/pwncollege-ledger.json"

export type Found = {
  platform: Synced
  incoming: Entry[]
  /** parts that did not answer */
  failed: string[]
  ledger?: Ledger
}
/** your answers, by the id of what they are about */
export type Choices = {
  /** a new record → the saved one it is, or "new" */
  same?: Record<string, string>
  /** take the platform's day instead of the saved one */
  day?: Record<string, "take" | "keep">
  /** what to do with a saved solve the platform does not list */
  gone?: Record<string, "keep" | "remove">
  /** a day with an unnamed number of yours */
  overlap?: Record<string, "included" | "additional" | "">
  /** a named record you typed → is it the synced one? */
  typed?: Record<string, "same" | "different" | "">
  /** something in your backlog → is it this solve? */
  todo?: Record<string, "yes" | "no">
}
export type Question = {
  kind: keyof Choices
  id: string
  text: string
  hint?: string
  options: [value: string, label: string][]
  answer: string
  /** nothing can be saved before this is answered */
  must?: true
}
export type Preview = PracticePreview & {
  platform: Synced
  /** how many here, how many after saving, how many the platform lists */
  counts: { before: number; after: number; remote: number }
  fresh: { name: string; category: string; day?: string }[]
  questions: Question[]
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export function planSync(root: string, found: Found, choices: Choices, now: Date) {
  const { platform } = found
  const name = nameOf(platform)
  const today = dayIn(now)
  const state = readState(root)
  const own = structuredClone(state.own)
  const saved = readSynced(root)[platform]
  const manualBefore = parseEntries(readFile(root, MANUAL, []))
  let manual = [...manualBefore]
  const writeups = listWriteups(root)
  const changes: Changes = new Map()
  const out: Preview = {
    platform, counts: { before: 0, after: 0, remote: 0 }, fresh: [], questions: [],
    rows: [], errors: [], warnings: [], infos: [], added: [], changed: [], removed: [], links: [], platforms: [], ...unmeasured(),
  }
  const line = (e: Entry) => says(syncedItem(platform, e))
  /** the answer you gave, when it is one of the options */
  const ask = (q: Omit<Question, "answer">, fallback: string) => {
    const given = choices[q.kind]?.[q.id]
    const answer = q.options.some(([value]) => value === given) ? given! : fallback
    out.questions.push({ ...q, answer })
    return answer
  }

  const incoming = found.incoming.filter((e) => e.day <= today)
  if (incoming.length < found.incoming.length) out.infos.push(`${count(found.incoming.length - incoming.length, "solve")} dated in the future, left out for now`)
  const merged = mergeImported(saved, incoming)
  let { entries } = merged
  const added = new Map(merged.added.map((e) => [e.id, e]))
  // a part that did not answer says nothing about what is gone
  const gone = new Map(found.failed.length ? [] : merged.missing.map((e) => [e.id, e]))

  /* the platform gave something another name: still one solve */
  const bare = (e: Entry) => syncedItem(platform, e)
  /** may be the one with a new name. what became of them is only a question once that is answered */
  const unclear = new Set<Entry>()
  for (const fresh of merged.added) {
    const near = [...gone.values()].filter((old) => old.day === fresh.day && (plain(bare(old).category) === plain(bare(fresh).category) || plain(bare(old).name) === plain(bare(fresh).name)))
    if (!near.length) continue
    const answer = ask({
      kind: "same", id: fresh.id, must: true, text: `is “${bare(fresh).name}” new, or only a new name?`,
      hint: `${name} lists it on ${fresh.day}, and stopped listing ${near.length === 1 ? "one" : "some"} you have from that day.`,
      options: [["", "choose…"], ...near.map((old): [string, string] => [old.id, `it is “${bare(old).name}” with a new name`]), ["new", "a different one"]],
    }, "")
    if (!answer) near.forEach((e) => unclear.add(e))
    const old = gone.get(answer)
    if (!old) continue
    gone.delete(old.id)
    added.delete(fresh.id)
    const [from, to] = [keyOf(old), keyOf(fresh)]
    entries = entries.filter((e) => e !== old).map((e) => (e === fresh ? { ...fresh, day: old.day, ...(old.overlap && { overlap: old.overlap }) } : e))
    out.changed.push({ before: line(old), after: line({ ...fresh, day: old.day }) })
    // everything of yours goes along
    if (own.about[from]) {
      own.about[to] = { ...own.about[from], ...own.about[to] }
      delete own.about[from]
    }
    for (const t of own.backlog) if (t.solved?.platform === platform && t.solved.ref === from) t.solved.ref = to
    const doc = old.uid && fresh.uid ? writeups.find((w) => w.uid === old.uid) : undefined
    if (doc?.status === "draft") {
      const parts = splitDocument(createStore(root).read(writable(root, doc.path)).toString("utf8"))
      changes.set(doc.path, Buffer.from(joinDocument({ ...parts, head: patchFrontmatter(parts.head, { uid: fresh.uid }) })))
      out.links.push(`${bare(fresh).name} ↔ ${doc.id} (draft)`)
    } else if (doc) {
      // the article itself is only ever changed by publishing. the link is kept beside it
      own.about[to] = { ...own.about[to], writeup: doc.id }
      out.links.push(`${bare(fresh).name} ↔ ${doc.id}`)
    }
  }

  /* another day than the one you have */
  for (const { saved: old, day } of merged.redated) {
    if (day > today) continue
    const answer = ask({ kind: "day", id: old.id, text: `${bare(old).name}: which day?`, options: [["keep", `keep ${old.day}`], ["take", `take ${day}, from ${name}`]] }, "keep")
    if (answer !== "take") continue
    entries = entries.map((e) => (e.id === old.id ? { ...e, day } : e))
    out.changed.push({ before: line(old), after: line({ ...old, day }) })
  }

  /* saved here, not listed there any more */
  for (const old of gone.values()) {
    if (unclear.has(old)) continue
    const answer = ask({
      kind: "gone", id: old.id, text: `${name} does not list “${bare(old).name}” any more`,
      hint: "it may be hidden, moved or renamed there. that does not undo your solve.",
      options: [["keep", "keep it"], ["remove", "remove it here too"]],
    }, "keep")
    if (answer !== "remove") continue
    entries = entries.filter((e) => e.id !== old.id)
    out.removed.push(line(old))
    if (own.about[keyOf(old)]) out.infos.push(`your notes about “${bare(old).name}” stay on this computer, in case it comes back`)
  }

  /* what you typed yourself, before the platform told us */
  for (const { typed, record } of sameNameAs(manual, entries).filter((pair) => pair.typed.count === 1)) {
    const must = added.has(record.id) ? { must: true as const } : {}
    const answer = ask({
      kind: "typed", id: typed.id, ...must, text: `you logged “${typed.title}” on ${typed.day} by hand. is it the same solve?`,
      hint: "same: the synced one stays and the typed one goes, so the day counts it once.",
      options: [["", must.must ? "choose…" : "decide later, both count"], ["same", "yes, the same"], ["different", "no, count both"]],
    }, "")
    if (answer !== "same") continue
    manual = manual.filter((e) => e !== typed)
    if (typed.writeup && !own.about[keyOf(record)]?.writeup) own.about[keyOf(record)] = { ...own.about[keyOf(record)], writeup: typed.writeup }
    out.infos.push(`“${typed.title}” counts once now. the line you typed is taken out of ${MANUAL}`)
  }
  for (const { day, unnamed, records } of overlapsOf(manual, entries)) {
    const answer = ask({
      kind: "overlap", id: day, text: `${day}: you logged ${count(unnamed, "solve")} without a name, and ${name} has ${records.length}. are they the same?`,
      hint: records.slice(0, 5).map((r) => bare(r).name).join(", ") + (records.length > 5 ? "…" : ""),
      options: [["", "decide later, counted as part of yours"], ["included", "yes, already in my number"], ["additional", "no, they come on top"]],
    }, "")
    if (answer === "included" || answer === "additional") entries = decide(entries, records.map((r) => r.id), answer)
  }

  /* your backlog */
  const items = distinct(entries).map((e) => ({ ...syncedItem(platform, e), ref: keyOf(e) }))
  for (const todo of own.backlog) {
    const waiting = todo.status === "solved" && todo.solved?.platform === platform && !todo.solved.ref
    if (!waiting && (todo.status === "solved" || todo.platform !== platform)) continue
    const match = matchOf(todo, items)
    // “level 1” is in every module: a name that is not unique proves nothing
    if (!match || (match.kind === "alike" && items.filter((i) => plain(i.name) === plain(todo.name)).length > 1)) continue
    const answer = ask({
      kind: "todo", id: todo.uid, text: `“${todo.name}” in your backlog: is it ${says(match.with)}?`,
      hint: `${match.why}. yes: it is marked as solved, and its notes and tags come along.`,
      options: [["yes", "yes, that one"], ["no", "no, leave it"]],
    }, match.kind === "same" ? "yes" : "no")
    if (answer !== "yes") continue
    const { ref } = match.with
    own.backlog = own.backlog.map((t) => (t === todo ? { ...todo, status: "solved", solved: { platform, ref } } : t))
    const kept = clean({ url: todo.url, tags: todo.tags, notes: todo.notes, revisit: todo.revisit, ...own.about[ref] })
    if (Object.keys(kept).length) own.about[ref] = kept
  }

  /* only what the platform calls it now */
  for (const e of merged.existing) {
    const old = saved.find((s) => s.id === e.id)!
    if (old.title !== e.title || old.category !== e.category || old.uid !== e.uid) out.changed.push({ before: `${line(old)}`, after: `${line(e)}` })
  }

  /* the files */
  const live = liveOf(writeups.filter((w) => w.status === "published"))
  const ordered = (list: Entry[]) => [...list].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
  const next = withArticles(ordered(entries), own.about, live)
  // the order in the file is nothing anyone needs to confirm
  if (!same(next, ordered(saved))) changes.set(syncedPath(platform), json(parseEntries(next)))
  if (!same(own, state.own)) changes.set(OWN, json(own))
  if (manual.length !== manualBefore.length) changes.set(MANUAL, json(manual))
  // which solve is which, for the next time. on its own it is nothing you need to confirm
  if (changes.size && found.ledger && !same(found.ledger, readFile(root, LEDGER, {}))) changes.set(LEDGER, json(found.ledger))

  out.fresh = [...added.values()].map((e) => bare(e)).sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name))
  out.added = [...added.values()].map(line)
  out.counts = { before: distinct(saved).length, after: distinct(next).length, remote: distinct(incoming).length }
  const { before, after, remote } = out.counts
  if (before !== after) out.platforms.push({ name, before, after, public: true })
  if (found.failed.length) out.warnings.push(`${found.failed.join(", ")} did not answer. this comes from the rest, and nothing is said about solves that may be missing`)
  else if (remote < before) out.warnings.push(`${name} lists ${remote} now, and you have ${before} saved. nothing goes away because of that, unless you say so`)
  const open = out.questions.filter((q) => q.must && !q.answer).length
  if (open) out.errors.push(`${count(open, "question")} ${open === 1 ? "needs" : "need"} your answer first`)

  const files = measure(root, changes, now, out)
  const token = sha256(JSON.stringify([found, choices, files.map((f) => [f.path, f.before, f.after]), out]))
  return { preview: out, token, files, changes, empty: !files.length }
}
