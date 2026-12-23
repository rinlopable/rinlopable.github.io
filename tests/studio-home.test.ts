/* What Home is told, on made-up projects: empty, full, and in trouble. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { loadHome } from "../studio/services/home"
import { createImports } from "../studio/services/import/sessions"
import { collectStatistics } from "../studio/services/statistics/collect"
import { amount, report } from "../studio/services/statistics/engine"
import { makeTemp } from "../studio/services/temp"
import { emptyHome, HOME_NOW, homeProject } from "./fixtures/home"

let base = ""
let root = ""
const backups = () => join(base, "backups")
const home = () => loadHome({ root, backupDir: backups(), now: HOME_NOW, imports: () => createImports(root, () => HOME_NOW).list() })

beforeEach(() => {
  base = makeTemp("studio-home-")
  root = join(base, "project")
  mkdirSync(root, { recursive: true })
})
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("home", () => {
  test("a backup folder that cannot be used is a warning, never a page that does not open", () => {
    homeProject(root, backups())
    writeFileSync(join(base, "in-the-way"), "a file")
    const shown = loadHome({ root, backupDir: join(base, "in-the-way"), now: HOME_NOW, imports: () => [] })
    expect(shown.attention.map((a) => a.title)).toContain("nothing is backed up yet")
  })

  test("an empty workspace has nothing to nag about", () => {
    emptyHome(root)
    const data = home()
    expect(data.numbers).toMatchObject({ total: 0, practice: 0, archive: 0, competition: 0, played: 0 })
    expect(data.writing).toEqual([])
    expect(data.recent).toEqual([])
    expect(data.days).toEqual({})
    expect(data.attention).toEqual([])
  })

  test("the numbers and the active days are the statistics page's own", () => {
    homeProject(root, backups())
    const data = home()
    const { data: set } = collectStatistics(root, HOME_NOW)
    expect(data.numbers!.total).toBe(amount(set.solves))
    expect(data.numbers!.total).toBeGreaterThanOrEqual(128)
    expect(data.numbers!.total).toBe(data.numbers!.practice + data.numbers!.competition)
    // archived solves are inside practice, seven of them here
    expect(data.numbers!.archive).toBe(7)
    expect(data.numbers!.archive).toBeLessThan(data.numbers!.practice)
    expect(Object.values(data.days).filter((d) => d.n > 0).length).toBeGreaterThan(0)
    expect(Object.keys(data.days).filter((d) => d.startsWith("2026")).length).toBe(report(set, { range: "year", year: "2026" }).activity.activeDays)
    // three are private, so the website has three fewer
    expect(data.numbers!.total - data.numbers!.website).toBe(3)
  })

  test("recent activity has dates from the records, and marks what only you see", () => {
    homeProject(root, backups())
    const { recent } = home()
    expect(recent.length).toBe(8)
    expect(recent.map((r) => r.day)).toEqual([...recent.map((r) => r.day)].sort().reverse())
    expect(recent.every((r) => r.day <= "2026-12-23")).toBe(true)
    expect(recent.find((r) => r.text === "solved Long String")).toMatchObject({ day: "2026-12-22", here: false })
    expect(recent.find((r) => r.text === "solved Low Water")?.here ?? true).toBe(true)
    // nothing without a date is given one
    expect(recent.some((r) => r.text.includes("Spring Tide"))).toBe(false)
  })

  test("a write-up you published is recent activity too, on the day it says", () => {
    homeProject(root, backups())
    const at = join(root, "src/content/writeups/demo-ctf-2026/paper-boat/index.md")
    writeFileSync(at, readFileSync(at, "utf8").replace("date: 2026-05-09", "date: 2026-12-23"))
    expect(home().recent).toContainEqual(expect.objectContaining({ day: "2026-12-23", text: "published “Paper Boat”", to: "#/edit/demo-ctf-2026/paper-boat" }))
  })

  test("only unfinished things need attention, each with a way there", () => {
    homeProject(root, backups())
    const { attention, writing } = home()
    expect(attention.map((a) => a.title)).toEqual(expect.arrayContaining(["“kettle-notes.md” is not a draft yet", "“Soot and Ash” is missing a picture"]))
    expect(attention.every((a) => a.to.startsWith("#/") && a.why && a.action)).toBe(true)
    // a draft without a solve, or a solve without a date, is not a problem
    expect(attention.some((a) => /date|link/i.test(a.title))).toBe(false)
    expect(writing.filter((w) => w.draft)).toHaveLength(8)
    expect(writing[0]).toMatchObject({ title: "Moth Light", event: "Lantern CTF 2026" })
  })

  test("a broken file and an old backup are said, and the page still comes", () => {
    homeProject(root, backups())
    writeFileSync(join(root, "data/activity/private/practice.json"), "{ not json")
    const { attention, writing } = home()
    expect(attention.length).toBeGreaterThan(0)
    expect(attention[0].title).toEndWith("could not be read")
    expect(new Set(attention.map((a) => a.why)).size).toBe(attention.length)
    // no numbers is said as no numbers, never as zero
    expect(home().numbers).toBeNull()
    expect(writing.length).toBeGreaterThan(0)
  })

  test("an old backup, or none, is said only when something has no copy", () => {
    homeProject(root, backups())
    const at = (days: number, dir = backups()) => loadHome({ root, backupDir: dir, now: new Date(HOME_NOW.getTime() + days * 86_400_000), imports: () => [] }).attention.map((a) => a.title)
    expect(at(0).some((t) => t.includes("back"))).toBe(false)
    expect(at(10)).toContain("the last backup is 10 days old")
    expect(at(0, join(base, "nowhere"))).toContain("nothing is backed up yet")
  })

  test("reading home writes nothing", () => {
    homeProject(root, backups())
    const before = readFileSync(join(root, "data/activity/private/practice.json"), "utf8")
    home()
    expect(readFileSync(join(root, "data/activity/private/practice.json"), "utf8")).toBe(before)
  })
})
