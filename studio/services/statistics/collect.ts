/*
  Your files, turned into the records the statistics are worked out from. Read
  only, and nothing is kept: every number comes from the same lists and the same
  counting the other pages use.
*/
import { dayIn } from "../../../src/lib/activity"
import { CATEGORIES, type Category, categoryNamed } from "../../../src/lib/categories"
import { competitions } from "../../../src/lib/competitions"
import { eventId, folderFor, type PublicEvent } from "../../../src/lib/ctfd"
import { createSafeFs } from "../../server/safe-fs"
import { calendarOf } from "../calendar/read"
import { statistics } from "../dashboard"
import { keyOf, practiceOf, readSynced } from "../practice/service"
import { publishingRules } from "../upcoming/service"
import { ctfEvents, listWriteups, solveList } from "../writeups"
import { amount, type Competition, type Dataset, labelFor, type Solve } from "./engine"
import { snapshot } from "../../server/snapshot"

const RESTRICTED: Record<string, string> = { pwncollege: "pwn.college asks everyone not to publish solutions" }

const siteKey = (record: string | undefined, topic: string | undefined): Category | undefined =>
  record && Object.hasOwn(CATEGORIES, record) ? (record as Category) : categoryNamed(topic ?? "")

export const collectStatistics = (...args: Parameters<typeof collectStatisticsNow>) => snapshot(() => collectStatisticsNow(...args))

