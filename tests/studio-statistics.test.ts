/* The statistics, on made-up records with answers worked out by hand. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { dayIn } from "../src/lib/activity"
import { createApp } from "../studio/server/app"
import { loadDashboard } from "../studio/services/dashboard"
import { solvesPerDay, activityOf, ceiling, type Contribution, coverageOf, cumulative, currentStreak, type Dataset, longestStreak, periodOf, previousOf, radarOf, report, type Solve } from "../studio/services/statistics/engine"
import { filterFrom, statisticsView } from "../studio/services/statistics/routes"
import { calendarProject, NOW } from "./fixtures/calendar"

const TODAY = "2026-12-22"
const solve = (key: string, more: Partial<Solve> = {}): Solve => ({ key, group: "practice", platform: "p", platformName: "P", name: key, n: 1, rated: false, public: true, to: "#/platform/p", ...more })
const done = (day: string, more: Partial<Contribution> = {}): Contribution => ({ day, count: 1, kind: "solve", group: "practice", platform: "p", public: true, ...more })
const empty: Dataset = { today: TODAY, solves: [], contributions: [], competitions: [], articles: [], platforms: [] }
const data = (more: Partial<Dataset>): Dataset => ({ ...empty, ...more })
const all = { range: "all" as const }

describe("periods", () => {
  test("rolling days end today, and the stretch before is as long", () => {
    const period = periodOf({ range: "7" }, TODAY)!
    expect(period).toEqual({ from: "2026-12-16", to: TODAY })
    expect(previousOf({ range: "7" }, period)).toEqual({ from: "2026-12-09", to: "2026-12-15" })
    expect(periodOf({ range: "30" }, TODAY)!.from).toBe("2026-11-23")
  })

  test("this month and this year are compared with the same stretch before", () => {
    expect(previousOf({ range: "month" }, periodOf({ range: "month" }, TODAY))).toEqual({ from: "2026-11-01", to: "2026-11-22" })
    // march is longer than february
    expect(previousOf({ range: "month" }, periodOf({ range: "month" }, "2028-03-31"))).toEqual({ from: "2028-02-01", to: "2028-02-29" })
    expect(previousOf({ range: "year" }, periodOf({ range: "year" }, TODAY))).toEqual({ from: "2025-01-01", to: "2025-12-22" })
    expect(previousOf({ range: "year" }, periodOf({ range: "year" }, "2028-02-29"))).toEqual({ from: "2027-01-01", to: "2027-02-28" })
  })

  test("a year, a range of your own, and nonsense", () => {
    expect(periodOf({ range: "y", year: "2025" }, TODAY)).toEqual({ from: "2025-01-01", to: "2025-12-31" })
    expect(periodOf({ range: "custom", from: "2026-12-30", to: "2027-01-02" }, TODAY)).toEqual({ from: "2026-12-30", to: "2027-01-02" })
    expect(previousOf({ range: "custom" }, { from: "2027-01-01", to: "2027-01-03" })).toEqual({ from: "2026-12-29", to: "2026-12-31" })
    expect(periodOf({ range: "custom", from: "2026-02-30", to: "2026-03-01" }, TODAY)).toBeUndefined()
    expect(periodOf(all, TODAY)).toBeUndefined()
    expect(filterFrom(new URLSearchParams("range=ever&kind=x&from=nope"))).toMatchObject({ range: "all", kind: undefined, from: undefined })
  })

  test("a day belongs to where you are, not to utc", () => {
    expect(dayIn(new Date("2026-12-31T16:30:00Z"), "Asia/Makassar")).toBe("2027-01-01")
    expect(dayIn(new Date("2026-12-31T16:30:00Z"), "Asia/Jakarta")).toBe("2026-12-31")
  })
})

describe("streaks", () => {
  test("still alive when yesterday was the last day, over when it was before that", () => {
    expect(currentStreak(["2026-12-20", "2026-12-21"], TODAY)).toMatchObject({ length: 2, today: false })
    expect(currentStreak(["2026-12-20", "2026-12-21", TODAY], TODAY)).toMatchObject({ length: 3, today: true })
    expect(currentStreak(["2026-12-20"], TODAY).length).toBe(0)
    expect(currentStreak([], TODAY).length).toBe(0)
  })

  test("over a new year and a leap day, counting a day once", () => {
    expect(longestStreak(["2027-12-31", "2028-01-01", "2028-01-01", "2028-01-02"])).toEqual({ from: "2027-12-31", to: "2028-01-02", length: 3 })
    expect(longestStreak(["2028-02-28", "2028-02-29", "2028-03-01"]).length).toBe(3)
    expect(longestStreak([]).length).toBe(0)
  })

  test("publishing keeps an activity streak going, not a solve streak", () => {
    const view = report(data({ contributions: [done("2026-12-21"), done(TODAY, { kind: "published", group: "writeup", platform: "writeups" })] }), all)
    expect([view.streaks.current.length, view.streaks.currentSolve.length]).toEqual([2, 1])
  })

  test("a day that has not come does not count", () => {
    const view = report(data({ contributions: [done(TODAY), done("2026-12-23")] }), all)
    expect([view.activity.activeDays, view.streaks.current.length]).toEqual([1, 1])
  })
})

describe("counting", () => {
  const mixed = data({
    solves: [
      solve("a", { category: "crypto", day: "2026-12-20" }),
      solve("b", { category: "rev", day: "2026-11-01" }),
      solve("c", { category: "pwn" }),
      solve("d", { category: "forensics", day: TODAY, group: "competition", platform: "ctf", eventId: "e1", event: "One", points: 100 }),
      solve("e", { category: "misc", day: "2025-03-01", group: "competition", platform: "ctf", eventId: "e1", event: "One" }),
      solve("f", { category: "web", day: TODAY }),
      solve("g", { topic: "General Skills" }),
      solve("h", {}),
      solve("rest", { name: undefined, n: 5 }),
    ],
    competitions: [
      { id: "e1", name: "One", start: "2026-12-22", rank: 4, teams: 40, score: 900 },
      { id: "e2", name: "Watched only", start: "2026-10-01" },
      { id: "e3", name: "Not yet", start: "2027-02-01", rank: 1 },
    ],
  })

  test("empty is zero everywhere, without dividing by it", () => {
    const view = report(empty, { range: "30", compare: true })
    expect(view.figures).toEqual({ total: 0, practice: 0, competition: 0, competitions: 0, activeDays: 0, published: 0 })
    expect(view.coverage.percent).toBeUndefined()
    expect(view.activity.perSolveDay).toBeUndefined()
    expect([view.cumulative, view.categories, view.competitions]).toEqual([[], [], []])
    expect(view.radar.axes.every((a) => a.practice + a.competition === 0)).toBe(true)
  })

  test("all time counts undated records and totals, a period does not and says so", () => {
    expect(report(mixed, all).figures).toMatchObject({ total: 13, practice: 11, competition: 2 })
    const month = report(mixed, { range: "30" })
    expect(month.figures).toMatchObject({ total: 3, practice: 2, competition: 1 })
    expect(month.undated).toBe(8)
  })

  test("the previous period is counted the same way", () => {
    const view = report(mixed, { range: "30", compare: true })
    expect(view.before).toEqual({ from: "2026-10-24", to: "2026-11-22" })
    expect(view.previous).toMatchObject({ total: 1, practice: 1 })
    expect(view.radarBefore!.axes.find((a) => a.key === "rev")!.practice).toBe(1)
  })

  test("five axes, and everything else apart: web and unknown are never misc", () => {
    const radar = radarOf(mixed.solves)
    expect(radar.axes.map((a) => [a.key, a.practice, a.competition])).toEqual([["crypto", 1, 0], ["rev", 1, 0], ["pwn", 1, 0], ["forensics", 0, 1], ["misc", 0, 1]])
    expect(radar.outside.map(({ label, n }) => ({ label, n }))).toEqual([{ label: "not listed", n: 5 }, { label: "general skills", n: 1 }, { label: "no category", n: 1 }, { label: "web", n: 1 }])
    expect(radar.axes.reduce((n, a) => n + a.practice + a.competition, 0) + radar.outside.reduce((n, o) => n + o.n, 0)).toBe(13)
    expect([0, 3, 4, 5, 29, 41, 120].map(ceiling)).toEqual([4, 4, 4, 5, 40, 50, 200])
  })

  test("one category only", () => {
    const view = report(data({ solves: [solve("a", { category: "crypto" }), solve("b", { category: "crypto" })] }), all)
    expect(view.categories).toHaveLength(1)
    expect(view.radar.axes[0].practice).toBe(2)
  })

  test("filters narrow together", () => {
    expect(report(mixed, { ...all, kind: "competition" }).figures.total).toBe(2)
    expect(report(mixed, { ...all, category: "reverse" }).figures.total).toBe(1)
    expect(report(mixed, { ...all, platform: "ctf" }).figures.total).toBe(2)
    expect(report(data({ solves: [solve("a"), solve("b", { public: false })] }), { ...all, visibility: "private" }).figures.total).toBe(1)
  })

  test("being in a competition: your solves, or a place or a score. never only a record", () => {
    const view = report(mixed, all)
    expect(view.figures.competitions).toBe(1)
    expect(view.competitions[0]).toMatchObject({ name: "One", solves: 2, points: { sum: 100, of: 1 }, score: 900, rank: 4 })
    const ranked = report(data({ competitions: [{ id: "x", name: "No solve of mine", start: "2026-01-01", rank: 9 }] }), all)
    expect(ranked.competitions.map((c) => [c.name, c.solves])).toEqual([["No solve of mine", 0]])
  })

  test("coverage leaves out what cannot have a write-up, and says how much", () => {
    const list = [
      solve("a", { writeup: { id: "w1", title: "W", status: "published" } }),
      solve("b", { writeup: { id: "w2", title: "D", status: "draft" } }),
      solve("c"),
      solve("d", { restricted: "no" }),
      solve("rest", { name: undefined, n: 7 }),
    ]
    expect(coverageOf(list)).toEqual({ published: 1, draft: 1, none: 1, of: 3, unnamed: 7, restricted: 1, percent: expect.closeTo(33.33, 1) })
  })

  test("how long writing took, only when both days are known and in order", () => {
    const view = report(data({
      solves: ["2026-12-01", "2026-12-10", "2026-12-20", undefined].map((day, i) => solve(`s${i}`, { day, writeup: { id: `w${i}`, title: "t", status: "published" } })),
      articles: ["2026-12-03", "2026-12-20", "2026-12-19", "2026-12-21"].map((published, i) => ({ id: `w${i}`, title: "t", status: "published" as const, category: "misc", published, notes: false, linked: true })),
    }), all)
    expect(view.writeups).toMatchObject({ published: 4, drafts: 0, wait: { of: 2, average: 6, median: 6 }, waitUnknown: 1, waitBefore: 1 })
  })

  test("the line of solves ends at what is dated", () => {
    expect(cumulative(mixed.solves, undefined, TODAY).at(-1)).toMatchObject({ key: "2026-12", total: 5 })
  })

  test("a short stretch is drawn day by day", () => {
    const line = cumulative(mixed.solves, periodOf({ range: "7" }, TODAY), TODAY, true)
    expect(line.map((p) => p.key)).toHaveLength(7)
    expect(line.at(-1)).toEqual({ key: TODAY, added: 2, total: 3 })
  })

  test("solves per solve day is made of dated solve records, top and bottom", () => {
    const one = mixed.solves.find((s) => s.day)!
    const solves = [
      { ...one, key: "a", day: "2026-12-01", n: 1 },
      { ...one, key: "b", day: "2026-12-01", n: 1 },
      { ...one, key: "c", day: "2026-12-02", n: 1 },
      { ...one, key: "undated", day: undefined, n: 4 },
    ]
    // a platform's total for a day and a hand-logged entry are on the calendar only
    const day = (d: string, more: object) => ({ day: d, count: 5, kind: "solve" as const, group: "practice" as const, platform: "picoctf", public: true, ...more })
    const made = report({ ...mixed, solves, contributions: [day("2026-12-01", { aggregate: true }), day("2026-12-09", { hand: true })] }, { range: "all" })
    expect(made.activity).toMatchObject({ datedSolves: 3, datedDays: 2, perSolveDay: 1.5, solveDays: 2 })
    expect(solvesPerDay([], TODAY).perSolveDay).toBeUndefined()
  })

  test("a topic sits under web only where that is written down, and is counted once", () => {
    const one = mixed.solves[0]
    const lab = (key: string, platform: string, topic: string) => ({ ...one, key, platform, group: "practice" as const, name: key, n: 1, category: undefined, topic })
    const solves = [
      lab("a", "portswigger", "SQL injection"),
      lab("b", "portswigger", "Path traversal"),
      lab("c", "portswigger", "Essential skills"),
      lab("d", "pwncollege", "sql injection"),
      { ...lab("e", "ctf", "web"), category: "web" as const },
    ]
    const made = report({ ...mixed, solves, contributions: [] }, { range: "all" })
    expect(made.categories.map((c) => [c.label, c.n])).toEqual([["web", 3], ["essential skills", 1], ["sql injection", 1]])
    expect(made.categories[0].children).toEqual([{ label: "path traversal", n: 1 }, { label: "sql injection", n: 1 }, { label: "web, no topic", n: 1 }])
    expect(made.categories.reduce((n, c) => n + c.n, 0)).toBe(5)
    expect(made.radar.outside[0]).toMatchObject({ label: "web", n: 3 })
    // the source words stay on the record, and both filters find it
    expect(made.solves[0]).toMatchObject({ topic: "SQL injection", category: undefined })
    expect(report({ ...mixed, solves, contributions: [] }, { range: "all", category: "web" }).figures.total).toBe(3)
    expect(report({ ...mixed, solves, contributions: [] }, { range: "all", category: "sql injection" }).figures.total).toBe(2)
  })

  test("weeks start where you say, months and years add up", () => {
    const list = [done("2026-12-20", { count: 2 }), done("2026-12-21", { group: "competition" }), done("2026-01-05", { aggregate: true, hand: true })]
    expect(activityOf(list, undefined, TODAY, 1).activeWeeks).toBe(3)
    expect(activityOf(list, undefined, TODAY, 0).activeWeeks).toBe(2)
    const seen = activityOf(list, undefined, TODAY, 1)
    expect(seen).toMatchObject({ activeDays: 3, contributions: 4, bestDay: { day: "2026-12-20", count: 2 }, bestMonth: { month: "2026-12", count: 3 }, aggregate: 1, byHand: 1 })
    // the average is not made here: these are calendar counts, not solve records
    expect(seen).not.toHaveProperty("perSolveDay")
    expect(seen.monthly.at(-1)).toMatchObject({ key: "2026-12", practice: 2, competition: 1, total: 3 })
    expect(seen.yearly).toHaveLength(1)
  })
})

describe("on a made-up project", () => {
  let dir = ""
  let root = ""
  const put = (path: string, content: unknown) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
  }
  const tree = (at = ""): Record<string, string> => Object.assign({}, ...readdirSync(join(root, at), { withFileTypes: true }).filter((i) => i.name !== ".studio").map((i) => {
    const path = at ? `${at}/${i.name}` : i.name
    return i.isDirectory() ? tree(path) : { [path]: readFileSync(join(root, path), "utf8") }
  }))
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "studio-statistics-"))
    root = join(dir, "project")
    calendarProject(put)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

  test("the totals agree with the dashboard, private things apart, and looking writes nothing", () => {
    const before = tree()
    const view = statisticsView(root, NOW, new URLSearchParams())
    const dashboard = loadDashboard({ root, backupDir: join(dir, "backups"), now: NOW })
    expect(view.quality.site.practice).toBe(dashboard.totals.practice)
    expect(view.quality.site.competitions).toBe(dashboard.totals.competitions)
    expect(view.quality.site.here.practice).toBe(dashboard.totals.practice)
    expect(view.quality.site.here.competitions).toBe(dashboard.totals.competitions)
    expect(view.figures.total).toBe(dashboard.totals.all + view.quality.site.here.private)
    // no solve twice
    expect(new Set(view.solves.map((s) => s.key)).size).toBe(view.solves.length)
    expect(tree()).toEqual(before)
  })

  test("the page has to be signed in, and there is nothing to post to", async () => {
    const app = createApp({ root, backupDir: join(dir, "backups"), port: 4000, now: () => NOW })
    const at = "http://127.0.0.1:4000"
    const call = (path: string, init: RequestInit = {}) => app.fetch(new Request(`${at}${path}`, { ...init, headers: { host: "127.0.0.1:4000", ...init.headers } }))
    expect((await call("/api/statistics")).status).toBe(401)
    const signed = await (await call("/api/session", { method: "POST", headers: { "content-type": "application/json", origin: at }, body: JSON.stringify({ code: app.newCode() }) })).json() as { token: string; csrf: string }
    const auth = { authorization: `Bearer ${signed.token}` }
    const reply = await call("/api/statistics?range=30&compare=1", { headers: auth })
    expect(reply.status).toBe(200)
    expect(((await reply.json()) as { before: unknown }).before).toBeDefined()
    expect((await call("/api/statistics", { method: "POST", headers: { ...auth, "x-studio-csrf": signed.csrf, origin: at }, body: "{}" })).status).toBeGreaterThanOrEqual(400)
  })
})
