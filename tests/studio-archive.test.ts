/*
  The CTF archive: challenges solved after their event. Made-up events and names
  only, in a project that already has practice and one competition.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createBackup, planRestore, restore } from "../studio/services/backup"
import { calendarOf } from "../studio/services/calendar/read"
import { competitionsOf, planChange, saveChange } from "../studio/services/competitions/service"
import { loadDashboard } from "../studio/services/dashboard"
import { rowOf } from "../studio/services/practice/rows"
import { type AddRow, type Op, planPractice, practiceOf, savePractice } from "../studio/services/practice/service"
import { NO_SOLVE, plan, publish } from "../studio/services/publish"
import { collectStatistics } from "../studio/services/statistics/collect"
import { makeTemp } from "../studio/services/temp"
import { createWriteup, listWriteups, openWriteup, saveWriteup } from "../studio/services/writeups"

const NOW = new Date("2026-11-05T04:00:00Z")
let dir = ""
let root = ""
const backups = () => join(dir, "backups")
const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
}
const has = (path: string) => existsSync(join(root, path))
const text = (path: string) => readFileSync(join(root, path), "utf8")
const tree = (at = "") => {
  const out: Record<string, string> = {}
  for (const item of readdirSync(join(root, at), { withFileTypes: true })) {
    const path = at ? `${at}/${item.name}` : item.name
    if (path === ".studio") continue
    if (item.isDirectory()) Object.assign(out, tree(path))
    else out[path] = text(path)
  }
  return out
}
const publicText = () => Object.entries(tree()).filter(([p]) => (p.startsWith("data/") && !p.includes("/private/")) || p.startsWith("src/")).map(([, t]) => t).join("\n")

const stats = () => loadDashboard({ root, backupDir: backups(), now: NOW })
/** [all, practice, competitions, archived and only in studio] */
const numbers = () => [...Object.values(stats().totals), stats().kept]
const seen = () => practiceOf(root, NOW)
const look = (op: Op) => planPractice(root, op, seen().base, NOW)
function save(op: Op) {
  const { base } = seen()
  const { token, preview } = planPractice(root, op, base, NOW)
  return { preview, ...savePractice({ root, backupDir: backups(), op, base, token, now: NOW }) }
}
const row = (name: string, category = "crypto", day = "", more: Partial<AddRow> = {}): AddRow => ({ row: { ...rowOf({}), name, category, day }, ...more })
const event = { event: "Made Up CTF", year: "2026" }
const EVENT = "archive-made-up-ctf-2026"
const challenges = () => seen().platforms.find((p) => p.id === EVENT)!.items
const draft = (title: string, eventName = "Made Up CTF 2026") => createWriteup(root, { title, category: "crypto", eventName }, "the steps I took")
const archiveOne = (name = "Slow Shift", day = "01/11/2026", more: Partial<Extract<Op, { type: "archive" }>> = {}) =>
  save({ type: "archive", event, rows: [row(name, "crypto", day)], ...more })
const countIt = () => save({ type: "platform-edit", platform: EVENT, fields: { public: true } })

async function ship(id: string, action: "publish" | "unpublish") {
  const ask = { id, action, ...(action === "publish" && { solve: NO_SOLVE }) }
  const { token, review } = plan(root, ask, NOW)
  const done = await publish({ ...ask, root, backupDir: backups(), now: NOW, build: async () => ({ ok: true, log: "" }), token })
  expect(done.ok).toBe(true)
  return review
}
const solvesOn = (day: string) => calendarOf(root, NOW).rows.filter((r) => r.day === day && r.kind === "solve").reduce((n, r) => n + r.count, 0)

