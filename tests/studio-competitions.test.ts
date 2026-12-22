/*
  The competition manager with a made-up project: 124 practice solves and one
  competition with four. Every number is checked with the site's own counting.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { listBackups } from "../studio/services/backup"
import { matchOf, parsePaste, readRow, rowOf } from "../studio/services/competitions/rows"
import { type AddRow, competitionsOf, draftFromSolve, type Op, pendingSave, planChange, recoverSave, saveChange } from "../studio/services/competitions/service"
import { loadDashboard } from "../studio/services/dashboard"
import { plan, publish } from "../studio/services/publish"
import { moveWriteup, openWriteup, saveWriteup } from "../studio/services/writeups"

const NOW = new Date("2026-11-05T04:00:00Z")
const TODAY = "2026-11-05"
const LIST = "data/activity/private/ctfd.json"
let dir = ""
let root = ""
const backups = () => join(dir, "backups")

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const data = (path: string) => JSON.parse(text(path))
const now = () => loadDashboard({ root, backupDir: backups(), now: NOW })
const totals = () => Object.values(now().totals)
const seen = () => competitionsOf(root, NOW)
const all = () => ["data/competitions.json", "data/activity/ctf-solved.json", LIST].map((p) => (existsSync(join(root, p)) ? text(p) : null))
/** what a browser would do: look, then save exactly that */
function save(op: Op, more = {}) {
  const { base } = seen()
  const { token, preview } = planChange(root, op, base, NOW)
  return { preview, ...saveChange({ root, backupDir: backups(), op, base, token, now: NOW, ...more }) }
}
const look = (op: Op) => planChange(root, op, seen().base, NOW).preview
const row = (name: string, category = "crypto", day = "25/10/2026", more = {}): AddRow => ({ row: { ...rowOf({}), name, category, day }, ...more })
const uidOf = (name: string) => seen().events.flatMap((e) => e.solves).find((s) => s.name === name)!.uid!
const DEMO = "demo-ctf-2026"

const draft = (id: string, title: string, head = "") => put(`drafts/${id}/index.md`, `---\ntitle: ${title}\ncategory: crypto\nsolved: 2026-10-25\n${head}draft: true\n---\n\nabout ${title}\n`)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "studio-competitions-"))
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/solved/tryhackme.json", JSON.stringify({ total: 124, categories: [["rooms", 124]], difficulty: [] }))
  const solves = [["aaaaaaaaaaaa", "Paper Boat", "crypto"], ["bbbbbbbbbbbb", "Clear Glass", "crypto"], ["cccccccccccc", "Tin Drum", "crypto"], ["dddddddddddd", "Cage", "misc"]]
  put(LIST, JSON.stringify([{ name: "Demo CTF 2026", showNames: false, solves: solves.map(([uid, name, category]) => ({ uid, name, category, day: "2026-10-25" })) }]))
  put(`drafts/${DEMO}/event.yaml`, "name: Demo CTF 2026\nkind: competition\n")
  draft(`${DEMO}/paper-boat`, "Paper Boat", "uid: solve:aaaaaaaaaaaa\n")
  draft(`${DEMO}/clear-glass`, "Clear Glass")
  // the public files the way the command makes them
  save({ type: "details", event: DEMO, fields: { stage: "final" } })
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("looking", () => {
  test("the starting point: 128 solves, 124 of them practice, and opening the page writes nothing", () => {
    const before = all()
    expect(totals()).toEqual([128, 124, 4])
    const [event] = seen().events
    expect(event).toMatchObject({ id: DEMO, folder: DEMO, name: "Demo CTF 2026", stage: "final", year: "2026" })
    expect(event.solves.map((s) => [s.name, s.writeup?.status, s.suggestion?.title])).toEqual([["Paper Boat", "draft", undefined], ["Clear Glass", undefined, "Clear Glass"], ["Tin Drum", undefined, undefined], ["Cage", undefined, undefined]])
    look({ type: "add", event: DEMO, rows: [row("New One")] })
    expect(all()).toEqual(before)
  })

  test("a preview says what would happen to every number and every file", () => {
    const p = look({ type: "add", event: DEMO, rows: [row("Glass Key", "misc"), row("Tiny Loop", "reverse", "26/10/2026"), row("No Day", "web", "")] })
    expect(p.totals).toEqual({ all: [128, 131], practice: [124, 124], competitions: [4, 7] })
    expect(p.days).toEqual([{ day: "2026-10-25", before: 4, after: 5 }, { day: "2026-10-26", before: 0, after: 1 }])
    expect(p.newDays).toBe(1)
    expect(p.added).toEqual(["Glass Key · misc · 2026-10-25", "Tiny Loop · rev · 2026-10-26", "No Day · web · no date"])
    expect(p.files.map((f) => [f.path, f.public])).toEqual([[LIST, false], ["data/competitions.json", true], ["data/activity/ctf-solved.json", true]])
    expect(p.visible).toBe(true)
  })
})

