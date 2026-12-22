/*
  An import that also records solves: drafts, the private list and the public files
  change together or not at all. A made-up project with 124 practice solves and a
  competition with four, and a document that is written here instead of converted.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { listBackups } from "../studio/services/backup"
import { competitionsOf, planChange, saveChange } from "../studio/services/competitions/service"
import { loadDashboard } from "../studio/services/dashboard"
import { createDrafts, pendingImport, recoverImport, review } from "../studio/services/import/drafts"
import { dateWarnings, detailsOf, eventFor, isAlias, leftovers, oddDates, peopleLines, toSiteZone, withoutLines } from "../studio/services/import/metadata"
import { begin, type Document, type Piece, type Section, type Work } from "../studio/services/import/sections"
import { checkWork, readWork } from "../studio/services/import/sessions"
import { plan, publish } from "../studio/services/publish"
import { eventChoices } from "../studio/services/writeups"
import { demo } from "./fixtures/fake-converter"

const NOW = new Date("2026-11-05T04:00:00Z")
const LIST = "data/activity/private/ctfd.json"
const ID = "0123456789abcdef"
const DEMO = "demo-ctf-2026"
let dir = ""
let root = ""
const backupDir = () => join(dir, "backups")
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const data = (path: string) => JSON.parse(text(path))
const totals = () => Object.values(loadDashboard({ root, backupDir: backupDir(), now: NOW }).totals)
const FILES = [LIST, "data/competitions.json", "data/activity/ctf-solved.json"]
const all = () => FILES.map((p) => (existsSync(join(root, p)) ? text(p) : null))
const drafts = () => (readdirSync(join(root, "drafts"), { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(join(root, "drafts").length + 1).replaceAll("\\", "/")).sort()

/** an import that has been read, the way studio keeps it */
function start(change: (work: Work) => void, doc = demo("pdf") as unknown as Document, id = ID) {
  const work = begin(doc)
  Object.assign(work, { defaults: { event: DEMO, solved: "2026-10-26" }, setup: true })
  change(work)
  const at = `.studio/import/${id}`
  put(`${at}/session.json`, JSON.stringify({ id, name: "old.pdf", kind: "pdf", size: 1, created: NOW, touched: NOW, phase: "ready", rev: 0, pages: 3 }))
  put(`${at}/document.json`, JSON.stringify(doc))
  put(`${at}/work.json`, JSON.stringify(checkWork(work)))
  for (const p of doc.pictures) put(`${at}/pictures/${p.name}`, p.name)
}
const pick = (work: Work, at: number, more: Partial<Section> = {}) => Object.assign(work.sections[at], { chosen: true, ...more, meta: { category: "crypto", ...more.meta } })
const look = (id = ID) => review(root, id, NOW)
const make = (more = {}, id = ID) => createDrafts(root, id, { token: look(id).token, now: NOW, backupDir: backupDir(), ...more })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "studio-record-"))
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/solved/tryhackme.json", JSON.stringify({ total: 124, categories: [["rooms", 124]], difficulty: [] }))
  const solves = [["aaaaaaaaaaaa", "Paper Boat", "crypto"], ["bbbbbbbbbbbb", "Clear Glass", "crypto"], ["cccccccccccc", "Tin Drum", "crypto"], ["dddddddddddd", "Cage", "misc"]]
  put(LIST, JSON.stringify([{ name: "Demo CTF 2026", showNames: false, solves: solves.map(([uid, name, category]) => ({ uid, name, category, day: "2026-10-25" })) }]))
  put(`drafts/${DEMO}/event.yaml`, "name: Demo CTF 2026\nkind: competition\n")
  // the public files the way the command makes them
  const op = { type: "details", event: DEMO, fields: { start: "2026-10-25", end: "2026-10-26" } } as const
  const { base } = competitionsOf(root, NOW)
  saveChange({ root, backupDir: backupDir(), op, base, token: planChange(root, op, base, NOW).token, now: NOW })
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("drafts and solves together", () => {
  test("nothing is recorded unless you say so, also when the solve looks known", () => {
    start((w) => { pick(w, 0); pick(w, 1) })
    const { review: seen, solves } = look()
    expect(seen.drafts.map((d) => d.record?.choice)).toEqual(["draft", "draft"])
    expect(seen.drafts[0].record?.match).toMatchObject({ uid: "aaaaaaaaaaaa", why: "same name, recorded on another day" })
    expect(solves.files).toEqual([])
    expect(seen.solves.totals.all).toEqual([128, 128])
    const before = all()
    make()
    expect(all()).toEqual(before)
    expect(text(`drafts/${DEMO}/paper-boat/index.md`)).not.toContain("uid:")
  })

  test("one new, one linked, one only a draft: previewed, saved in one go, and nothing is asked again", () => {
    start((w) => {
      pick(w, 0, { solve: "aaaaaaaaaaaa" })
      pick(w, 1, { record: "new", meta: { category: "web", points: 200, solvedTime: "21:30", difficulty: "hard", challengeAuthor: "someone", tags: ["jwt"] } })
      pick(w, 2)
    })
    const { review: seen } = look()
    expect(seen.ready).toBe(true)
    expect(seen.solves).toMatchObject({ totals: { all: [128, 129], practice: [124, 124], competitions: [4, 5] }, added: ["Glass Key · web · 2026-10-26"], newDays: 1, visible: true })
    expect(seen.solves.links).toEqual(["Paper Boat ↔ Paper Boat (new draft)", "Glass Key ↔ its new draft"])
    expect(seen.solves.files.filter((f) => f.public).map((f) => f.path)).toEqual(["data/competitions.json", "data/activity/ctf-solved.json"])

    const done = make()
    expect(done).toMatchObject({ solves: 1, competition: DEMO, undo: expect.any(String) })
    expect(totals()).toEqual([129, 124, 5])
    const solve = data(LIST)[0].solves.at(-1)
    expect(solve).toEqual({ uid: expect.stringMatching(/^[a-z]{12}$/), name: "Glass Key", category: "web", day: "2026-10-26", time: "21:30", points: 200, difficulty: "hard", author: "someone", tags: ["jwt"], from: "import" })
    expect(text(`drafts/${DEMO}/glass-key/index.md`)).toContain(`uid: solve:${solve.uid}`)
    expect(text(`drafts/${DEMO}/paper-boat/index.md`)).toContain("uid: solve:aaaaaaaaaaaa")
    expect(competitionsOf(root, NOW).events[0].solves.flatMap((s) => (s.writeup ? [[s.name, s.writeup.id]] : []))).toEqual([["Paper Boat", `${DEMO}/paper-boat`], ["Glass Key", `${DEMO}/glass-key`]])
    // the names, the time and the author stay here
    expect(text("data/competitions.json") + text("data/activity/ctf-solved.json")).not.toMatch(/Glass Key|21:30|someone|jwt|glass-key/)
    expect(listBackups(backupDir())).toHaveLength(2)
    // and it is all drafts
    expect(existsSync(join(root, "src/content"))).toBe(false)
  })

  test("a competition you do not have yet comes from what you filled in once", () => {
    start((w) => {
      w.defaults = { eventName: "Fox Cup 2026", stage: "final", start: "2026-10-30", end: "2026-10-31", solved: "2026-10-30" }
      pick(w, 0, { record: "new" })
      pick(w, 1, { record: "new" })
    })
    const { review: seen } = look()
    expect(seen.drafts[0].record).toEqual({ choice: "new", newCompetition: true })
    expect(seen.solves.infos).toContain("“Fox Cup 2026” becomes a competition in your list")
    make()
    expect(data(LIST)[1]).toMatchObject({ name: "Fox Cup 2026", stage: "final", start: "2026-10-30", end: "2026-10-31", showNames: false })
    expect(data(LIST)[1].solves).toHaveLength(2)
    expect(totals()).toEqual([130, 124, 6])
    expect(competitionsOf(root, NOW).events[1]).toMatchObject({ folder: "fox-cup-2026", others: [] })
  })

  test("what may be recorded already is yours to decide, and is never counted by itself", () => {
    start((w) => void pick(w, 0, { record: "new" }))
    expect(look().review.drafts[0].record?.problem).toContain("you may have this one already: Paper Boat · crypto · 2026-10-25")
    expect(look().review.ready).toBe(false)
    expect(() => make()).toThrow("still need something")
    start((w) => void pick(w, 0, { record: "other" }))
    expect(look().review.solves.totals.all).toEqual([128, 129])
    // two sections with one name in one document
    start((w) => { pick(w, 1, { record: "new" }); pick(w, 2, { record: "new", title: "Glass Key", slug: "glass-key-2" }) })
    expect(look().review.drafts[1].record?.problem).toContain("(a row above)")
  })

  test("the same document a second time records nothing twice", () => {
    const again = (w: Work) => void pick(w, 1, { record: "new" })
    start(again)
    make()
    start((w) => void pick(w, 1, { record: "new", slug: "glass-key-again" }), undefined, "fedcba9876543210")
    const [draft] = look("fedcba9876543210").review.drafts
    expect(draft.record).toMatchObject({ match: { name: "Glass Key", why: "same name, category and day" } })
    expect(look("fedcba9876543210").review.solves.totals.all).toEqual([129, 129])
    expect(look("fedcba9876543210").review.ready).toBe(false)
    expect(totals()).toEqual([129, 124, 5])
  })

  test("a detail the solve list cannot hold is said, not dropped", () => {
    start((w) => void pick(w, 1, { record: "new", meta: { solved: "2027-01-01" } }))
    expect(look().review.drafts[0].record?.problem).toBe("solved date: in the future")
    start((w) => { w.defaults = { eventName: "Fox Cup", start: "2026-10-31", end: "2026-10-30" }; pick(w, 1, { record: "new" }) })
    expect(look().review.solves.errors).toEqual(["it cannot end before it starts"])
    expect(look().review.ready).toBe(false)
  })

  test("a failure at any file leaves no solve, no draft and no link behind", () => {
    start((w) => { pick(w, 0, { solve: "aaaaaaaaaaaa" }); pick(w, 1, { record: "new", eventName: "Fox Cup" }) })
    const [before, had] = [all(), drafts()]
    const files = look().review.solves.files.length
    for (let stop = 1; stop <= files; stop++) {
      let n = 0
      expect(() => make({ onFile: () => { if (++n === stop) throw new Error("the disk is full") } })).toThrow("nothing was imported")
      expect(all()).toEqual(before)
      expect(drafts()).toEqual(had)
      expect(pendingImport(root)).toBe(null)
    }
    expect(make().drafts).toHaveLength(2)
  })

  test("the list moved on after the review: nothing is written", () => {
    start((w) => void pick(w, 1, { record: "new" }))
    const { token } = look()
    const list = data(LIST)
    list[0].solves.pop()
    put(LIST, JSON.stringify(list))
    expect(() => make({ token })).toThrow("something changed")
    expect(drafts()).toEqual([`${DEMO}/event.yaml`])
  })

  async function interrupted(stop: number) {
    start((w) => void pick(w, 1, { record: "new" }))
    const file = JSON.stringify(join(import.meta.dir, "../studio/services/import/drafts.ts"))
    const script = `import { createDrafts, review } from ${file}
      let n = 0
      const now = new Date(${NOW.getTime()})
      const [root, backupDir] = process.argv.slice(1)
      createDrafts(root, "${ID}", { token: review(root, "${ID}", now).token, now, backupDir, onFile: () => { if (++n === ${stop}) process.kill(process.pid, "SIGKILL") } })`
    await Bun.spawn([process.execPath, "-e", script, root, backupDir()], { stdout: "ignore", stderr: "ignore" }).exited
    expect(pendingImport(root)).toMatchObject({ session: ID, solves: 1 })
  }

  test("stopped halfway: finish or undo, and nothing else touches the list until then", async () => {
    const before = all()
    await interrupted(3)
    const op = { type: "remove", uids: ["dddddddddddd"] } as const
    const { base } = competitionsOf(root, NOW)
    expect(() => saveChange({ root, backupDir: backupDir(), op: { ...op, uids: [...op.uids] }, base, token: "", now: NOW })).toThrow("making drafts was interrupted")
    expect(recoverImport(root, "undo")).toMatchObject({ undone: true, left: [] })
    expect(all()).toEqual(before)
    expect(drafts()).toEqual([`${DEMO}/event.yaml`])
    expect(readWork(root, ID).sections[1].record).toBe("new")

    await interrupted(2)
    expect(recoverImport(root, "finish")).toMatchObject({ undone: false, solves: 1, drafts: [{ title: "Glass Key" }] })
    expect(totals()).toEqual([129, 124, 5])
  })

  test("stopped halfway and the list was edited since: finishing would mix two versions, so it goes back", async () => {
    await interrupted(2)
    const mine = JSON.stringify([...data(LIST), { name: "Mine", showNames: false, solves: [] }])
    put(LIST, mine)
    expect(recoverImport(root, "finish")).toMatchObject({ undone: true, left: [LIST] })
    expect(text(LIST)).toBe(mine)
    expect(drafts()).toEqual([`${DEMO}/event.yaml`])
  })

  test("a batch from an older studio can still be undone", () => {
    start((w) => void pick(w, 1))
    put(`drafts/${DEMO}/glass-key/index.md`, "half")
    const hash = new Bun.CryptoHasher("sha256").update("half").digest("hex")
    put(".studio/journal/import.json", JSON.stringify({ session: ID, name: "old.pdf", drafts: [], files: [{ path: `drafts/${DEMO}/glass-key/index.md`, hash }] }))
    expect(() => recoverImport(root, "finish")).toThrow("older studio")
    recoverImport(root, "undo")
    expect(drafts()).toEqual([`${DEMO}/event.yaml`])
  })

  test("publishing one of them later counts nothing twice, and still points at people in the text", async () => {
    start((w) => { pick(w, 1, { record: "new" }); Object.assign(w.sections[1], { text: "Solver: Someone Else\n\nit was the key.\n", marks: [] }) })
    make()
    put(".studio/settings.json", JSON.stringify({ aliases: ["rin the cat"] }))
    const id = `${DEMO}/glass-key`
    put(`drafts/${id}/index.md`, `${text(`drafts/${id}/index.md`)}\nRin the Cat was here\n`)
    const work = plan(root, { id, action: "publish" }, NOW)
    const personal = work.review.checks.filter((c) => c.personal).map((c) => c.message)
    expect(personal).toEqual(expect.arrayContaining(["names a person: Someone Else (solved it)", expect.stringContaining('mentions "rin the cat"')]))
    await publish({ root, backupDir: backupDir(), id, action: "publish", token: work.token, now: NOW, build: async () => ({ ok: true, log: "" }) })
    expect(totals()).toEqual([129, 124, 5])
  })
})

