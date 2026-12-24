/*
  What Home shows. The numbers and the days are the ones the statistics and the
  activity pages use, so the three can never disagree. Read only, and it stays on
  this computer: unlike the website, it may name your private records.
*/
import { loadDashboard } from "./dashboard"
import { readLibrary } from "./media/library"
import { amount, report } from "./statistics/engine"
import { collectStatistics } from "./statistics/collect"
import { listWriteups } from "./writeups"
import { snapshot } from "../server/snapshot"

type Import = { id: string; name: string; phase: string; chosen: number; error?: string }
/** something unfinished, what is wrong with it, and the page where it is settled */
export type Attention = { title: string; why: string; to: string; action: string }

const RECENT = 8
/** an older backup than this, with changes since, is worth saying */
const STALE_DAYS = 7

export const loadHome = (...args: Parameters<typeof loadHomeNow>) => snapshot(() => loadHomeNow(...args))

function loadHomeNow({ root, backupDir, now, imports }: { root: string; backupDir: string; now: Date; imports: () => Import[] }) {
  const base = loadDashboard({ root, backupDir, now })
  const attention: Attention[] = []
  /** one part that cannot be read never takes the page with it */
  function part<T>(what: string, fallback: T, read: () => T): T {
    try {
      return read()
    } catch (error) {
      broken(what, (error as Error).message)
      return fallback
    }
  }
  /** a file that cannot be read goes first, and is said once */
  function broken(what: string, why: string) {
    if (!attention.some((a) => a.why === why)) attention.unshift({ title: `${what} could not be read`, why, to: "#/backups", action: "open backups" })
  }

  for (const s of part("your imports", [], imports)) {
    const to = `#/import/${s.id}`
    if (s.phase === "failed") attention.push({ title: `“${s.name}” could not be read`, why: s.error ?? "the import stopped with an error.", to, action: "try again" })
    else if (s.phase === "stopped") attention.push({ title: `reading “${s.name}” was stopped`, why: "studio closed before it was done.", to, action: "try again" })
    else if (s.phase === "ready") attention.push({ title: `“${s.name}” is not a draft yet`, why: "it was imported and never finished.", to, action: "finish it" })
  }

  const missing = part("your pictures", [], () => readLibrary(root).missing.filter((m) => !m.live || !m.working))
  for (const [id, uses] of Map.groupBy(missing, (m) => m.id)) {
    const names = [...new Set(uses.map((m) => m.target.split("/").at(-1)!))]
    attention.push({ title: `“${uses[0].title}” is missing ${names.length === 1 ? "a picture" : `${names.length} pictures`}`, why: `${names.slice(0, 3).join(", ")} ${names.length === 1 ? "is" : "are"} used in the text and not there.`, to: `#/edit/${id}`, action: "open it" })
  }

  const { last, changed } = base.backup
  const age = last ? Math.floor((now.getTime() - Date.parse(last)) / 86_400_000) : undefined
  if (changed > 0 && (age === undefined || age >= STALE_DAYS)) {
    attention.push({ title: age === undefined ? "nothing is backed up yet" : `the last backup is ${age} days old`, why: `${changed} ${changed === 1 ? "file has" : "files have"} no copy outside the project.`, to: "#/backups", action: "back up" })
  }

  for (const why of base.notes) attention.push({ title: "the counting noticed something", why, to: "#/calendar/check", action: "have a look" })

  const counted = part("your numbers", undefined, () => collectStatistics(root, now))
  for (const why of base.warnings) broken("a file", why)
  const solves = counted?.data.solves ?? []
  const archive = new Set(counted?.data.platforms.filter((p) => p.archive).map((p) => p.id))
  // no numbers at all is said as that. a zero would be made up
  // the same rule as before: what the website counts, and your private archive on
  // top. anything else you keep private is said apart, not added in
  const total = base.totals.all + base.kept
  const numbers = counted && {
    total,
    elsewhere: Math.max(0, amount(solves) - total),
    practice: base.totals.practice + base.kept,
    /** a part of practice, not something on top of it */
    archive: amount(solves.filter((s) => s.group === "practice" && archive.has(s.platform))),
    competition: base.totals.competitions,
    played: report(counted.data, { range: "all" }).competitions.length,
    website: base.totals.all,
  }

  const days: Record<string, { n: number; here: boolean }> = {}
  for (const c of counted?.data.contributions ?? []) {
    if (c.day > base.today) continue
    const day = (days[c.day] ??= { n: 0, here: true })
    day.n += c.count
    if (c.public) day.here = false
  }

  const recent = (counted?.calendar.rows ?? [])
    .filter((r) => r.count > 0 && r.day <= base.today && r.kind !== "draft")
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, RECENT)
    .map((r) => ({
      day: r.day,
      text: r.kind === "published" ? `published “${r.name ?? r.writeup?.title}”`
        : r.kind === "event" ? `took part in ${r.event ?? r.name}`
        : r.name ? `solved ${r.name}`
        : `${r.count} ${r.kind}${r.count === 1 ? "" : "s"}`,
      about: r.event ?? r.label,
      to: (r.kind === "published" && r.writeup ? `#/edit/${r.writeup.id}` : r.link?.to) ?? (r.writeup ? `#/edit/${r.writeup.id}` : "#/calendar"),
      here: !r.public,
    }))

  const writing = part("your write-ups", [], () => listWriteups(root))
    .map((w) => ({ id: w.id, title: w.title, event: w.group.name, category: w.category, edited: w.edited, draft: w.status === "draft", working: w.working }))
    .sort((a, b) => b.edited.localeCompare(a.edited) || a.title.localeCompare(b.title))

  return { ...base, numbers: numbers ?? null, days, recent, writing, attention }
}

export type Home = ReturnType<typeof loadHome>