describe("competitions", () => {
  test("a new one is private and off the site until it has a solve", () => {
    const before = all()
    const { preview, opened } = save({ type: "create", fields: { name: "Fox Cup 2027", start: "2027-01-10", team: "Secret Team", rank: 3, teams: 40, notes: "private words", url: "https://example.com" } })
    expect(opened).toBe("fox-cup-2027")
    expect(preview.visible).toBe(false)
    expect(all().slice(0, 2)).toEqual(before.slice(0, 2))
    expect(totals()).toEqual([128, 124, 4])
    save({ type: "add", event: opened, rows: [row("First")] })
    expect(totals()).toEqual([129, 124, 5])
    const open = text("data/competitions.json") + text("data/activity/ctf-solved.json")
    for (const secret of ["Secret Team", "private words", "example.com", "First", "Paper Boat", '"rank"', "2027-01-10", "stage", "final"]) expect(open).not.toContain(secret)
  })

  test("details are checked, and nothing is made up", () => {
    const bad: [object, string][] = [[{ name: "" }, "name"], [{ name: "Demo CTF 2026" }, "already have"], [{ name: "ctf{flag}" }, "name"], [{ name: "A", start: "2026-02-30" }, "real date"], [{ name: "A", start: "2026-10-02", end: "2026-10-01" }, "end before"], [{ name: "A", rank: 9, teams: 3 }, "rank"], [{ name: "A", url: "javascript:alert(1)" }, "https"], [{ name: "A", showNames: true }, "does not set"], [{ name: "A", folder: DEMO }, "folder"]]
    for (const [fields, why] of bad) expect(() => look({ type: "create", fields })).toThrow(why)
    save({ type: "create", fields: { name: "Only A Name" } })
    expect(seen().events[1]).toMatchObject({ name: "Only A Name", solves: [] })
    expect(seen().events[1].start ?? seen().events[1].year ?? seen().events[1].status).toBeUndefined()
  })

  test("renaming keeps its address, its solves, its write-ups and the numbers", () => {
    const links = () => seen().events[0].solves.map((s) => s.writeup?.id)
    const before = links()
    const { preview } = save({ type: "details", event: DEMO, fields: { name: "Demo CTF 2026 — Grand Final" } })
    expect(preview.totals.competitions).toEqual([4, 4])
    expect(seen().events[0]).toMatchObject({ id: DEMO, folder: DEMO, name: "Demo CTF 2026 — Grand Final" })
    expect(links()).toEqual(before)
    expect(totals()).toEqual([128, 124, 4])
    // the old name is free again, but not the old address
    const { opened } = save({ type: "create", fields: { name: "Demo CTF 2026" }, rows: [row("Paper Boat", "crypto")] })
    expect(opened).toBe("demo-ctf-2026-2")
    expect(seen().events.map((e) => e.folder)).toEqual([DEMO, "demo-ctf-2026-2"])
    expect(links()).toEqual(before)
  })

  test("removing one leaves its drafts, and can be undone", () => {
    const { undo, preview } = save({ type: "delete", event: DEMO })
    expect(preview.totals).toMatchObject({ all: [128, 124], competitions: [4, 0] })
    expect(existsSync(join(root, "data/competitions.json"))).toBe(false)
    expect(text(`drafts/${DEMO}/paper-boat/index.md`)).toContain("about Paper Boat")
    save({ type: "restore", version: undo! })
    expect(totals()).toEqual([128, 124, 4])
    expect(seen().events[0].solves[0].writeup?.id).toBe(`${DEMO}/paper-boat`)
  })
})

