/*
  What the dashboard shows, worked out from the same files and the same counting
  functions as the site. Read only, and never anything under data/activity/private/.
*/
import { frontmatter } from "../../scripts/writeups"
import { collect, dayIn, parseEntries, type Entry, type WriteupSource } from "../../src/lib/activity"
import { competitions } from "../../src/lib/competitions"
import type { PublicEvent } from "../../src/lib/ctfd"
import { shapeProblem } from "../../src/lib/shapes"
import type { Stats } from "../../src/lib/solved"
import { isDateOnly } from "../../src/lib/time"
import { siteZone } from "./settings/connections"
import { readSettings } from "./settings/store"
import { type OwnPlatform, practicePlatforms } from "../../src/lib/solved-page"
import { interruptedIn } from "./journal"
import { createSafeFs, type SafeFs } from "../server/safe-fs"
import { backupStatus, pendingRecovery } from "./backup"
import { keptDays, keptSolves } from "./practice/archive"
import { OWN, readFile } from "./practice/files"
import { type Own, practiceOf } from "./practice/service"

export type StudioWriteup = {
  id: string
  title: string
  group: string
  category: string
  draft: boolean
  /** when the file was last saved, ISO */
  edited: string
}

const day = (value: unknown) => {
  if (!value) return undefined
  const date = new Date(value as string)
  return Number.isNaN(date.getTime()) ? undefined : isDateOnly(date) ? date.toISOString().slice(0, 10) : dayIn(date)
}