beforeEach(() => {
  dir = makeTemp("studio-archive-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/activity/private/portswigger-solved.json", [{ name: "Lab One", category: "SQL injection", difficulty: "Apprentice" }])
  put("data/solved/portswigger.json", { total: 1, categories: [["SQL injection", 1]], difficulty: [["Apprentice", 1]] })
  const solves = ["Paper Boat", "Tin Drum"].map((name, n) => ({ uid: `${"ab"[n]}`.repeat(12), name, category: "crypto", day: "2026-10-25" }))
  put("data/activity/private/ctfd.json", [{ name: "Demo CTF 2026", showNames: false, solves }])
  put("data/competitions.json", [{ name: "Demo CTF 2026", total: 2, categories: [["crypto", 2]], solves: solves.map(({ uid, category, day }) => ({ uid, category, day })) }])
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("an event in the archive", () => {
  test("existing data reads the same, and looking writes nothing", () => {
    const before = tree()
    expect(numbers()).toEqual([3, 1, 2, 0])
    look({ type: "archive", event, rows: [row("Slow Shift")] })
    expect(tree()).toEqual(before)
  })

  test("an archived solve is private: studio counts it, the website hears nothing", () => {
    const before = publicText()
    const { preview } = archiveOne()
    expect(preview.kept).toEqual([0, 1])
    expect(preview.keptDays).toEqual(["2026-11-01"])
    expect(numbers()).toEqual([3, 1, 2, 1])
    expect(publicText()).toBe(before)
    expect(solvesOn("2026-11-01")).toBe(1)
  })

  test("counted on the website: practice and total go up by one, competitions never, and no names", () => {
    archiveOne()
    const { preview } = countIt()
    expect(preview.totals).toEqual({ all: [3, 4], practice: [1, 2], competitions: [2, 2] })
    expect(numbers()).toEqual([4, 2, 2, 0])
    expect(solvesOn("2026-11-01")).toBe(1)
    expect(JSON.parse(text("data/practice.json"))).toEqual([{ name: "ctf archive", icon: "misc", total: 1, categories: [["crypto", 1]] }])
    expect(publicText()).not.toMatch(/Slow Shift|Made Up|made-up/i)
    expect(competitionsOf(root, NOW).events).toHaveLength(1)
    const { data } = collectStatistics(root, NOW)
    expect(data.competitions).toHaveLength(1)
    expect(data.solves.filter((s) => s.platform === EVENT)).toMatchObject([{ group: "practice", name: "Slow Shift", day: "2026-11-01" }])
  })

  test("several challenges, solved on different days, one of them not yet", () => {
    archiveOne("Slow Shift", "01/11/2026", { todo: [{ name: "Heap Two", status: "stuck" }] })
    save({ type: "add", platform: EVENT, rows: [row("Old Mirror", "web", "03/11/2026"), row("No Date", "rev")] })
    expect(numbers()).toEqual([3, 1, 2, 3])
    expect(challenges().map((c) => c.day)).toEqual(["2026-11-01", "2026-11-03", undefined])
    const todo = seen().backlog.find((t) => t.name === "Heap Two")!
    expect(todo).toMatchObject({ platform: EVENT, status: "stuck" })
    save({ type: "todo-solve", uid: todo.uid, category: "pwn", day: "04/11/2026" })
    expect(stats().kept).toBe(4)
    expect(solvesOn("2026-11-04")).toBe(1)
  })

  test("a date you do not know stays unknown", () => {
    archiveOne("Slow Shift", "")
    countIt()
    expect(numbers()).toEqual([4, 2, 2, 0])
    expect(challenges()[0].day).toBeUndefined()
    expect(has("data/activity/practice.json")).toBe(false)
  })

  test("the small extras are kept, and stay private", () => {
    save({ type: "archive", event: { ...event, url: "https://example.org/ctf", repo: "https://example.org/repo", notes: "private thoughts" },
      rows: [row("Slow Shift", "crypto", "", { more: { also: "misc, forensics", points: "450", author: "somebody", repo: "https://example.org/files" } })] })
    expect(challenges()[0]).toMatchObject({ also: ["misc", "forensics"], points: 450, author: "somebody", repo: "https://example.org/files" })
    countIt()
    expect(publicText()).not.toMatch(/example\.org|private thoughts|somebody|450/)
  })

  test("the same challenge twice is skipped, and one recorded elsewhere is asked about", () => {
    archiveOne()
    expect(look({ type: "add", platform: EVENT, rows: [row("slow shift")] }).preview.rows).toMatchObject([{ state: "skip" }])
    const elsewhere: Op = { type: "archive", event: { event: "Demo CTF", year: "2026" }, rows: [row("Paper Boat")] }
    const asked = look(elsewhere).preview
    expect(asked.rows).toMatchObject([{ state: "decide", ask: "elsewhere" }])
    expect(asked.errors).not.toHaveLength(0)
    expect(() => save(elsewhere)).toThrow()
    expect(seen().platforms.filter((p) => p.archive)).toHaveLength(1)
  })

  test("taking part, then solving more afterwards: the competition is not touched", () => {
    const before = text("data/competitions.json")
    save({ type: "archive", event: { event: "Demo CTF", year: "2026" }, rows: [row("Came Later", "web", "02/11/2026")] })
    save({ type: "platform-edit", platform: "archive-demo-ctf-2026", fields: { public: true } })
    expect(numbers()).toEqual([4, 2, 2, 0])
    expect(text("data/competitions.json")).toBe(before)
  })
})

describe("write-ups", () => {
  test("an existing draft and a new archive solve, linked in one save", () => {
    const id = draft("Slow Shift")
    const { undo } = archiveOne("Slow Shift", "01/11/2026", { then: { link: id } })
    const doc = openWriteup(root, id)
    expect(doc.uid).toStartWith("practice:")
    expect(doc.meta.archive).toBe(true)
    expect(doc.status).toBe("draft")
    expect(challenges()[0].writeup).toMatchObject({ id })
    expect(undo).toBeUndefined()
  })

  test("a link that is refused records nothing at all", () => {
    const before = tree()
    expect(() => archiveOne("Slow Shift", "", { then: { link: "made-up-ctf/nothing-here" } })).toThrow("not there")
    expect(tree()).toEqual(before)
  })

  test("publish, unpublish, publish again: one solve, never a competition", async () => {
    const id = draft("Slow Shift")
    saveWriteup(root, id, { hash: openWriteup(root, id).hash, meta: { solved: "2026-11-01" } }, NOW)
    archiveOne("Slow Shift", "01/11/2026", { then: { link: id } })
    countIt()
    for (const action of ["publish", "unpublish", "publish"] as const) {
      const review = await ship(id, action)
      if (action === "publish") expect(review.choices).toEqual([])
      else expect(review.solve).toBeUndefined()
      expect(numbers()).toEqual([4, 2, 2, 0])
      expect(solvesOn("2026-11-01")).toBe(1)
      expect(competitionsOf(root, NOW).events).toHaveLength(1)
    }
    expect(text(`src/content/writeups/${id}/index.md`)).toContain("archive: true")
  })

  test("publishing about one archived solve tells nothing about the private rest", async () => {
    const id = draft("Slow Shift")
    archiveOne("Slow Shift", "01/11/2026", { then: { link: id } })
    save({ type: "add", platform: EVENT, rows: [row("Hidden Gem", "web", "02/11/2026")] })
    await ship(id, "publish")
    expect(publicText()).not.toMatch(/Hidden Gem/)
    expect(has("data/practice.json")).toBe(false)
    expect(solvesOn("2026-11-01")).toBe(1)
    expect(stats().totals.practice).toBe(1)
  })

  test("a published competition-folder article is not quietly relinked as archive", async () => {
    const id = draft("Came Later", "Demo CTF 2026")
    await ship(id, "publish")
    expect(() => save({ type: "archive", event: { event: "Demo CTF" }, rows: [row("Came Later")], then: { link: id } })).toThrow("make it archived practice")
  })

  test("a draft made from an archive solve is marked from the start", () => {
    archiveOne("Slow Shift", "01/11/2026", { then: { draft: true } })
    const made = listWriteups(root).find((w) => w.title === "Slow Shift")!
    expect(made).toMatchObject({ id: "made-up-ctf-2026/slow-shift", status: "draft" })
    expect(openWriteup(root, made.id).meta.archive).toBe(true)
  })
})

describe("changing your mind", () => {
  test("a competition solve moves to the archive and back, counted once all along", () => {
    const uid = "a".repeat(12)
    const { undo } = save({ type: "classify", to: "archive", uid })
    expect(undo).toBeUndefined()
    expect(competitionsOf(root, NOW).events[0].solves.map((s) => s.name)).toEqual(["Tin Drum"])
    expect(numbers()).toEqual([2, 1, 1, 1])
    expect(stats().totals.competitions).toBe(1)
    const [there] = seen().platforms.filter((p) => p.archive)
    expect(there.items.map((i) => i.name)).toEqual(["Paper Boat"])
    save({ type: "classify", to: "competition", platform: there.id, ref: uid })
    expect(numbers()).toEqual([3, 1, 2, 0])
    expect(competitionsOf(root, NOW).events).toHaveLength(1)
  })

  test("its draft follows the solve", () => {
    const uid = "a".repeat(12)
    const id = draft("Paper Boat", "Demo CTF 2026")
    saveWriteup(root, id, { hash: openWriteup(root, id).hash, solve: uid }, NOW)
    save({ type: "classify", to: "archive", uid })
    expect(openWriteup(root, id)).toMatchObject({ uid: `practice:${uid}`, meta: { archive: true } })
  })

  test("removing a solve can be taken back", () => {
    archiveOne()
    const { undo } = save({ type: "remove", platform: EVENT, refs: [challenges()[0].ref] })
    expect(stats().kept).toBe(0)
    save({ type: "restore", files: undo! })
    expect(stats().kept).toBe(1)
  })

  test("a backup brings the archive back as it was", () => {
    archiveOne()
    const made = createBackup({ root, dir: backups(), kind: "manual", now: NOW })
    save({ type: "platform-remove", platform: EVENT })
    expect(stats().kept).toBe(0)
    const later = new Date(NOW.getTime() + 60_000)
    const { token } = planRestore(root, backups(), made.id)
    restore({ root, dir: backups(), id: made.id, token, now: later })
    expect(stats().kept).toBe(1)
  })

  test("the competitions page says when you record an archived one there too", () => {
    save({ type: "archive", event: { event: "Demo CTF" }, rows: [row("Came Later", "web")] })
    const { base, events } = competitionsOf(root, NOW)
    const op = { type: "add" as const, event: events[0].id, rows: [{ row: { ...planRow(), name: "Came Later", category: "web" } }] }
    const { preview, token } = planChange(root, op, base, NOW)
    expect(preview.warnings.join(" ")).toContain("ctf archive")
    saveChange({ root, backupDir: backups(), op, base, token, now: NOW })
    expect(stats().kept).toBe(1)
  })
})

const planRow = () => ({ name: "", category: "", day: "", time: "", points: "", difficulty: "", author: "", tags: "" })