describe("dates that do not fit", () => {
  test("only pointed at", () => {
    const held = { name: "Demo CTF 2026", start: "2026-10-25", end: "2026-10-26" }
    expect(oddDates(held, "2026-10-26")).toEqual([])
    expect(oddDates(held, "2026-10-27")).toEqual(["solved on 2026-10-27, but the competition was 2026-10-25 to 2026-10-26"])
    expect(oddDates({ ...held, start: "2025-10-25", end: "2025-10-26" })[0]).toContain("has 2026 in its name, but its dates are in 2025")
    expect(oddDates({ name: "Demo CTF 2026" }, "2025-10-26")[0]).toContain("solved on 2025-10-26")
    // new year's eve fits both years
    expect(oddDates({ name: "NYE 2027", start: "2026-12-31", end: "2027-01-01" }, "2026-12-31")).toEqual([])
    expect(oddDates({ name: "No Year" }, "2026-10-26")).toEqual([])
  })

  test("in an import: written before solved, and a time without its zone. nothing is changed", () => {
    const doc = demo("pdf") as unknown as Document
    const say = (at: number, words: string) => Object.assign(doc.pieces[at], { text: words, markdown: words })
    say(1, "Solved: 25/10/2026 23:30")
    const work = begin(doc)
    work.defaults = { event: DEMO, written: "2026-10-24" }
    const warn = (w = work) => {
      const details = detailsOf(w.sections[0], w, doc)
      return dateWarnings(w.sections[0], w, doc, details, eventFor(w.sections[0], w, doc, eventChoices(root)), eventChoices(root)).map((x) => x.message)
    }
    expect(warn()).toEqual(["written on 2026-10-24, before it was solved on 2026-10-25", "the document says “25/10/2026 23:30” without a time zone. it is read as WITA"])
    expect(detailsOf(work.sections[0], work, doc).solved.value).toBe("2026-10-25")
    // said once for the whole document, it is not a question any more, and the day moves along
    const zoned = { ...work, defaults: { event: DEMO, zone: "Asia/Jakarta" } }
    expect(warn(zoned)).toEqual([])
    expect(detailsOf(zoned.sections[0], zoned, doc)).toMatchObject({ solved: { value: "2026-10-26" }, solvedTime: { value: "00:30" } })
    // a day without a time stays a day without a time
    say(1, "Solved: 25/10/2026")
    const fresh = structuredClone(doc)
    expect(detailsOf(begin(fresh).sections[0], begin(fresh), fresh).solvedTime.value).toBeUndefined()
  })

  test("all four zones, over midnight in both directions", () => {
    expect(toSiteZone("2026-10-25", "23:30", "Asia/Jakarta")).toEqual({ day: "2026-10-26", time: "00:30" })
    expect(toSiteZone("2026-10-25", "23:30", "Asia/Makassar")).toEqual({ day: "2026-10-25", time: "23:30" })
    expect(toSiteZone("2026-10-25", "00:30", "Asia/Jayapura")).toEqual({ day: "2026-10-24", time: "23:30" })
    expect(toSiteZone("2026-12-31", "16:00", "UTC")).toEqual({ day: "2027-01-01", time: "00:00" })
  })

  test("in the competition list, and only when a change made it so", () => {
    const { base } = competitionsOf(root, NOW)
    const warnings = (op: Parameters<typeof planChange>[1]) => planChange(root, op, base, NOW).preview.warnings
    expect(warnings({ type: "batch", uids: ["dddddddddddd"], day: "20/10/2026" })).toEqual(["Cage: solved on 2026-10-20, but the competition was 2026-10-25 to 2026-10-26"])
    expect(warnings({ type: "details", event: DEMO, fields: { notes: "x" } })).toEqual([])
  })
})

