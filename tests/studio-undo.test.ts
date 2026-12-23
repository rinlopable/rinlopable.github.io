/*
  Saves that touch drafts, or move a solve, and the way back. Made-up events and
  names only.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { competitionsOf, planChange, saveChange } from "../studio/services/competitions/service"
import { loadDashboard } from "../studio/services/dashboard"
import { createDrafts, review } from "../studio/services/import/drafts"
import { begin, type Document, type Section, type Work } from "../studio/services/import/sections"
import { checkWork } from "../studio/services/import/sessions"
import { rowOf } from "../studio/services/practice/rows"
import { type AddRow, type Op, planPractice, practiceOf, savePractice } from "../studio/services/practice/service"
import { NO_SOLVE, plan, publish } from "../studio/services/publish"
import { planUndo, recentUndo, saveUndo } from "../studio/services/undo"
import { createWriteup, listWriteups, openWriteup, saveWriteup } from "../studio/services/writeups"
import { demo } from "./fixtures/fake-converter"
import { makeTemp } from "../studio/services/temp"

const NOW = new Date("2026-11-05T04:00:00Z")
const ID = "0123456789abcdef"
let dir = ""
let root = ""
const backupDir = () => join(dir, "backups")
const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
/** every file of the project, studio's own folder aside */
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
const stats = () => loadDashboard({ root, backupDir: backupDir(), now: NOW })
/** [all, practice, competitions, archived and only in studio] */
const numbers = () => [...Object.values(stats().totals), stats().kept]

const seen = () => practiceOf(root, NOW)
function save(op: Op) {
  const { base } = seen()
  const { token, preview } = planPractice(root, op, base, NOW)
  return { preview, ...savePractice({ root, backupDir: backupDir(), op, base, token, now: NOW }) }
}
function compete(op: Parameters<typeof planChange>[1]) {
  const { base } = competitionsOf(root, NOW)
  return saveChange({ root, backupDir: backupDir(), op, base, token: planChange(root, op, base, NOW).token, now: NOW })
}
const back = (id: string) => saveUndo(root, id, planUndo(root, id, NOW).token, NOW)
const row = (name: string, category = "crypto", day = "", more: Partial<AddRow> = {}): AddRow => ({ row: { ...rowOf({}), name, category, day }, ...more })
const event = { event: "Made Up CTF", year: "2026" }
const EVENT = "archive-made-up-ctf-2026"
const draft = (title: string, eventName = "Made Up CTF 2026") => createWriteup(root, { title, category: "crypto", eventName }, "the steps I took")
const solveOf = (name: string) => competitionsOf(root, NOW).events.flatMap((e) => e.solves).find((s) => s.name === name)!

async function ship(id: string, action: "publish" | "unpublish" = "publish") {
  const request = { id, action, ...(!openWriteup(root, id).uid && !openWriteup(root, id).recordedSolve && { solve: NO_SOLVE }) }
  const review_ = plan(root, request, NOW)
  await publish({ ...request, root, backupDir: backupDir(), token: review_.token, now: NOW, build: async () => ({ ok: true, log: "" }) })
}

function start(change: (work: Work) => void, defaults: Work["defaults"] = { eventName: "Made Up CTF 2026", solved: "2026-11-01" }) {
  const doc = demo("pdf") as unknown as Document
  const work = begin(doc)
  Object.assign(work, { defaults, setup: true })
  change(work)
  const at = `.studio/import/${ID}`
  put(`${at}/session.json`, { id: ID, name: "old.pdf", kind: "pdf", size: 1, created: NOW, touched: NOW, phase: "ready", rev: 0, pages: 3 })
  put(`${at}/document.json`, doc)
  put(`${at}/work.json`, checkWork(work))
  for (const p of doc.pictures) put(`${at}/pictures/${p.name}`, p.name)
}
const pick = (work: Work, at: number, more: Partial<Section> = {}) => Object.assign(work.sections[at], { chosen: true, ...more, meta: { category: "crypto", ...more.meta } })
const look = () => review(root, ID, NOW)
const make = () => createDrafts(root, ID, { token: look().token, now: NOW, backupDir: backupDir() })