describe("solves", () => {
  test("one, with everything there is to say about it", () => {
    save({ type: "add", event: DEMO, rows: [{ row: { name: "Glass Key", category: "Reverse Engineering", day: "26/10/2026", time: "1.05", points: "200", difficulty: "hard", author: "someone", tags: "Z3, elf" }, notes: "took all night" }] })
    const made = data(LIST)[0].solves.at(-1)
    expect(made).toEqual({ uid: expect.stringMatching(/^[a-z]{12}$/), name: "Glass Key", category: "rev", day: "2026-10-26", time: "01:05", points: 200, difficulty: "hard", author: "someone", tags: ["z3", "elf"], notes: "took all night", from: "hand" })
    expect(data("data/activity/ctf-solved.json").filter((e: any) => e.day === "2026-10-26")).toHaveLength(1)
    expect(text("data/competitions.json") + text("data/activity/ctf-solved.json")).not.toMatch(/Glass Key|someone|01:05|all night|z3|hard|200/)
  })

  test("many at once, and the same paste a second time adds nothing", () => {
    const paste = "Paper Boat    crypto    25/10/2026    100\nGlass Key     misc      25/10/2026    200\nTiny Loop     reverse   25/10/2026    150"
    const rows = () => parsePaste(paste).rows.map((r) => ({ row: r }))
    const first = save({ type: "add", event: DEMO, rows: rows(), from: "table" })
    // paper boat is there already: same name, category and day
    expect(first.preview.rows.map((r) => r.state)).toEqual(["skip", "new", "new"])
    expect(first.preview.totals.competitions).toEqual([4, 6])
    const again = look({ type: "add", event: DEMO, rows: rows() })
    expect(again.rows.map((r) => r.state)).toEqual(["skip", "skip", "skip"])
    expect(again.files).toEqual([])
    expect(totals()).toEqual([130, 124, 6])
  })

  test("what only may be the same is your decision, and nothing is saved before it", () => {
    const ask = (decision?: "skip" | "add" | "fill"): Op => ({ type: "add", event: DEMO, rows: [row("paper  boat", "crypto", "26/10/2026", { decision }), row("Fresh")] })
    expect(look(ask()).rows[0]).toMatchObject({ state: "decide", why: expect.stringContaining("another day") })
    const before = all()
    expect(() => save(ask())).toThrow("may be recorded already")
    expect(all()).toEqual(before)
    expect(look(ask("skip")).totals.competitions).toEqual([4, 5])
    expect(look(ask("add")).totals.competitions).toEqual([4, 6])
    // in the same paste too
    expect(look({ type: "add", event: DEMO, rows: [row("Twin", "web", ""), row("Twin", "web", "")] }).rows[1]).toMatchObject({ state: "decide", recorded: expect.stringContaining("a row above") })
  })

  test("filling in only touches what is empty", () => {
    save({ type: "edit", uid: "cccccccccccc", row: { ...rowOf({ name: "Tin Drum", category: "crypto" }), points: "50" } })
    expect(now().activity["2026-10-25"]).toBe(3)
    const { preview } = save({ type: "add", event: DEMO, rows: [{ ...row("Tin Drum", "crypto", "26/10/2026", { decision: "fill" }), row: { ...rowOf({}), name: "Tin Drum", category: "crypto", day: "26/10/2026", points: "999", difficulty: "easy" } }] })
    expect(preview.totals.competitions).toEqual([4, 4])
    expect(data(LIST)[0].solves[2]).toMatchObject({ uid: "cccccccccccc", day: "2026-10-26", points: 50, difficulty: "easy" })
  })

  test("a row that is wrong stops everything, and says where", () => {
    const op: Op = { type: "add", event: DEMO, rows: [row("Good"), row("", "crypto"), row("A", "osint"), row("B", "web", "31/02/2026"), row("C", "web", "06/11/2026"), row("D", "web", "10/25/2026"), row("ctf{no}")] }
    expect(look(op).rows.filter((r) => r.state === "wrong").map((r) => [r.index, Object.keys(r.problems!)])).toEqual([[1, ["name"]], [2, ["category"]], [3, ["day"]], [4, ["day"]], [5, ["day"]], [6, ["name"]]])
    expect(() => save(op)).toThrow("6 rows need a correction")
    expect(totals()).toEqual([128, 124, 4])
  })

  test("another category or day moves a solve and never adds one", () => {
    save({ type: "edit", uid: "aaaaaaaaaaaa", row: { ...rowOf({ name: "Paper Boat II", category: "web", day: "2026-10-27" }), time: "10:00" } })
    expect(totals()).toEqual([128, 124, 4])
    expect(now().activity).toEqual({ "2026-10-25": 3, "2026-10-27": 1 })
    expect(seen().events[0].solves[0]).toMatchObject({ uid: "aaaaaaaaaaaa", name: "Paper Boat II", writeup: { id: `${DEMO}/paper-boat` } })
    save({ type: "batch", uids: ["aaaaaaaaaaaa", "bbbbbbbbbbbb"], day: "28/10/2026", category: "misc" })
    expect(now().activity).toEqual({ "2026-10-25": 2, "2026-10-28": 2 })
    // the time belonged to the other day
    expect(data(LIST)[0].solves[0].time).toBeUndefined()
    expect(data("data/competitions.json")[0].categories).toEqual([["misc", 3], ["crypto", 1]])
  })

  test("a solve without a day counts, and is on no day", () => {
    save({ type: "add", event: DEMO, rows: [row("Someday", "web", "")] })
    expect(totals()).toEqual([129, 124, 5])
    expect(now().activity).toEqual({ "2026-10-25": 4 })
    expect(data(LIST)[0].solves.at(-1).day).toBeUndefined()
  })

  test("removing one with a draft keeps the draft, and undo links them again", () => {
    const { preview, undo } = save({ type: "remove", uids: ["aaaaaaaaaaaa"] })
    expect(preview.infos.join()).toContain("Paper Boat")
    expect(preview.totals.competitions).toEqual([4, 3])
    expect(openWriteup(root, `${DEMO}/paper-boat`).body).toContain("about Paper Boat")
    save({ type: "restore", version: undo! })
    expect(seen().events[0].solves[0].writeup?.id).toBe(`${DEMO}/paper-boat`)
    expect(totals()).toEqual([128, 124, 4])
  })
})