function collectStatisticsNow(root: string, now: Date) {
  const today = dayIn(now)
  const writeups = listWriteups(root)
  const doc = (id: string | undefined) => {
    const found = id ? writeups.find((w) => w.id === id) : undefined
    return found && { id: found.id, title: found.title, status: found.status }
  }

  /* practice */

  const practice = practiceOf(root, now)
  const synced = readSynced(root)
  const solves: Solve[] = []
  /** a calendar record of a synced solve, and what its module is called */
  const modules = new Map<string, string>()
  for (const p of practice.platforms) {
    const entries = p.kind === "synced" ? synced[p.id as keyof typeof synced] : []
    const records = new Map(entries.map((e) => [keyOf(e), e]))
    const rated = p.kind === "listed" || p.items.some((i) => "difficulty" in i && i.difficulty)
    const shared = {
      group: "practice" as const, platform: p.id, platformName: p.name, public: p.public, to: `#/platform/${p.id}`,
      ...(RESTRICTED[p.id] && { restricted: RESTRICTED[p.id] }),
    }
    for (const item of p.items) {
      const record = records.get(item.ref)
      const category = siteKey(record?.category, item.category)
      const solve: Solve = {
        ...shared,
        key: `${p.id}:${item.ref}`,
        name: item.name,
        n: 1,
        category,
        topic: item.category,
        difficulty: "difficulty" in item ? item.difficulty || undefined : undefined,
        rated,
        tags: "tags" in item ? item.tags : undefined,
        day: item.day,
        writeup: item.writeup,
      }
      solves.push(solve)
      if (record) modules.set(record.id, labelFor(solve))
    }
    // the website's published total counts even when there is no list behind it here
    const unnamed = Math.max(p.total, p.lost ?? 0) - p.items.length
    if (unnamed > 0) solves.push({ ...shared, key: `${p.id}:unnamed`, n: unnamed, rated: false })
  }

  /* competitions: what you recorded, then write-ups about solves that are not in there */

  const events = ctfEvents(root)
  const linked = new Map(solveList(root).map((s) => [s.uid, s.writeup]))
  const recorded: PublicEvent[] = events.map((e) => ({
    name: e.name,
    folder: folderFor(e),
    total: e.solves.length,
    categories: [],
    solves: e.solves.map((s, i) => {
      const uid = s.uid ?? `${eventId(e)}-${i}`
      return { uid, category: s.category, day: s.day, name: s.name, writeup: linked.get(uid) }
    }),
  }))
  const counted = competitions(recorded, writeups
    .filter((w) => w.status === "published" && w.group.kind === "competition" && w.category !== "notes" && !w.archive)
    .map((w) => ({ id: w.id, uid: w.uid, title: w.title, href: `/writeups/${w.id}`, category: w.category, slug: w.group.slug, event: w.group.name, day: w.solved })))

  const entered: Competition[] = events.map((e) => ({
    id: eventId(e), name: e.name, start: e.start, end: e.end, stage: e.stage, team: e.team, rank: e.rank, teams: e.teams, score: e.score,
  }))
  const holds = (name: string, folder: string, id: string | undefined, start?: string, end?: string) =>
    publishingRules(root, folder, id, now).warnings[0]
      ?? (start && start > today ? `“${name}” has not started` : end && end >= today ? `“${name}” is not over` : undefined)

  counted.rows.forEach((row, n) => {
    const event = events[n]
    let id = event && eventId(event)
    if (!event) {
      const first = writeups.find((w) => `/writeups/${w.id}` === row.solves[0]?.href)
      id = first?.group.slug ?? row.name
      entered.push({ id, name: row.name })
    }
    const hold = holds(row.name, event ? folderFor(event) : id!, event && id, event?.start, event?.end)
    row.solves.forEach((s, i) => {
      // the recorded ones come first, in the order they are in the list
      const own = event?.solves[i]
      const writeup = doc(own ? linked.get(own.uid ?? `${eventId(event)}-${i}`) : writeups.find((w) => `/writeups/${w.id}` === s.href)?.id)
      solves.push({
        key: s.key, group: "competition", platform: "ctf", platformName: "competitions",
        name: own?.name ?? s.name, n: 1,
        category: siteKey(s.category, s.category), topic: s.category,
        difficulty: own?.difficulty, rated: true, tags: own?.tags,
        day: s.day, points: own?.points, event: row.name, eventId: id,
        public: true, writeup, ...(hold && writeup?.status !== "published" && { hold }),
        to: event ? `#/competition/${id}` : writeup ? `#/edit/${writeup.id}` : "#/competitions",
      })
    })
  })

  /* what the calendar counts, day by day */

  const calendar = calendarOf(root, now)
  const contributions = calendar.rows.filter((r) => r.count > 0).map((r) => ({
    day: r.day, count: r.count, kind: r.kind as Exclude<typeof r.kind, "draft">, group: r.group, platform: r.platform,
    category: r.topic ?? modules.get(r.id) ?? r.category, public: r.public,
    ...(r.aggregate && { aggregate: true as const }), ...(r.hand && { hand: true as const }),
  }))

  const used = new Set(solves.flatMap((s) => (s.writeup ? [s.writeup.id] : [])))
  const data: Dataset = {
    today,
    solves,
    contributions,
    competitions: entered,
    articles: writeups.map((w) => ({
      id: w.id, title: w.title, status: w.status, category: w.category, published: w.status === "published" ? w.published : undefined,
      written: w.written, notes: w.category === "notes", linked: used.has(w.id),
    })),
    platforms: practice.platforms.map((p) => ({
      id: p.id, name: p.name, public: p.public,
      ...(p.archive && { archive: true }),
      backlog: practice.backlog.filter((t) => t.status !== "solved" && (t.platform === p.id || t.platform === p.name)).length,
      revisit: p.items.filter((i) => "revisit" in i && i.revisit).length,
      ...(RESTRICTED[p.id] && { restricted: true }),
    })),
  }

  /* what is worth correcting. nothing here is changed by looking */

  const site = statistics(createSafeFs(root), now)
  const named = (s: Solve) => s.name !== undefined
  const list = (items: Solve[]) => items.map((s) => ({ label: s.name ?? `${s.n} without names`, where: s.event ?? s.platformName, to: s.to }))
  const looks = (...prefixes: string[]) => calendar.looks
    .filter((l) => prefixes.some((p) => l.key.startsWith(p)))
    .map((l) => ({ label: l.text, where: l.day ?? "", to: "#/calendar/check" }))
  const quality = {
    undated: list(solves.filter((s) => named(s) && !s.day)),
    uncategorised: list(solves.filter((s) => named(s) && !s.category && !s.topic)),
    unrated: list(solves.filter((s) => named(s) && s.rated && !s.difficulty)),
    unnamed: list(solves.filter((s) => !named(s))),
    unlinked: data.articles.filter((a) => !a.linked && !a.notes).map((a) => ({ label: a.title, where: a.status, to: `#/edit/${a.id}` })),
    duplicates: looks("twins:", "twice:"),
    calendarTotals: contributions.filter((c) => c.aggregate).reduce((n, c) => n + c.count, 0),
    unreadable: site.warnings,
    /** what the website says, next to what you have here */
    site: {
      practice: site.totals.practice,
      competitions: site.totals.competitions,
      here: {
        practice: amount(solves.filter((s) => s.group === "practice" && s.public)),
        competitions: amount(solves.filter((s) => s.group === "competition")),
        private: amount(solves.filter((s) => !s.public)),
      },
    },
  }
  return { data, quality, calendar }
}
export type Quality = ReturnType<typeof collectStatistics>["quality"]