function readWriteups(fs: SafeFs) {
  const files = fs.list("writeups")
  const inside = (path: string) => path.replace(/^(src\/content\/writeups|drafts)\//, "")

  const groups = new Map<string, { name: string; kind: string }>()
  // published folders come last, so their event.yaml wins
  for (const path of [...files].sort().filter((p) => p.endsWith("/event.yaml"))) {
    const data = frontmatter(`---\n${fs.read("writeups", path)}\n---\n`)
    const slug = inside(path).split("/")[0]
    if (typeof data?.name === "string") {
      groups.set(slug, { name: data.name, kind: typeof data.kind === "string" ? data.kind : "competition" })
    }
  }

  return files
    .filter((path) => path.endsWith(".md") && !inside(path).split("/").some((part) => part.startsWith("_")))
    .map((path) => {
      const data = frontmatter(fs.read("writeups", path))
      const id = inside(path).replace(/\.md$/, "").replace(/\/index$/, "").toLowerCase()
      const slug = id.split("/")[0]
      const group = { slug, ...(groups.get(slug) ?? { name: slug.replaceAll("-", " "), kind: "independent" }) }
      const text = (key: string) => (typeof data?.[key] === "string" ? (data[key] as string) : undefined)
      return {
        id,
        group,
        title: text("title") ?? id,
        category: text("category") ?? "misc",
        uid: text("uid"),
        archive: data?.archive === true,
        solved: day(data?.solved),
        published: day(data?.date),
        // anything in drafts/, or not clearly published, is a draft
        draft: path.startsWith("drafts/") || !data || (data.draft !== undefined && data.draft !== false),
        edited: fs.modified("writeups", path).toISOString(),
      }
    })
    .sort((a, b) => b.edited.localeCompare(a.edited) || a.title.localeCompare(b.title))
}

/** every number the site shows, from these files. `fs` can also be the files as they would be */
export function statistics(fs: SafeFs, now: Date) {
  const warnings: string[] = []

  /** one broken file is reported and skipped, never fatal */
  function safely<T>(path: string, fallback: T, read: () => T): T {
    try {
      return read()
    } catch (error) {
      warnings.push(`could not read ${path}: ${(error as Error).message}`)
      return fallback
    }
  }
  const json = <T>(scope: "activity" | "solved" | "competitions" | "practice", path: string, fallback: T, shape: (data: unknown) => T) =>
    fs.list(scope).includes(path) ? safely(path, fallback, () => {
      const data: unknown = JSON.parse(fs.read(scope, path).replace(/^\uFEFF/, ""))
      const problem = shapeProblem(path, data)
      if (problem) throw new Error(problem)
      return shape(data)
    }) : fallback

  const all = readWriteups(fs)
  const published = all.filter((w) => !w.draft)
  const sources: WriteupSource[] = published.map((w) => ({ ...w, href: `/writeups/${w.id}` }))

  const activityFiles = new Map(
    fs.list("activity").map((path) => [path, json<Entry[]>("activity", path, [], parseEntries)]),
  )
  const stats = (name: string) =>
    json<Stats>("solved", `data/solved/${name}.json`, { total: 0, categories: [], difficulty: [] }, (data) => data as Stats)

  const platforms = practicePlatforms((name) => activityFiles.get(`data/activity/${name}.json`) ?? [], stats, undefined, json<OwnPlatform[]>("practice", "data/practice.json", [], (data) => {
    if (!Array.isArray(data)) throw new Error("expected a list of platforms")
    return data as OwnPlatform[]
  }))
  const events = json<PublicEvent[]>("competitions", "data/competitions.json", [], (data) => {
    if (!Array.isArray(data)) throw new Error("expected a list of events")
    return data as PublicEvent[]
  })
  const counted = competitions(
    events,
    sources
      .filter((w) => w.group.kind === "competition")
      .map((w) => ({
        id: w.id, uid: w.uid, archive: w.archive, title: w.title, href: w.href, category: w.category as never,
        slug: w.group.slug, event: w.group.name, day: w.solved,
      })),
  )

  const calendar = collect([...activityFiles.values()].flat(), sources, dayIn(now))
  const activity: Record<string, number> = {}
  for (const r of calendar.records) activity[r.day] = (activity[r.day] ?? 0) + r.count

  const practice = platforms.map(({ label, icon, total }) => ({ label, icon, total }))
  const practiceTotal = practice.reduce((sum, p) => sum + p.total, 0)
  const competitionTotal = counted.rows.reduce((sum, c) => sum + c.total, 0)
  const today = dayIn(now)
  return {
    today,
    all,
    totals: { all: practiceTotal + competitionTotal, practice: practiceTotal, competitions: competitionTotal },
    practice,
    competitions: counted.rows.map(({ name, total }) => ({ name, total })),
    activity,
    /** the same days as records, with why each counts the way it does */
    calendar: { ...calendar, entries: [...activityFiles].flatMap(([path, entries]) => entries.map((e) => ({ ...e, path }))) },
    /** files that could not be read */
    warnings,
    /** things the counting wants you to know */
    notes: [...counted.warnings, ...calendar.warnings],
  }
}

/** 0 when a list cannot be read: that is said elsewhere, and the home page still opens */
function unnamedOf(root: string, now: Date) {
  try {
    return practiceOf(root, now).platforms.reduce((n, p) => n + Math.max(0, Math.max(p.total, p.lost ?? 0) - p.items.length), 0)
  } catch {
    return 0
  }
}

export function loadDashboard({ root, backupDir, now }: { root: string; backupDir: string; now: Date }) {
  const { all, calendar: _, ...numbers } = statistics(createSafeFs(root), now)
  // a broken list is said on the page, which still opens
  let own: Partial<Own> = {}
  try {
    own = readFile<Partial<Own>>(root, OWN, {})
  } catch (error) {
    numbers.warnings.push((error as Error).message)
  }
  const view = ({ id, title, group, category, draft, edited }: (typeof all)[number]): StudioWriteup => ({
    id, title, category, draft, edited, group: group.name,
  })
  return {
    ...numbers,
    /** archived solves studio counts and the website does not */
    kept: keptSolves({ about: {}, backlog: [], platforms: {}, ...own }),
    /** the days of those, one entry per solve: on your calendar here, never on the website */
    keptDays: keptDays({ about: {}, backlog: [], platforms: {}, ...own }),
    /** solves known only as a platform's total: no names, no dates */
    unnamed: unnamedOf(root, now),
    warnings: [...numbers.warnings, ...[readSettings(root).problem, siteZone(root).problem].flatMap((p) => (p ? [p] : []))],
    drafts: all.filter((w) => w.draft).map(view),
    published: all.filter((w) => !w.draft).map(view),
    backup: backupStatus(root, backupDir),
    /** a restore that was cut off and needs a decision */
    interrupted: pendingRecovery(root) !== null,
    /** the same for a save: which page to finish or undo it on */
    unsaved: interruptedIn(root, "publish"),
  }
}

export type Dashboard = ReturnType<typeof loadDashboard>