describe("write-ups", () => {
  const good = async () => ({ ok: true, log: "" })
  const run = (id: string, action: "publish" | "update" | "unpublish", more = {}) => {
    const ask = { id, action, ...more }
    return publish({ ...ask, root, backupDir: backups(), now: NOW, build: good, token: plan(root, ask, NOW).token })
  }

  test("link and unlink a draft: the link is in the draft, and no number changes", () => {
    const before = all().slice(0, 2)
    save({ type: "link", uid: "bbbbbbbbbbbb", writeup: `${DEMO}/clear-glass` })
    expect(text(`drafts/${DEMO}/clear-glass/index.md`)).toContain("uid: solve:bbbbbbbbbbbb")
    expect(() => look({ type: "link", uid: "cccccccccccc", writeup: `${DEMO}/clear-glass` })).toThrow("already linked")
    expect(() => look({ type: "link", uid: "bbbbbbbbbbbb", writeup: `${DEMO}/paper-boat` })).toThrow("already has a write-up")
    save({ type: "unlink", uid: "bbbbbbbbbbbb" })
    expect(text(`drafts/${DEMO}/clear-glass/index.md`)).not.toContain("uid:")
    expect(all().slice(0, 2)).toEqual(before)
  })

  test("a draft from a solve knows what is known, and is made once", () => {
    save({ type: "edit", uid: "cccccccccccc", row: { ...rowOf({ name: "Tin Drum", category: "crypto", day: "2026-10-25" }), time: "09:30", points: "300", author: "someone", tags: "rsa" } })
    const before = all()
    const id = draftFromSolve(root, "cccccccccccc", NOW)
    expect(text(`drafts/${id}/index.md`)).toBe("---\ntitle: Tin Drum\ncategory: crypto\ndraft: true\nsolved: 2026-10-25\nsolvedTime: \"09:30\"\npoints: 300\nchallengeAuthor: someone\ntags: [rsa]\nuid: solve:cccccccccccc\n---\n\n")
    expect(all()).toEqual(before)
    expect(() => draftFromSolve(root, "cccccccccccc", NOW)).toThrow("already has a write-up")
    expect(() => draftFromSolve(root, "bbbbbbbbbbbb", NOW)).toThrow("link that one instead")
    // without a day there is none
    save({ type: "add", event: DEMO, rows: [row("Someday", "web", "")] })
    expect(text(`drafts/${draftFromSolve(root, uidOf("Someday"), NOW)}/index.md`)).not.toContain("solved")
  })

  test("a competition whose folder is called something else gets its drafts there", () => {
    put("drafts/old-folder/event.yaml", "name: Old Name\nkind: competition\n")
    const { opened } = save({ type: "create", fields: { name: "Brand New Name", folder: "old-folder" }, rows: [row("Lamp")] })
    expect(opened).toBe("brand-new-name")
    expect(draftFromSolve(root, uidOf("Lamp"), NOW)).toBe("old-folder/lamp")
    expect(text("drafts/old-folder/event.yaml")).toBe("name: Old Name\nkind: competition\n")
  })

  test("publish, rename everything, change the address, update, unpublish: always the same one solve", async () => {
    const id = `${DEMO}/paper-boat`
    expect((await run(id, "publish")).ok).toBe(true)
    expect(totals()).toEqual([128, 124, 4])
    const link = () => seen().events[0].solves.find((s) => s.uid === "aaaaaaaaaaaa")!.writeup
    expect(link()).toMatchObject({ id, status: "published" })
    save({ type: "details", event: DEMO, fields: { name: "Another Name" } })
    save({ type: "edit", uid: "aaaaaaaaaaaa", row: rowOf({ name: "Another Boat", category: "crypto", day: "2026-10-25" }) })
    expect(link()?.id).toBe(id)
    expect(totals()).toEqual([128, 124, 4])
    expect(data("data/competitions.json")[0]).toMatchObject({ name: "Another Name", folder: DEMO, total: 4 })
    expect((await run(id, "update", { slug: "boat" })).ok).toBe(true)
    expect(link()?.id).toBe(`${DEMO}/boat`)
    expect(totals()).toEqual([128, 124, 4])
    // publishing is an activity of its own, and never a solve
    expect(now().activity).toEqual({ "2026-10-25": 4, [TODAY]: 1 })
    expect((await run(`${DEMO}/boat`, "unpublish")).ok).toBe(true)
    expect(link()).toMatchObject({ id: `${DEMO}/boat`, status: "draft" })
    expect(totals()).toEqual([128, 124, 4])
    expect(text("data/competitions.json")).not.toMatch(/boat/i)
  })

  test("a published article is never left without its solve", async () => {
    await run(`${DEMO}/paper-boat`, "publish")
    const before = all()
    for (const op of [{ type: "remove", uids: ["aaaaaaaaaaaa"] }, { type: "delete", event: DEMO }] as Op[]) expect(() => save(op)).toThrow("is published")
    expect(() => look({ type: "unlink", uid: "aaaaaaaaaaaa" })).toThrow("names this solve itself")
    expect(all()).toEqual(before)
  })

  test("a published article without an id is linked from the list, and nothing touches the article", () => {
    put(`src/content/writeups/${DEMO}/event.yaml`, "name: Demo CTF 2026\nkind: competition\n")
    const article = "---\ntitle: Tin Drum\ncategory: crypto\ndate: 2026-10-30\nsolved: 2026-10-25\n---\n\nhello\n"
    put(`src/content/writeups/${DEMO}/tin-drum.md`, article)
    const { preview } = save({ type: "link", uid: "cccccccccccc", writeup: `${DEMO}/tin-drum` })
    expect(preview.totals.competitions).toEqual([4, 4])
    expect(text(`src/content/writeups/${DEMO}/tin-drum.md`)).toBe(article)
    expect(data("data/competitions.json")[0].solves[2].writeup).toBe(`${DEMO}/tin-drum`)
    expect(totals()).toEqual([128, 124, 4])
    save({ type: "unlink", uid: "cccccccccccc" })
    expect(data("data/competitions.json")[0].solves[2].writeup).toBeUndefined()
  })

  test("the exact time never becomes public, and ends up with the solve", async () => {
    const id = `${DEMO}/paper-boat`
    const doc = openWriteup(root, id)
    saveWriteup(root, id, { hash: doc.hash, meta: { solvedTime: "21:07" } }, NOW)
    await run(id, "publish")
    expect(text(`src/content/writeups/${id}/index.md`)).not.toContain("21:07")
    expect(data(LIST)[0].solves[0].time).toBe("21:07")
    expect(text("data/competitions.json") + text("data/activity/ctf-solved.json")).not.toContain("21:07")
  })

  test("a draft that moves keeps its solve", () => {
    const doc = openWriteup(root, `${DEMO}/paper-boat`)
    moveWriteup(root, doc.id, { slug: "folded", hash: doc.hash })
    expect(seen().events[0].solves[0].writeup?.id).toBe(`${DEMO}/folded`)
  })
})

