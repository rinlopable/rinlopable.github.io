/* The calendar manager, with a made-up year: tests/fixtures/calendar.ts. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { collect, dayIn, isDay, parseEntries } from "../src/lib/activity"
import { createApp } from "../studio/server/app"
import { listBackups } from "../studio/services/backup"
import { type Op, planCalendar, saveCalendar } from "../studio/services/calendar/plan"
import { calendarOf } from "../studio/services/calendar/read"
import { FRESH, inWords, keyMove, monthDays, moveMonths, pick, sums, yearDays } from "../studio/services/calendar/view"
import { loadDashboard } from "../studio/services/dashboard"
import { type Op as PracticeOp, planPractice, practiceOf, recoverPractice, savePractice } from "../studio/services/practice/service"
import { calendarProject, hacks, NOW } from "./fixtures/calendar"
import { makeTemp } from "../studio/services/temp"

const MANUAL = "data/activity/manual.json"
let dir = ""
let root = ""
const backups = () => join(dir, "backups")
const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const data = (path: string) => JSON.parse(text(path))
const tree = (at = ""): Record<string, string> => Object.assign({}, ...readdirSync(join(root, at), { withFileTypes: true }).filter((i) => i.name !== ".studio").map((i) => {
  const path = at ? `${at}/${i.name}` : i.name
  return i.isDirectory() ? tree(path) : { [path]: text(path) }
}))
const seen = (now = NOW) => calendarOf(root, now)
const on = (day: string) => seen().rows.filter((r) => r.day === day)
const looks = (kind: string) => seen().looks.filter((l) => l.key.startsWith(`${kind}:`))
const look = (op: Op) => planCalendar(root, op, seen().base, NOW).preview
function save(op: Op, more = {}) {
  const { base } = seen()
  const { token, preview } = planCalendar(root, op, base, NOW)
  return { preview, ...saveCalendar({ root, backupDir: backups(), op, base, token, now: NOW, ...more }) }
}
const fields = (more = {}) => ({ day: "2026-12-21", source: "rootme", kind: "solve", count: 1, ...more })

beforeEach(() => {
  dir = makeTemp("studio-calendar-")
  root = join(dir, "project")
  calendarProject(put)
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("what a day is made of", () => {
  test("public rows add up to the website's own number on every day, and looking writes nothing", () => {
    const before = tree()
    const { rows, site } = seen()
    const { activity } = loadDashboard({ root, backupDir: backups(), now: NOW })
    const mine: Record<string, number> = {}
    for (const r of rows.filter((x) => x.public && x.count)) mine[r.day] = (mine[r.day] ?? 0) + r.count
    expect(mine).toEqual(activity)
    expect(Object.fromEntries(Object.entries(site).map(([d, s]) => [d, s.total]))).toEqual(activity)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(tree()).toEqual(before)
    expect(existsSync(join(root, ".studio"))).toBe(false)
  })

  test("a number typed by hand includes what is listed by name, and says so", () => {
    const rows = on("2026-05-04")
    expect(rows.map((r) => [r.name, r.said, r.count]).sort()).toEqual([["Low Tide", 1, 1], ["Low Tide", 1, 1], ["Night Train", 1, 1], [undefined, 3, 1]].sort())
    expect(rows.find((r) => r.aggregate)!.why.join()).toContain("you logged 3. 2 of them are listed")
  })

  test("platform numbers stay numbers: names come only from your own list", () => {
    const [total, listed] = ["2026-02-10"].flatMap((d) => on(d)).sort((a, b) => b.count - a.count)
    expect(total).toMatchObject({ aggregate: true, name: undefined, said: 6, count: 5 })
    expect(total.why.join()).toContain("doesn't say which challenges")
    expect(listed).toMatchObject({ name: "Hidden Pico A", public: true, topic: "crypto", link: { to: "#/platform/picoctf" } })
    expect(listed.named).toBeUndefined()
  })

  test("a competition solve keeps its name private, its time, and its links", () => {
    const boat = on("2026-05-02").find((r) => r.name === "Paper Boat")!
    expect(boat).toMatchObject({ group: "competition", time: "14:05", count: 1, writeup: { id: "demo-ctf-2026/paper-boat", status: "published" }, link: { to: "#/competition/demo-ctf-2026" } })
    // its article is public, so this one name is too. the others are not
    expect(on("2026-05-02").find((r) => r.name === "Hidden Glass")!.named).toBeUndefined()
    expect(sums(on("2026-05-02"))).toMatchObject({ all: 3, solves: 2, competition: 2, events: 1 })
  })

  test("publishing is its own activity on its own day, and never one more solve", () => {
    expect(on("2026-05-10").map((r) => [r.kind, r.name, r.count])).toEqual([["published", "Drum Notes", 1], ["published", "Paper Boat", 1]])
    expect(sums(on("2026-05-10"))).toMatchObject({ solves: 0, published: 2 })
    const solves = () => sums(seen().rows).solves
    const before = solves()
    // the same article once more, now a draft: no solve comes or goes
    put("src/content/writeups/demo-ctf-2026/paper-boat/index.md", text("src/content/writeups/demo-ctf-2026/paper-boat/index.md").replace("draft: false", "draft: true"))
    expect(solves()).toBe(before)
    expect(sums(seen().rows).published).toBe(1)
  })

  test("private things are shown here, count in no public number, and are marked", () => {
    expect(on("2026-07-08").find((r) => r.name === "Secret Door")).toMatchObject({ public: false, count: 1, platform: "secret-range", label: "Secret Range" })
    expect(on("2026-08-16")).toMatchObject([{ kind: "draft", name: "Quiet Draft", count: 0, public: false }])
    expect(on("2026-08-15").find((r) => r.platform === "open-wargame")).toMatchObject({ public: true, name: "Hidden Level" })
    expect(seen().site["2026-08-20"]).toBeUndefined()
    expect(inWords(on("2026-08-20"))).toBe("1 activity: 1 practice, 1 private")
  })
})

test("the public preview is the website's result, with nothing private in it", () => {
  const { site } = seen()
  expect(site["2026-05-02"].lines).toContainEqual(expect.objectContaining({ verb: "solved", text: "Paper Boat", href: "/writeups/demo-ctf-2026/paper-boat", small: "crypto · Demo CTF 2026", platform: "ctf" }))
  expect(site["2026-02-10"].lines).toEqual([{ text: "6 activities", platform: "picoctf" }] as never)
  expect(JSON.stringify(site)).not.toMatch(/Hidden|Secret|Undated|Quiet/)
})

describe("filters", () => {
  const picked = (f = {}) => pick(seen().rows, { ...FRESH, ...f })
  test("each one, alone and together", () => {
    expect(picked().rows).toHaveLength(seen().rows.length)
    expect(picked({ platform: "cryptohack" }).rows.every((r) => r.platform === "cryptohack")).toBe(true)
    expect(picked({ kind: "hand" }).rows).toHaveLength(6)
    expect(picked({ kind: "writeup" }).rows.map((r) => r.name)).toEqual(["Drum Notes", "Paper Boat", "Quiet Draft"])
    expect(picked({ kind: "competition" }).rows).toHaveLength(4)
    expect(picked({ seen: "private" }).rows.map((r) => r.name).sort()).toEqual(["Quiet Draft", "Secret Door", "Secret Stair"])
    expect(picked({ from: "2026-01-01", to: "2026-01-31" }).rows.map((r) => r.name)).toEqual(["New Year"])
    expect(picked({ query: "hidden pico", platform: "picoctf", topic: "web" }).rows.map((r) => r.name)).toEqual(["Hidden Pico C", "Hidden Pico D"])
  })
  test("numbers without a category are left out by that filter, and named", () => {
    const { rows, blind } = picked({ topic: "web" })
    expect(rows.some((r) => r.aggregate && !r.category)).toBe(false)
    expect(blind.filter((r) => r.platform === "picoctf").length).toBeGreaterThan(0)
    expect(blind.every((r) => !r.category)).toBe(true)
    // nothing is blind to a filter that every record can answer
    expect(picked({ platform: "picoctf", seen: "public" }).blind).toEqual([])
  })
})

describe("days and time zones", () => {
  test("midnight in Makassar is the border, also at new year and for today", () => {
    expect(dayIn(new Date("2026-12-31T15:59:59Z"))).toBe("2026-12-31")
    expect(dayIn(new Date("2026-12-31T16:00:00Z"))).toBe("2027-01-01")
    expect(seen(new Date("2026-12-31T15:59:59Z")).today).toBe("2026-12-31")
    expect(seen(new Date("2026-12-31T16:00:00Z")).today).toBe("2027-01-01")
    expect(seen().zone).toBe("Asia/Makassar")
  })
  test("a day that was written down never moves, whatever the clock of this computer says", () => {
    const zone = process.env.TZ
    try {
      for (const tz of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC"]) {
        process.env.TZ = tz
        expect(on("2025-12-31").map((r) => r.name)).toEqual(["Old Year"])
        expect(on("2026-01-01").map((r) => r.name)).toEqual(["New Year"])
        expect(seen().today).toBe("2026-12-22")
        expect(monthDays("2026-03-10")[0]).toBe("2026-03-01")
      }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
  test("leap years, short months and year borders when moving", () => {
    expect(moveMonths("2028-01-31", 1)).toBe("2028-02-29")
    expect(moveMonths("2027-01-31", 1)).toBe("2027-02-28")
    expect(moveMonths("2028-02-29", 12)).toBe("2029-02-28")
    expect(moveMonths("2026-01-15", -1)).toBe("2025-12-15")
    expect(moveMonths("2026-12-15", 1)).toBe("2027-01-15")
    expect(yearDays(2028)).toMatchObject({ offset: 6 })
    expect(yearDays(2028).days).toHaveLength(366)
    for (const day of ["2028-02-10", "2026-05-04", "2026-02-01", "2026-12-31"]) {
      const days = monthDays(day)
      expect(days.length % 7).toBe(0)
      expect(days.every(isDay)).toBe(true)
      expect(new Set(days).size).toBe(days.length)
    }
    expect(monthDays("2028-02-10")).toContain("2028-02-29")
  })
  test("arrow keys: a week is a column in the year and a row in the month", () => {
    expect([keyMove("2026-12-31", "ArrowDown", "year"), keyMove("2026-01-03", "ArrowLeft", "year")]).toEqual(["2027-01-01", "2025-12-27"])
    expect([keyMove("2026-05-04", "ArrowDown", "month"), keyMove("2026-05-04", "ArrowRight", "month")]).toEqual(["2026-05-11", "2026-05-05"])
    expect([keyMove("2028-02-29", "PageDown", "month", true), keyMove("2028-02-10", "End", "month"), keyMove("2026-05-04", "a", "year")]).toEqual(["2029-02-28", "2028-02-29", undefined])
  })
})

describe("logging by hand", () => {
  test("names become records, the rest stays a number, and the command reads them", () => {
    const done = save({ type: "log-add", fields: fields({ count: 4, names: "First One\n Second One \n" }) })
    expect(done.preview.days).toEqual([{ day: "2026-12-21", before: 0, after: 4 }])
    expect(done.preview.warnings.join()).toContain("visitors will read the name “First One”")
    expect(done.preview.files).toEqual([{ path: MANUAL, change: "change", public: true }])
    const added = parseEntries(data(MANUAL)).filter((e) => e.day === "2026-12-21")
    expect(added.map((e) => [e.title, e.count])).toEqual([["First One", 1], ["Second One", 1], [undefined, 2]])
    expect(added.every((e) => /^m[0-9a-z]{5}$/.test(e.id))).toBe(true)
    const listed = Bun.spawnSync([process.execPath, join(import.meta.dir, "../scripts/activity.ts"), "list", "second"], { env: { ...process.env, ACTIVITY_FILE: join(root, MANUAL) } })
    expect(listed.stdout.toString()).toContain("Second One")
    expect(listBackups(backups())).toHaveLength(1)
  })

  test("edit, remove and undo, byte for byte", () => {
    const before = tree()
    const first = save({ type: "log-edit", id: "mffff", fields: fields({ day: "2026-12-19", count: 5, category: "pwn" }) })
    expect(first.preview.changed).toEqual([{ before: "2026-12-20 · root-me · 2 solves · web", after: "2026-12-19 · root-me · 5 solves · pwn" }])
    expect(data(MANUAL).find((e: { id: string }) => e.id === "mffff")).toEqual({ id: "mffff", day: "2026-12-19", source: "rootme", kind: "solve", count: 5, category: "pwn" })
    const second = save({ type: "log-remove", ids: ["mffff"] })
    expect(data(MANUAL)).toHaveLength(5)
    save({ type: "restore", files: second.undo! })
    save({ type: "restore", files: first.undo! })
    expect(tree()).toEqual(before)
  })

  test("the first entry makes the file, and its undo takes it away again", () => {
    rmSync(join(root, MANUAL))
    const { undo } = save({ type: "log-add", fields: fields() })
    expect(data(MANUAL)).toHaveLength(1)
    save({ type: "restore", files: undo! })
    expect(existsSync(join(root, MANUAL))).toBe(false)
  })

  test("what cannot be right is refused, and nothing is written", () => {
    const before = tree()
    // nothing gets written, so one look at the project serves every case. a look reads
    // everything, and two more per case took this past the 5 second limit on windows
    const { base } = seen()
    for (const [more, says] of [
      [{ day: "2026-12-23" }, "not come yet"], [{ day: "2026-02-30" }, "choose the day"], [{ day: "" }, "choose the day"], [{ source: "writeups" }, "platform"], [{ source: "toString" }, "platform"],
      [{ kind: "published" }, "say if"], [{ count: 0 }, "whole number"], [{ count: 1.5 }, "whole number"], [{ names: "a\nb" }, "2 names"], [{ count: 2, names: "Same\nsame" }, "twice"],
      [{ names: "demo{not_a_real_flag}" }, "flag"], [{ writeup: "loose-notes/quiet-draft" }, "published write-up"], [{ category: "nope" }, "category"],
    ] as [object, string][]) {
      const op: Op = { type: "log-add", fields: fields(more) }
      const { preview, token } = planCalendar(root, op, base, NOW)
      expect(preview.errors.join()).toContain(says)
      expect(() => saveCalendar({ root, backupDir: backups(), op, base, token, now: NOW })).toThrow()
    }
    expect(tree()).toEqual(before)
  })

  test("something you already have is asked about first", () => {
    for (const [source, name, says] of [["cryptohack", "night train", "synced from cryptohack, 2026-05-04"], ["portswigger", "Hidden Lab", "your portswigger list, 2026-10-14"], ["picoctf", "Undated Pico 1", "without a day"]]) {
      const op: Op = { type: "log-add", fields: fields({ source, names: name }) }
      expect(look(op).errors.join()).toContain(says)
      expect(look({ ...op, sure: true })).toMatchObject({ errors: [] })
    }
    // on a day whose number covers it already, the review says that nothing is added
    expect(look({ type: "log-add", fields: fields({ day: "2026-06-20", source: "picoctf" }) }).infos.join()).toContain("already covers this")
    // two different things on one day are fine
    expect(look({ type: "log-add", fields: fields({ day: "2026-05-04", source: "cryptohack", names: "Another" }) }).errors).toEqual([])
  })

  test("a stale tab, a file changed meanwhile, and a cut-off save", () => {
    const old = seen().base
    const op: Op = { type: "log-add", fields: fields() }
    save(op)
    expect(() => planCalendar(root, op, old, NOW)).toThrow("another tab")
    const { base } = seen()
    const { token } = planCalendar(root, op, base, NOW)
    put("data/activity/cryptohack.json", hacks.slice(1))
    expect(() => saveCalendar({ root, backupDir: backups(), op, base, token, now: NOW })).toThrow("another tab")
    const before = tree()
    expect(() => save(op, { onWrite: () => { throw new Error("power cut") } })).toThrow("power cut")
    expect(tree()).toEqual(before)
    expect(() => recoverPractice(root, "undo")).toThrow("nothing to recover")
  })
})

describe("worth a look", () => {
  test("every kind is found, says what counts for now, and changes nothing by itself", () => {
    const kinds = seen().looks.map((l) => l.key.split(":")[0])
    expect([...new Set(kinds)].sort()).toEqual(["days", "overlap", "pico", "twice", "twins", "unlinked"])
    expect(looks("days")[0]).toMatchObject({ day: "2026-05-02" })
    expect(looks("days")[0].more).toContain("the competition's own date wins")
    expect(looks("twice")[0].text).toContain("“Lab Seven” may be there twice: logged by hand on 2026-06-01, and recorded on 2026-06-02")
    expect(looks("pico")[0].text).toContain("2 picoctf solves on 2026-09-03, but picoctf itself shows 1")
    expect(looks("unlinked")[0].text).toContain("Drum Notes")
  })

  test("same or different: the answer stays with the synced record, which is otherwise untouched", () => {
    const question = looks("overlap").find((l) => l.day === "2026-05-04")!
    const strip = () => data("data/activity/cryptohack.json").map(({ overlap: _, ...e }: { overlap?: string }) => e)
    const before = strip()
    const total = () => sums(on("2026-05-04")).all
    const was = total()
    const { undo, preview } = save(question.actions.find((a) => a.label.startsWith("different"))!.op!)
    expect(preview.days).toEqual([{ day: "2026-05-04", before: 4, after: 6 }])
    expect(total()).toBe(was + 2)
    expect(strip()).toEqual(before)
    expect(looks("overlap").some((l) => l.day === "2026-05-04")).toBe(false)
    save({ type: "restore", files: undo! })
    expect(total()).toBe(was)
    expect(looks("overlap").some((l) => l.day === "2026-05-04")).toBe(true)
    save(question.actions.find((a) => a.label === "the same")!.op!)
    expect(total()).toBe(was)
  })

  test("a platform's own number and yours are asked about too", () => {
    const { actions } = looks("overlap").find((l) => l.day === "2026-03-10")!
    expect(look(actions[1].op!).days).toEqual([{ day: "2026-03-10", before: 6, after: 8 }])
  })

  test("it's fine: hidden, private, and back when you ask", () => {
    const { key } = looks("twins")[0]
    const { undo, preview } = save({ type: "fine", key })
    expect(preview.visible).toBe(false)
    expect(looks("twins")).toEqual([])
    expect(seen().settled.map((l) => l.key)).toEqual([key])
    expect(text("data/activity/private/calendar.json")).not.toMatch(/Low Tide/)
    save({ type: "ask-again", key })
    expect(looks("twins")).toHaveLength(1)
    save({ type: "fine", key })
    save({ type: "restore", files: undo! })
    expect(looks("twins")).toHaveLength(1)
  })

  test("removing the double counts it once", () => {
    const { actions } = looks("twins")[0]
    expect(look(actions[0].op!)).toMatchObject({ removed: ["2026-05-04 · cryptohack · Low Tide"], days: [{ day: "2026-05-04", before: 4, after: 3 }] })
  })

  test("a file that cannot be read is said, and cannot be waved away", () => {
    put("data/activity/portswigger-solved.json", "[{")
    const [broken] = looks("file")
    expect(broken.fixed).toBe(true)
    expect(() => look({ type: "fine", key: broken.key })).toThrow()
  })
})

test("without a day: listed by name, never dated, and what is only a total says so", () => {
  expect(seen().undated.map((g) => [g.id, g.items.length, g.more])).toEqual([["picoctf", 6, 0], ["portswigger", 1, 0], ["event:demo-ctf-2026", 1, 0]])
  expect(seen().rows.some((r) => /^Undated|Hidden Cage/.test(r.name ?? ""))).toBe(false)
})

describe("the numbers agree with each other", () => {
  test("activities are solves, competitions joined and write-ups, public or private, and nothing else", () => {
    const { rows, site, totals } = seen()
    const s = sums(rows)
    expect(s.all).toBe(s.solves + s.events + s.published)
    expect(s.solves).toBe(s.practice + s.competition)
    expect(s.public).toBe(Object.values(site).reduce((n, d) => n + d.total, 0))
    expect(s.all - s.public).toBe(sums(rows.filter((r) => !r.public)).all)
    expect(totals).toEqual(loadDashboard({ root, backupDir: backups(), now: NOW }).totals)
  })
  test("whatever is listed and counts less than it says has its reason written with it", () => {
    for (const r of seen().rows.filter((r) => r.count < r.said || r.count === 0)) expect(r.why.length).toBeGreaterThan(0)
    // two solves by name on a day picoctf itself counts one
    const day = on("2026-09-03").filter((r) => r.platform === "picoctf")
    expect(day).toHaveLength(3)
    expect(day.find((r) => r.aggregate)).toMatchObject({ said: 1, count: 0 })
    expect(day.find((r) => r.aggregate)!.why.join()).toContain("listed apart")
  })
  test("logging by hand moves the calendar and not the solve totals", () => {
    const was = seen()
    save({ type: "log-add", fields: fields({ count: 3 }) })
    const is = seen()
    expect(is.totals).toEqual(was.totals)
    expect(sums(is.rows).all).toBe(sums(was.rows).all + 3)
  })
})

test("days for several undated solves go through their own list, and leave picoctf's numbers alone", () => {
  const list = practiceOf(root, NOW)
  const refs = list.platforms.find((p) => p.id === "picoctf")!.items.filter((i) => ["Undated Pico 1", "Undated Pico 4"].includes(i.name)).map((i) => i.ref)
  const op: PracticeOp = { type: "batch", platform: "picoctf", refs, day: "11/12/2026" }
  const before = tree()
  const { token, preview } = planPractice(root, op, list.base, NOW)
  expect(preview.changed).toHaveLength(2)
  expect(preview.infos.join()).toContain("never matched to these names")
  const { undo } = savePractice({ root, backupDir: backups(), op, base: list.base, token, now: NOW })
  expect(text("data/activity/picoctf.json")).toBe(before["data/activity/picoctf.json"])
  expect(on("2026-12-11").map((r) => r.name).sort()).toEqual(["Undated Pico 1", "Undated Pico 4"])
  expect(seen().undated.find((g) => g.id === "picoctf")!.items).toHaveLength(4)
  // a day that has not come is refused for all of them
  const late: PracticeOp = { ...op, day: "24/12/2026" }
  expect(() => planPractice(root, late, practiceOf(root, NOW).base, NOW)).toThrow()
  const back: PracticeOp = { type: "restore", files: undo as Record<string, string> }
  const now = practiceOf(root, NOW).base
  savePractice({ root, backupDir: backups(), op: back, base: now, token: planPractice(root, back, now, NOW).token, now: NOW })
  expect(seen().undated.find((g) => g.id === "picoctf")!.items).toHaveLength(6)
})

test("only what may change can be changed: no other file, record or version", () => {
  for (const op of [
    { type: "rule", path: "data/activity/ctf-solved.json", ids: ["x"], overlap: "included" }, { type: "rule", path: "data/activity/cryptohack.json", ids: ["nope"], overlap: "included" },
    { type: "restore", files: { "data/competitions.json": "" } }, { type: "restore", files: { [MANUAL]: "../../x" } }, { type: "restore", files: {} },
    { type: "log-edit", id: "ch-night-train", fields: fields() }, { type: "log-remove", ids: ["ch-night-train"] }, { type: "nope" }, { type: "fine", key: "made up" },
  ]) expect(() => look(op as unknown as Op)).toThrow()
})

test("the server: signed in only, with the token, and only after a yes", async () => {
  const app = createApp({ root, backupDir: backups(), port: 1, now: () => NOW })
  const origin = "http://127.0.0.1:1"
  const ask = (path: string, body?: unknown, headers = {}) => app.fetch(new Request(origin + path, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:1", origin, "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }))
  expect((await ask("/api/calendar")).status).toBe(401)
  const { token, csrf } = await (await ask("/api/session", { code: app.newCode() })).json() as { token: string; csrf: string }
  const auth = { authorization: `Bearer ${token}` }
  const { base } = await (await ask("/api/calendar", undefined, auth)).json() as { base: string }
  const op = { type: "log-add", fields: fields() }
  expect((await ask("/api/calendar/plan", { op, base }, auth)).status).toBe(403)
  const all = { ...auth, "x-studio-csrf": csrf }
  const planned = await (await ask("/api/calendar/plan", { op, base }, all)).json() as { token: string }
  expect((await ask("/api/calendar/save", { op, base, token: planned.token }, all)).status).toBe(400)
  expect((await ask("/api/calendar/save", { op, base, token: planned.token, confirm: true }, all)).status).toBe(200)
  expect((await ask("/api/calendar/save", { op, base, token: planned.token, confirm: true }, all)).status).toBe(409)
  expect((await ask("/api/calendar", undefined, { ...auth, origin: "https://elsewhere.test" })).status).toBe(403)
})

test("the website's own sum did not change by explaining it", () => {
  const entries = [...parseEntries(data("data/activity/cryptohack.json")), ...parseEntries(data(MANUAL)), ...parseEntries(data("data/activity/picoctf.json"))]
  const { records, all, notes } = collect(entries, [], "2026-12-22")
  expect(records).toEqual([...all].filter((r) => r.count > 0).sort((a, b) => a.day.localeCompare(b.day)))
  expect(notes.map((n) => n.kind).sort()).toEqual(["inside", "total", "twins"])
})
