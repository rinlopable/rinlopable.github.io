/*
  Everything the calendar page shows. The counting is the website's own (`collect`,
  through the dashboard); this file only says what each number is made of, and adds
  what stays on this computer: names, private platforms, drafts.

  Nothing is kept twice. A solve lives in its practice or competition list, an article
  in its file, and only what you log by hand is written from the calendar.
*/
import { byDay, type Entry, type Note, SOURCES, type Source } from "../../../src/lib/activity"
import { countText, rowsOf, smallOf, VERB } from "../../../src/lib/activity-text"
import { type Category, CATEGORIES, categoryNamed } from "../../../src/lib/categories"
import { calendarEntries, datesToCheck, type SolvedPlatform } from "../../../src/lib/solved"
import { overlapsOf } from "../../../src/lib/sync"
import { TIME_ZONE } from "../../../src/lib/time"
import { createSafeFs } from "../../server/safe-fs"
import { createStore, sha256 } from "../../server/store"
import { competitionsOf } from "../competitions/service"
import { statistics } from "../dashboard"
import { json, MANUAL, OWN_DAYS, ownDays, PRIVATE, readFile, syncedPath } from "../practice/files"
import { ARCHIVE_ID, countedItems } from "../practice/archive"
import { baseOf as practiceBase, practiceOf, readState } from "../practice/service"
import type { Op } from "./plan"

/** what you said is fine as it is. private: ids only, no names */
export const FINE = `${PRIVATE}/calendar.json`
export const PICO_DAYS = "data/activity/picoctf.json"
/** where your answer about a day stays, also after the next sync. the other lists are written anew each time */
export const RULED = [syncedPath("cryptohack"), syncedPath("pwncollege"), PICO_DAYS]
export { json, MANUAL }

type Doc = { id: string; title: string; status: "draft" | "published" }
export type Row = {
  id: string
  day: string
  platform: string
  label: string
  group: "practice" | "competition" | "writeup"
  kind: "solve" | "room" | "event" | "published" | "draft"
  /** typed in with "log something" or activity:add */
  hand?: true
  /** what the record says, and what it adds once everything is counted once */
  said: number
  count: number
  public: boolean
  /** a number without names. it is never matched to a challenge */
  aggregate?: true
  name?: string
  /** visitors can read that name */
  named?: true
  category?: string
  /** the same, as one of the site's own categories */
  topic?: Category
  event?: string
  time?: string
  from: string
  link?: { to: string; label: string }
  writeup?: Doc
  why: string[]
}
type Action = { label: string; op?: Op; to?: string; edit?: string }
export type Look = { key: string; day?: string; text: string; more?: string; actions: Action[]; fixed?: true }

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
/** the calendar calls an article solve:<address> or published:<address> */
const bare = (id: string) => id.replace(/^(solve|published):/, "")
const topicOf = (text?: string) => (!text ? undefined : Object.hasOwn(CATEGORIES, text) ? (text as Category) : categoryNamed(text))
/** what two records must share to be the same solve written twice. looked up, so thousands stay quick */
const nameKey = (r: { platform?: string; name?: string }) => `${r.platform}\n${r.name?.trim().toLowerCase()}`

/** every file a day is worked out from. another tab or program changing one makes a plan stale */
export function baseOf(root: string) {
  const store = createStore(root)
  const fs = createSafeFs(root)
  const paths = [...fs.list("activity"), `${PRIVATE}/ctfd.json`, "data/competitions.json", FINE]
  return sha256(JSON.stringify([practiceBase(root), paths.map((p) => [p, store.hash(p)])]))
}

export const readFine = (root: string) => readFile<{ fine?: string[] }>(root, FINE, {}).fine ?? []