beforeEach(() => {
  dir = makeTemp("studio-undo-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/solved/tryhackme.json", { total: 3, categories: [["rooms", 3]], difficulty: [] })
  put("data/activity/private/ctfd.json", [{ name: "Demo CTF 2026", showNames: false, solves: [{ uid: "aaaaaaaaaaaa", name: "Paper Boat", category: "crypto", day: "2026-10-25" }] }])
  put("drafts/demo-ctf-2026/event.yaml", "name: Demo CTF 2026\nkind: competition\n")
  compete({ type: "details", event: "demo-ctf-2026", fields: { start: "2026-10-25", end: "2026-10-26" } })
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("an import that records archive and practice solves", () => {
  const two = () => start((w) => {
    pick(w, 0, { record: "archive" })
    pick(w, 1, { record: "archive" })
  })

  test("two files of one event: one archived event, saved with their drafts, counted as practice only", () => {
    two()
    const { review: found } = look()
    expect(found.ready).toBe(true)
    expect(found.solves.added.filter((a) => a.includes("archived event"))).toHaveLength(1)
    const before = numbers()
    const done = make()
    expect(done).toMatchObject({ solves: 2, change: expect.any(String) })
    expect(numbers()).toEqual([before[0], before[1], before[2], 2])
    const made = listWriteups(root).filter((w) => w.status === "draft")
    expect(made).toHaveLength(2)
    for (const w of made) {
      expect(w.uid).toStartWith("practice:")
      expect(w.archive).toBe(true)
    }
    expect(seen().platforms.find((p) => p.id === EVENT)!.items.map((i) => i.writeup?.status)).toEqual(["draft", "draft"])
    // nothing of it is public
    expect(publicText()).not.toMatch(/Made Up/)
  })

  test("all of it can be taken back in one step", () => {
    two()
    const before = tree()
    const done = make()
    expect(recentUndo(root)[0]).toMatchObject({ what: "import", state: "ready" })
    back(done.change!)
    expect(tree()).toEqual(before)
    expect(recentUndo(root)[0].state).toBe("undone")
    expect(() => back(done.change!)).toThrow("undone already")
  })

  test("a draft edited afterwards is never written over", () => {
    two()
    const done = make()
    const [first] = listWriteups(root).filter((w) => w.status === "draft")
    saveWriteup(root, first.id, { hash: openWriteup(root, first.id).hash, body: "my own words since then\n" }, NOW)
    const before = tree()
    expect(planUndo(root, done.change!, NOW).preview.errors[0]).toContain(`drafts/${first.id}/index.md`)
    expect(() => back(done.change!)).toThrow("cannot be undone as one step")
    expect(tree()).toEqual(before)
    expect(recentUndo(root)[0]).toMatchObject({ state: "blocked", why: expect.stringContaining(".studio/undo/") })
  })

  test("the same challenge is not recorded twice", () => {
    save({ type: "archive", event, rows: [row(demoTitle(), "crypto", "2026-11-01")] })
    two()
    const { review: found } = look()
    expect(found.ready).toBe(false)
    expect(found.drafts[0].record?.problem).toContain("you have this one already")
    expect(() => make()).toThrow("still need something")
  })

  test("a solve you have is linked, and nothing is counted again", () => {
    save({ type: "archive", event, rows: [row("Recorded Earlier", "crypto", "2026-11-01")] })
    const ref = seen().platforms.find((p) => p.id === EVENT)!.items[0].ref
    start((w) => void pick(w, 0, { record: "link", to: `${EVENT}/${ref}` }))
    const before = numbers()
    make()
    expect(numbers()).toEqual(before)
    const made = listWriteups(root).find((w) => w.status === "draft")!
    expect(made.uid).toBe(`practice:${ref}`)
    expect(made.archive).toBe(true)
  })

  test("a practice platform counts it once, and its article never counts as a competition", async () => {
    start((w) => void pick(w, 0, { record: "practice", to: "portswigger" }), { eventName: "Lab Notes", solved: "2026-11-02" })
    const before = numbers()
    make()
    expect(numbers()).toEqual([before[0] + 1, before[1] + 1, before[2], 0])
    const made = listWriteups(root).find((w) => w.status === "draft")!
    await ship(made.id)
    expect(numbers()).toEqual([before[0] + 1, before[1] + 1, before[2], 0])
  })
})

/** what the first section of the made-up document is called */
function demoTitle() {
  return begin(demo("pdf") as unknown as Document).sections[0].title
}

describe("moving a solve, both ways", () => {
  test("competition to archive, with its draft, and back again", () => {
    const id = draft("Paper Boat", "Demo CTF 2026")
    compete({ type: "link", uid: "aaaaaaaaaaaa", writeup: id })
    const before = tree()
    const moved = save({ type: "classify", to: "archive", uid: "aaaaaaaaaaaa" })
    expect(numbers()).toEqual([3, 3, 0, 1])
    back(moved.change!)
    expect(tree()).toEqual(before)
    expect(solveOf("Paper Boat").writeup?.id).toBe(id)
  })

  test("archive to competition can be taken back, unless something changed since", () => {
    save({ type: "archive", event, rows: [row("Slow Shift", "crypto", "2026-11-01")] })
    const ref = seen().platforms.find((p) => p.id === EVENT)!.items[0].ref
    const before = tree()
    const moved = save({ type: "classify", to: "competition", platform: EVENT, ref })
    back(moved.change!)
    expect(tree()).toEqual(before)
    const again = save({ type: "classify", to: "competition", platform: EVENT, ref })
    compete({ type: "add", event: "demo-ctf-2026", rows: [{ row: { name: "Later One", category: "web", day: "", time: "", difficulty: "", points: "", author: "", tags: "" } }] })
    expect(() => back(again.change!)).toThrow("cannot be undone as one step")
    expect(solveOf("Later One")).toBeDefined()
  })

  test("linking a draft from the competitions page can be taken back", () => {
    const id = draft("Paper Boat", "Demo CTF 2026")
    const before = tree()
    const linked = compete({ type: "link", uid: "aaaaaaaaaaaa", writeup: id })
    back(linked.change!)
    expect(tree()).toEqual(before)
  })
})

describe("an article that is published already", () => {
  const article = (id: string) => text(`src/content/writeups/${id}/index.md`)

  test("one linked to a competition solve becomes archived practice, at the same address", async () => {
    const id = draft("Paper Boat", "Demo CTF 2026")
    compete({ type: "link", uid: "aaaaaaaaaaaa", writeup: id })
    await ship(id)
    const before = tree()
    const body = article(id).split("---").slice(2).join("---")
    const moved = save({ type: "reclassify", writeup: id, show: true })
    expect(article(id)).toContain("archive: true")
    expect(article(id)).toContain("uid: practice:aaaaaaaaaaaa")
    expect(article(id).split("---").slice(2).join("---")).toBe(body)
    expect(numbers()).toEqual([4, 4, 0, 0])
    expect(moved.preview.files.map((f) => f.path)).toContain(`src/content/writeups/${id}/index.md`)
    expect(moved.preview.infos.join(" ")).toContain(`/writeups/${id}`)
    back(moved.change!)
    expect(tree()).toEqual(before)
  })

  test("one counted from the article alone gets its solve record", async () => {
    const id = draft("Came Later", "Other CTF 2026")
    await ship(id)
    const before = numbers()
    const moved = save({ type: "reclassify", writeup: id })
    expect(numbers()).toEqual([before[0] - 1, before[1], before[2] - 1, 1])
    expect(moved.preview.warnings.join(" ")).toContain("private")
    expect(article(id)).toContain("archive: true")
    expect(() => save({ type: "reclassify", writeup: id })).toThrow("linked to a practice solve already")
  })

  test("not while it has unpublished changes", async () => {
    const id = draft("Came Later", "Other CTF 2026")
    await ship(id)
    saveWriteup(root, id, { hash: openWriteup(root, id).hash, body: "a new line\n" }, NOW)
    expect(existsSync(join(root, `drafts/_working/${id}/index.md`))).toBe(true)
    expect(() => save({ type: "reclassify", writeup: id })).toThrow("changes you have not published")
  })
})