describe("lines the details already have", () => {
  const read = (lines: string, kind = "text") => {
    const doc = demo("pdf") as unknown as Document
    Object.assign(doc.pieces[1], { kind, text: lines, markdown: lines } satisfies Partial<Piece>)
    const work = begin(doc)
    work.defaults = { event: DEMO }
    const s = work.sections[0]
    return { s, work, found: leftovers(s, work, doc, detailsOf(s, work, doc), { slug: DEMO, name: "Demo CTF 2026" }) }
  }

  test("each line says what is in it, and people are pointed out", () => {
    const { found } = read("**Challenge author:** Budi Contoh\nSolver: Regi Dummy, Andi Contoh\nPoints: 100 | Reference: https://example.com\nCategory: Cryptography")
    expect(found.map(({ text: t, moved, people, extra }) => [t.split(":")[0], moved, people, extra])).toEqual([
      ["**Challenge author", ["challenge author"], [], []],
      ["Solver", [], ["Regi Dummy, Andi Contoh (solved it)"], []],
      ["Points", ["points"], [], ["link"]],
      ["Category", ["category"], [], []],
    ])
  })

  test("sentences, descriptions and values that are not in the details stay out of it", () => {
    expect(read("Solver: first i leaked the canary. Then the rest was easy").found).toEqual([])
    expect(read("Regi Dummy solved this with Andi Contoh in two hours").found).toEqual([])
    expect(read("Description: a boat of paper, points: 100").found).toEqual([])
    const { s, work, found } = read("Points: 100")
    expect(found).toHaveLength(1)
    work.checked.push(found[0].key)
    const doc = demo("pdf") as unknown as Document
    Object.assign(doc.pieces[1], { text: "Points: 100", markdown: "Points: 100" })
    expect(leftovers(s, work, doc, detailsOf(s, work, doc), { slug: DEMO, name: "" })).toEqual([])
    s.meta = { points: 150 }
    expect(leftovers(s, { ...work, checked: [] }, doc, detailsOf(s, work, doc), { slug: DEMO, name: "" })).toEqual([])
  })

  test("a table is taken whole, and only when it is nothing but labels", () => {
    expect(read("| Category | Crypto |\n| --- | --- |\n| Points | 100 |", "table").found).toMatchObject([{ moved: ["category", "points"] }])
    expect(read("| Category | Crypto |\n| --- | --- |\n| n | 3233 |", "table").found).toEqual([])
  })

  test("taking lines out leaves the rest, its marks and its paragraphs alone", () => {
    const { s, found } = read("Points: 100\\\nthe boat was wet\\\nCategory: Crypto")
    const next = withoutLines(s, found)
    expect(next.text).toStartWith("the boat was wet\n\n## Solution")
    expect(next.text.slice(next.marks.find((m) => m.piece === "p2")!.at)).toStartWith("## Solution")
    const whole = read("Points: 100\nCategory: Crypto")
    expect(withoutLines(whole.s, whole.found).text).toStartWith("## Solution")
    expect(withoutLines(whole.s, [whole.found[1]]).text).toStartWith("Points: 100\n\n## Solution")
    expect(whole.s.text).toStartWith("Points: 100")
  })

  test("people are found in any article, code left alone by the caller", () => {
    expect(peopleLines("a\n**Writeup author:** Regi Dummy\nTeam: The Foxes")).toEqual([{ line: 2, name: "Regi Dummy", role: "wrote the write-up" }, { line: 3, name: "The Foxes", role: "team name" }])
  })
})

test("your own names also point at you in a team's file", () => {
  expect(["Regi_Dummy", "someone", "regi dummy 01"].map((n) => isAlias(n, ["regi dummy"]))).toEqual([true, false, true])
  expect(isAlias("x", [])).toBe(false)
})