export function calendarOf(root: string, now: Date) {
  const { calendar, today, all: articles, warnings, totals: solveTotals } = statistics(createSafeFs(root), now)
  const practice = practiceOf(root, now)
  const { events } = competitionsOf(root, now)
  const raw = new Map(calendar.entries.map((e) => [e.id, e]))
  const manual = calendar.entries.filter((e) => e.path === MANUAL).map(({ path: _, ...e }): Entry => e)
  const article = new Map(articles.map((w) => [w.id, w]))
  const docOf = (id: string): Doc => ({ id, title: article.get(id)?.title ?? id, status: article.get(id)?.draft === false ? "published" : "draft" })

  /* what the private lists know about a nameless record */

  type Known = { platform?: string; label?: string; name?: string; category?: string; time?: string; writeup?: Doc; link: Row["link"] }
  const known = new Map<string, Known>()
  const own: Row[] = []
  for (const p of practice.platforms) {
    const link = { to: `#/platform/${p.id}`, label: `open ${p.name}` }
    if (p.kind === "synced") {
      for (const i of p.items) known.set(i.ref, { writeup: i.writeup, link })
      continue
    }
    // the archive's public days are numbered across its events, so they are matched below
    if (p.archive && p.public) continue
    // the same order the public file is written in
    const dated = p.items.flatMap((i) => (i.day ? [{ ...i, day: i.day, writeup: undefined, doc: i.writeup }] : [])).sort((a, b) => a.day.localeCompare(b.day))
    const made = p.kind === "own" ? ownDays(p.id, dated, new Set()) : calendarEntries(p.id as SolvedPlatform, dated)
    made.forEach((e, n) => {
      const i = dated[n]
      const more = { platform: p.kind === "own" ? p.id : undefined, label: p.kind === "own" ? p.name : undefined, name: i.name, category: i.category, time: "time" in i ? i.time : undefined, writeup: i.doc, link }
      // a published article about a private one is that same activity, not a second
      const uid = i.ref.startsWith("~") ? undefined : `practice:${i.ref}`
      if (p.public) known.set(e.id, more)
      else if (uid && calendar.all.some((r) => r.uid === uid)) known.set(uid, more)
      else own.push({
        ...more, id: e.id, day: e.day, platform: p.id, label: p.name, group: "practice", kind: "solve", said: 1, count: 1, public: false,
        topic: topicOf(i.category), from: `your ${p.name} list`, why: ["this platform is private, so visitors see nothing of it."],
      })
    })
  }
  const mine = new Map(practice.platforms.flatMap((p) => (p.archive && p.public ? p.items.map((i) => [(i as { ref: string }).ref, { p, i }] as const) : [])))
  const counted = countedItems(readState(root).own).filter((i) => i.day).sort((a, b) => a.day!.localeCompare(b.day!))
  ownDays(ARCHIVE_ID, counted, new Set()).forEach((e, n) => {
    const found = mine.get(counted[n].uid!)
    if (!found) return
    const { p, i } = found
    known.set(e.id, { platform: p.id, label: p.name, name: i.name, category: i.category, time: "time" in i ? i.time : undefined, writeup: i.writeup, link: { to: `#/platform/${p.id}`, label: `open ${p.name}` } })
  })
  for (const e of events) for (const s of e.solves) {
    known.set(`solve:${s.uid}`, { name: s.name, category: s.category, time: s.time, writeup: s.writeup, link: { to: `#/competition/${e.id}`, label: `open ${e.name}` } })
  }

  /* one row for each activity, as the website counts it */

  const notes = <K extends Note["kind"]>(kind: K) => calendar.notes.filter((n): n is Extract<Note, { kind: K }> => n.kind === kind)
  const merged = Map.groupBy(notes("merged"), (n) => n.into)
  const guessed = new Map(notes("unlinked").map((n) => [n.record, bare(n.writeup)]))
  const around = new Map(notes("inside").map((n) => [n.into, n]))
  const within = new Set(notes("inside").flatMap((n) => n.ids))
  const totals = new Map(notes("total").map((n) => [n.id, n]))
  const heavy = new Set(calendar.all.filter((r) => r.total).map((r) => `${r.day} ${r.source} ${r.kind}`))

  const fromOf = (e: (Entry & { path: string }) | undefined, kind: string, about?: Known) =>
    !e ? (kind === "published" ? "the day the write-up went public" : "the solved date in the write-up")
      : e.path === MANUAL ? "logged by hand"
      : e.total ? `${SOURCES[e.source]}'s own number for the day`
      : e.path === OWN_DAYS ? `your ${about?.label ?? "practice"} list`
      : e.source === "ctf" ? "your competition list"
      : RULED.includes(e.path) ? `synced from ${SOURCES[e.source]}`
      : `your ${SOURCES[e.source]} list`

  const rows = calendar.all.map((r): Row => {
    const joined = [r.id, ...(merged.get(r.id) ?? []).map((n) => n.gone)]
    const records = joined.flatMap((id) => raw.get(id) ?? [])
    const about = [...records.flatMap((e) => [e.id, e.uid ?? ""]), r.uid ?? ""].map((key) => known.get(key)).find(Boolean)
    // a record that came from a list says more about where it is from than the article about it
    const main = records.find((e) => e.path !== MANUAL) ?? records[0]
    const published = r.kind === "published"
    const mine = joined.find((id) => id.startsWith("solve:") || id.startsWith("published:"))
    const guess = guessed.get(r.id)
    const writeup = mine ? docOf(bare(mine)) : about?.writeup ?? (r.writeup && article.has(r.writeup) ? docOf(r.writeup) : undefined)
    const name = r.title ?? about?.name
    const category = about?.category ?? r.category
    const said = main?.count ?? 1
    const inside = around.get(r.id)
    const total = totals.get(r.id)
    const aggregate = r.total || said > 1 || (!name && !r.uid && !r.origin)
    const why: string[] = []
    if (published) why.push("publishing counts as an activity of its own. it is not a solve.")
    else if (joined.length > 1) why.push(mine ? "the write-up and the recorded solve are the same one, so it counts once." : `recorded ${joined.length} times, counted once.`)
    else if (!main) why.push("no recorded solve is linked to this write-up, so its solved date is what counts.")
    if (guess) why.push(`the write-up “${docOf(guess).title}” is probably about one of these, so it isn't counted again.`)
    if (inside) why.push(`you logged ${said}. ${inside.ids.length} of them ${inside.ids.length === 1 ? "is" : "are"} listed by name or source here, so ${r.count} more ${r.count === 1 ? "counts" : "count"}.`)
    if (within.has(r.id)) why.push("already part of a number you logged without names.")
    if (total) why.push(`${SOURCES[r.source]} says ${total.said} for this day. ${Math.min(total.known, total.said)} ${total.known === 1 ? "is" : "are"} listed apart, so ${r.count} more ${r.count === 1 ? "counts" : "count"}.`)
    if (r.total) why.push("only a number: it doesn't say which challenges, and not all of them need to be solves.")
    else if (heavy.has(`${r.day} ${r.source} ${r.kind}`)) why.push(`already part of ${SOURCES[r.source]}'s own number for the day.`)
    if (r.kind === "event") why.push("taking part is an activity. it is not a solve.")
    return {
      id: r.id, day: r.day,
      platform: about?.platform ?? r.source, label: about?.label ?? SOURCES[r.source],
      group: published ? "writeup" : r.source === "ctf" ? "competition" : "practice",
      kind: r.kind, said, count: r.count, public: true,
      ...(records.some((e) => e.path === MANUAL) && { hand: true as const }),
      ...(aggregate && { aggregate: true as const }),
      name, ...(r.title && { named: true as const }),
      category, topic: topicOf(category), event: r.event, time: about?.time,
      from: fromOf(main, r.kind, about),
      link: published || (!main && writeup) ? undefined : main?.path === MANUAL ? undefined : about?.link ?? (r.source === "ctf" ? { to: "#/competitions", label: "open competitions" } : { to: Object.hasOwn(SOURCES, r.source) && practice.platforms.some((p) => p.id === r.source) ? `#/platform/${r.source}` : "#/practice", label: `open ${SOURCES[r.source]}` }),
      writeup, why,
    }
  })
  rows.push(...own)

  const tied = new Set([...rows.map((r) => r.writeup?.id), ...practice.platforms.flatMap((p) => p.items.map((i) => i.writeup?.id)), ...events.flatMap((e) => e.solves.map((s) => s.writeup?.id))])
  for (const w of articles) {
    if (!w.draft || !w.solved || tied.has(w.id)) continue
    rows.push({
      id: `draft:${w.id}`, day: w.solved, platform: "writeups", label: SOURCES.writeups, group: "writeup", kind: "draft", said: 0, count: 0, public: false,
      name: w.title, category: w.category, topic: topicOf(w.category), event: w.group.kind === "competition" ? w.group.name : undefined,
      from: "the solved date in a draft", writeup: docOf(w.id), why: ["a draft adds nothing. link it to its recorded solve, and publishing it won't add one either."],
    })
  }
  for (const e of manual.filter((x) => x.day > today)) {
    rows.push({ id: e.id, day: e.day, platform: e.source, label: SOURCES[e.source], group: e.source === "ctf" ? "competition" : "practice", kind: e.kind, hand: true, said: e.count, count: 0, public: false,
      name: e.title, category: e.category, topic: topicOf(e.category), event: e.event, from: "logged by hand", why: ["this day has not come yet, so it doesn't count."] })
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || b.count - a.count || (a.name ?? "~").localeCompare(b.name ?? "~"))

  /* what visitors get: the website's own records, in the website's own words */

  const site = Object.fromEntries([...byDay(calendar.records)].map(([day, { total, records }]) => [day, {
    total,
    published: records.some((r) => r.kind === "published"),
    lines: rowsOf(records).map((r) => ({ verb: r.title ? VERB[r.kind] : undefined, text: r.title ?? countText(r), href: r.title ? r.href : undefined, small: smallOf(r) || undefined, platform: SOURCES[r.source] })),
  }]))

  /* solves that count, and have no day */

  const undated = [
    ...practice.platforms.map((p) => ({
      id: p.id, label: p.name, group: "practice" as const, public: p.public, to: `#/platform/${p.id}`,
      items: p.items.filter((i) => !i.day).map((i) => ({ name: i.name, category: i.category })),
      /** part of a total, and never written down one by one */
      more: Math.max(0, p.total - p.listed),
      note: p.heat ? `${p.name} also gives a number per day without names. some of these are probably in there, but nobody can say which.` : undefined,
    })),
    ...events.map((e) => ({
      id: `event:${e.id}`, label: e.name, group: "competition" as const, public: true, to: `#/competition/${e.id}`,
      items: e.solves.filter((s) => !s.day).map((s) => ({ name: s.name, category: s.category })), more: 0, note: undefined,
    })),
  ].filter((g) => g.items.length + g.more > 0)

  /* worth a look. every answer is yours: nothing here is settled by guessing */

  const looks: Look[] = []
  const row = new Map(rows.map((r) => [r.id, r]))
  const isHand = (id: string) => raw.get(id)?.path === MANUAL
  const says = (id: string) => {
    const r = row.get(id)
    const e = raw.get(id)
    const name = r?.name ?? e?.title ?? (e ? known.get(e.uid ?? "")?.name : undefined) ?? (id.includes(":") ? article.get(bare(id))?.title : undefined)
    return name ? `“${name}”` : `${count(e?.count ?? 1, "solve")} without a name`
  }
  const opens = (ids: string[]): Action[] => {
    const seen = new Map<string, Action>()
    for (const id of ids) {
      if (isHand(id)) seen.set(id, { label: "edit what i logged", edit: id })
      const at = id.startsWith("solve:") || id.startsWith("published:") ? { to: `#/edit/${bare(id)}`, label: "open the write-up" } : row.get(id)?.link ?? known.get(raw.get(id)?.uid ?? "")?.link
      if (at) seen.set(at.to, at)
    }
    return [...seen.values()]
  }

  for (const text of warnings) looks.push({ key: `file:${text}`, text, more: "it is left out until it can be read. fix it in your editor, or bring it back from a backup.", actions: [{ label: "open backups", to: "#/backups" }], fixed: true })

  for (const path of RULED) {
    for (const group of overlapsOf(manual, calendar.entries.filter((e) => e.path === path))) {
      const ids = group.records.map((r) => r.id)
      const { source, total } = group.records[0]
      const label = SOURCES[source as Source]
      const theirs = group.records.reduce((n, r) => n + r.count, 0)
      const rule = (overlap: "included" | "additional"): Op => ({ type: "rule", path, ids, overlap })
      looks.push({
        key: `overlap:${ids.join(",")}`, day: group.day, text: `is this the same activity? you logged ${group.unnamed} without a name, and ${label} has ${theirs}.`,
        more: `${total ? "that is its own number for the day" : group.records.map((r) => r.title ?? "no name").join(", ")}. until you say so, they count as the same.`,
        actions: [{ label: "the same", op: rule("included") }, { label: "different, count both", op: rule("additional") }, ...opens(manual.filter((e) => !e.title && e.day === group.day && e.source === source).map((e) => e.id))],
      })
    }
  }
  for (const n of notes("inside")) {
    const ids = n.open.filter((id) => !RULED.includes(raw.get(id)?.path ?? ""))
    if (!ids.length || !isHand(n.into)) continue
    const r = row.get(n.into)!
    looks.push({
      key: `inside:${n.into}:${ids.join(",")}`, day: r.day, text: `you logged ${r.said} without a name, and ${ids.map(says).join(", ")} ${ids.length === 1 ? "is" : "are"} recorded on the same day.`,
      more: "they count as part of what you logged. if they came on top, raise the number you logged. if they are all of it, remove what you logged.", actions: opens([n.into, ...ids]),
    })
  }
  for (const { into, gone, days } of notes("merged")) {
    if (!days) continue
    const mine = [into, gone].find(isHand)
    const entry = mine ? raw.get(mine) : undefined
    looks.push({
      key: `days:${into}:${gone}:${days.kept}:${days.other}`, day: days.kept, text: `${says(into)} is recorded on two days: ${days.kept} and ${days.other}.`,
      more: `it counts once, on ${days.kept}, because ${days.event ? "the competition's own date wins" : "the earlier one is used"}. correct the one that is wrong.`,
      actions: [...(entry && entry.day !== days.kept ? [{ label: `use ${days.kept} for what i logged`, op: { type: "log-day", id: entry.id, day: days.kept } as Op }] : []), ...opens([into, gone])],
    })
  }
  for (const { writeup: id, record } of notes("unlinked")) {
    const writeup = bare(id)
    looks.push({
      key: `unlinked:${writeup}`, day: row.get(record)?.day, text: `the write-up “${docOf(writeup).title}” is not linked to a recorded solve.`,
      more: "it is counted as one of that competition's solves for now, so nothing is counted twice. link it to the right one.",
      actions: [{ label: "open the write-up", to: `#/edit/${writeup}` }, ...opens([record])],
    })
  }
  const paired = new Set<string>()
  for (const { ids } of notes("twins")) {
    paired.add([...ids].sort().join())
    looks.push({
      key: `twins:${[...ids].sort().join(",")}`, day: row.get(ids[0])?.day, text: `${says(ids[0])} is there ${count(ids.length, "time")} on one day, and each one counts.`,
      actions: [...ids.filter(isHand).slice(0, 1).map((id) => ({ label: "remove what i logged", op: { type: "log-remove", ids: [id] } as Op })), ...opens(ids)],
    })
  }
  // the same name in two places that do not know about each other
  const loose = rows.filter((r) => r.count > 0 && r.name && r.kind !== "published" && (r.hand || r.from === "the solved date in the write-up"))
  const others = [
    ...rows.filter((r) => r.name && r.kind !== "published" && r.kind !== "draft").map((r) => ({ id: r.id, name: r.name, platform: r.platform, day: r.day as string | undefined, to: r.link })),
    ...undated.flatMap((g) => g.items.map((i) => ({ id: `${g.id}/${i.name}`, name: i.name, platform: g.group === "competition" ? "ctf" : g.id, day: undefined, to: { to: g.to, label: `open ${g.label}` } }))),
  ]
  const named = Map.groupBy(others, nameKey)
  for (const r of loose) for (const o of named.get(nameKey(r)) ?? []) {
    if (o.id === r.id) continue
    const pair = [r.id, o.id].sort().join()
    if (paired.has(pair)) continue
    paired.add(pair)
    looks.push({
      key: `twice:${pair}`, day: r.day, text: `“${r.name}” may be there twice: ${r.hand ? "logged by hand" : "in a write-up"} on ${r.day}, and ${o.day ? `recorded on ${o.day}` : "recorded without a day"}.`,
      more: r.hand ? "both count. if it is one solve, remove what you logged." : "both count. if it is one solve, link the write-up to it.",
      actions: [...(r.hand ? [{ label: "remove what i logged", op: { type: "log-remove", ids: [r.id] } as Op }] : []), ...opens([r.id]), ...(o.to ? [o.to] : [])],
    })
  }
  const pico = practice.platforms.find((p) => p.id === "picoctf")
  for (const d of datesToCheck(calendarEntries("picoctf", (pico?.items ?? []).map((i) => ({ day: i.day }))), calendar.entries.filter((e) => e.path === PICO_DAYS))) {
    looks.push({ key: `pico:${d.day}:${d.dated}:${d.shown}`, day: d.day, text: `your list has ${count(d.dated, "picoctf solve")} on ${d.day}, but picoctf itself shows ${d.shown}.`, more: "a date may be one day off. picoctf may use another time zone than you.", actions: [{ label: "open picoctf", to: "#/platform/picoctf" }] })
  }
  for (const e of manual) {
    if (e.day > today) looks.push({ key: `later:${e.id}`, day: e.day, text: `you logged ${says(e.id)} on ${e.day}, which has not come yet.`, more: "it counts from that day on.", actions: opens([e.id]) })
    if (e.writeup && article.get(e.writeup)?.draft !== false) looks.push({ key: `gone:${e.id}:${e.writeup}`, day: e.day, text: `what you logged on ${e.day} points at a write-up that is not public.`, more: "its address is in the public data file. take the link out, or publish the write-up.", actions: opens([e.id]) })
  }

  const fine = readFine(root)
  const names = new Map([...rows.map((r): [string, string] => [r.platform, r.label])].sort((a, b) => a[1].localeCompare(b[1])))
  return {
    base: baseOf(root), today, zone: TIME_ZONE, totals: solveTotals, pending: practice.pending,
    rows, site, undated, manual,
    looks: looks.filter((l) => l.fixed || !fine.includes(l.key)).sort((a, b) => Number(Boolean(b.fixed)) - Number(Boolean(a.fixed)) || (b.day ?? "").localeCompare(a.day ?? "")),
    /** you looked at these and left them as they are */
    settled: looks.filter((l) => !l.fixed && fine.includes(l.key)),
    platforms: [...names],
    articles: articles.filter((w) => !w.draft).map((w) => ({ id: w.id, title: w.title })),
    recent: manual.at(-1)?.source,
  }
}
export type Calendar = ReturnType<typeof calendarOf>