describe("safety", () => {
  test("a backup comes first, and the version before can come back", () => {
    const { undo } = save({ type: "add", event: DEMO, rows: [row("One")] })
    expect(listBackups(backups())[0].kind).toBe("before-competitions")
    expect(seen().versions[0]).toMatchObject({ solves: 4, events: 1 })
    save({ type: "restore", version: undo! })
    expect(totals()).toEqual([128, 124, 4])
    expect(() => look({ type: "restore", version: "../../x" })).toThrow()
  })

  test("two tabs: the second one is told, and nothing is overwritten", () => {
    const { base } = seen()
    const op: Op = { type: "add", event: DEMO, rows: [row("Mine")] }
    const { token } = planChange(root, op, base, NOW)
    save({ type: "add", event: DEMO, rows: [row("Theirs")] })
    expect(() => saveChange({ root, backupDir: backups(), op, base, token, now: NOW })).toThrow("another tab")
    expect(data(LIST)[0].solves.at(-1).name).toBe("Theirs")
    // looked at one thing, sent another
    const fresh = planChange(root, op, seen().base, NOW)
    expect(() => saveChange({ root, backupDir: backups(), op: { ...op, rows: [row("Else")] } as Op, base: seen().base, token: fresh.token, now: NOW })).toThrow("look at it again")
  })

  test("a write that fails leaves every file as it was", () => {
    const before = all()
    expect(() => save({ type: "add", event: DEMO, rows: [row("One")] }, { onWrite: () => { throw new Error("disk full") } })).toThrow("disk full")
    expect(all()).toEqual(before)
    expect(pendingSave(root)).toBeNull()
  })

  for (const direction of ["finish", "undo"] as const) {
    test(`stopped halfway: ${direction}`, () => {
      const before = all()
      const op: Op = { type: "add", event: DEMO, rows: [row("One")] }
      const work = planChange(root, op, seen().base, NOW)
      // the journal as it is when the first file is written and the power goes
      const dir_ = join(root, ".studio/journal/competitions")
      mkdirSync(dir_, { recursive: true })
      work.files.forEach((f, i) => {
        if (f.before) writeFileSync(join(dir_, `${i}.before`), text(f.path))
        writeFileSync(join(dir_, `${i}.after`), work.changes.get(f.path)!)
      })
      writeFileSync(`${dir_}.json`, JSON.stringify({ what: "add", started: NOW.toISOString(), ops: work.files }))
      put(work.files[0].path, work.changes.get(work.files[0].path)!.toString())
      expect(() => save(op)).toThrow("interrupted")
      expect(recoverSave(root, direction)).toEqual({ undone: direction === "undo", skipped: [] })
      if (direction === "undo") expect(all()).toEqual(before)
      expect(totals()[2]).toBe(direction === "undo" ? 4 : 5)
      expect(existsSync(dir_)).toBe(false)
    })
  }

  test("a list that lost solves the site has is not built on", () => {
    put(LIST, "[]")
    expect(seen().lost).toBe("Demo CTF 2026")
    expect(() => save({ type: "create", fields: { name: "New" }, rows: [row("One")] })).toThrow("restore it from a backup")
  })

  test("the page's requests need a session, the token of what you saw, and a yes", async () => {
    const app = createApp({ root, backupDir: backups(), port: 4996, now: () => NOW })
    const origin = "http://127.0.0.1:4996"
    const call = (path: string, body?: unknown, auth: Record<string, string> = {}) => app.fetch(new Request(origin + path, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:4996", ...(body ? { origin } : {}), ...auth }, body: body ? JSON.stringify(body) : undefined }))
    expect((await call("/api/competitions")).status).toBe(401)
    const { token, csrf } = (await (await call("/api/session", { code: app.newCode() })).json()) as any
    const auth = { authorization: `Bearer ${token}` }
    const { base } = (await (await call("/api/competitions", undefined, auth)).json()) as any
    const op = { type: "add", event: DEMO, rows: [row("One")] }
    expect((await call("/api/competitions/plan", { op, base }, auth)).status).toBe(403)
    const ok = { ...auth, "x-studio-csrf": csrf }
    const planned = (await (await call("/api/competitions/plan", { op, base }, ok)).json()) as any
    expect((await call("/api/competitions/save", { op, base, token: planned.token }, ok)).status).toBe(400)
    expect((await call("/api/competitions/save", { op, base, token: "x", confirm: true }, ok)).status).toBe(409)
    expect((await call("/api/competitions/save", { op, base, token: planned.token, confirm: true }, ok)).status).toBe(200)
    expect((await call("/api/competitions/save", { op, base, token: planned.token, confirm: true }, ok)).status).toBe(409)
    expect(totals()[2]).toBe(5)
  })

  test("the command still reads and changes what studio wrote", async () => {
    save({ type: "details", event: DEMO, fields: { name: "Renamed CTF", team: "Secret Team", notes: "keep me" } })
    save({ type: "add", event: DEMO, rows: [{ ...row("Glass Key", "misc"), notes: "mine too" }] })
    // the command only ever sees this made-up project
    const env = { ...process.env, ACTIVITY_DIR: join(root, "data/activity"), COMPETITIONS_FILE: join(root, "data/competitions.json") }
    const cli = (args: string[], answers: string[] = []) =>
      Bun.spawnSync([process.execPath, join(import.meta.dir, "../scripts/ctfd.ts"), ...args], { env, stdin: new TextEncoder().encode(answers.map((a) => `${a}\n`).join("")) }).stdout.toString()
    expect(cli(["list"])).toContain("Renamed CTF  5 solve(s)")
    cli(["remove-solve", "Renamed CTF"], ["4", "y", "y"])
    expect(seen().events[0]).toMatchObject({ id: DEMO, team: "Secret Team", notes: "keep me" })
    expect(seen().events[0].solves.map((s) => [s.name, s.notes])).toEqual([["Paper Boat", undefined], ["Clear Glass", undefined], ["Tin Drum", undefined], ["Glass Key", "mine too"]])
    expect(totals()).toEqual([128, 124, 4])
  })
})

describe("reading a table", () => {
  const names = (paste: string) => parsePaste(paste).rows.map((r) => [r.name, r.category, r.day, r.points].join("|"))
  test("tabs, csv, pipes, wide gaps, with or without a header", () => {
    const expected = ["Paper Boat|crypto|25/10/2026|100", "Glass, Key|misc|26/10/2026|200"]
    expect(names("Paper Boat\tcrypto\t25/10/2026\t100\nGlass, Key\tmisc\t26/10/2026\t200\n")).toEqual(expected)
    expect(names('Challenge,Points,Category,Date\r\nPaper Boat,100,crypto,25/10/2026\r\n"Glass, Key",200,misc,26/10/2026')).toEqual(expected)
    expect(names("| name | kategori | tanggal | poin |\n|---|---|---|---|\n| Paper Boat | crypto | 25/10/2026 | 100 |\n| Glass, Key | misc | 26/10/2026 | 200 |")).toEqual(expected)
    expect(names("Paper Boat    crypto    25/10/2026    100\nGlass, Key    misc      26/10/2026    200")).toEqual(expected)
  })
  test("only titles, and columns nobody asked for", () => {
    expect(names("Paper Boat\nGlass Key\n\nTiny Loop")).toEqual(["Paper Boat|||", "Glass Key|||", "Tiny Loop|||"])
    expect(parsePaste("name\tcategory\tsolves\nA\tweb\t12")).toMatchObject({ rows: [{ name: "A", category: "web" }], ignored: ["solves"] })
    expect(names("A\tosint\t25/10/2026")).toEqual(["A|osint|25/10/2026|"])
    // one mistyped date or category is that row's problem, the column stays
    expect(names("A\tweb\t25/10/2026\nB\tosint\t26/10/2026\nC\tpwn\t32/10/2026")).toEqual(["A|web|25/10/2026|", "B|osint|26/10/2026|", "C|pwn|32/10/2026|"])
    expect(parsePaste("")).toEqual({ rows: [], ignored: [] })
  })
  test("a row as a solve", () => {
    const read = (more: object) => readRow({ ...rowOf({}), name: "A", category: "Web Exploitation", ...more }, TODAY)
    expect(read({ day: "25 Oktober 2026", time: "9:05" })).toEqual({ solve: { name: "A", category: "web", day: "2026-10-25", time: "09:05" }, problems: {} })
    expect(read({ day: "05/10/2026" }).solve.day).toBe("2026-10-05")
    expect(read({ day: "u" }).solve.day).toBeUndefined()
    expect(read({ time: "09:05" }).problems).toEqual({ time: "a time needs its date" })
    expect(read({ points: "-1", tags: "a b!" }).problems).toEqual({ points: "a number", tags: "letters, numbers and dashes" })
  })
  test("the same number is the same challenge, another number is not", () => {
    const saved = [{ name: "A", category: "web", ref: 7 }]
    expect(matchOf({ name: "Renamed", category: "misc", ref: 7 }, saved)?.kind).toBe("same")
    expect(matchOf({ name: "A", category: "web", ref: 8 }, saved)).toBeUndefined()
    expect(matchOf({ name: "A", category: "web" }, saved)?.kind).toBe("alike")
  })
})
