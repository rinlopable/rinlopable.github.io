/*
  The practice manager with a made-up project shaped like a real one: two synced
  platforms, two listed ones, and one competition. 124 practice solves and 4 others.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { listBackups } from "../studio/services/backup"
import { competitionsOf, planChange, saveChange } from "../studio/services/competitions/service"
import { loadDashboard } from "../studio/services/dashboard"
import { OWN } from "../studio/services/practice/files"
import { matchOf, parsePractice, readRow, rowOf } from "../studio/services/practice/rows"
import { type AddRow, type Op, planPractice, practiceOf, recoverPractice, savePractice } from "../studio/services/practice/service"
import { plan, publish } from "../studio/services/publish"

const NOW = new Date("2026-11-05T04:00:00Z")
const TODAY = "2026-11-05"
const PICO = "data/activity/private/picoctf-solved.json"
let dir = ""
let root = ""
const backups = () => join(dir, "backups")
const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
}
const has = (path: string) => existsSync(join(root, path))
const text = (path: string) => readFileSync(join(root, path), "utf8")
const data = (path: string) => JSON.parse(text(path))
/** every file there is, outside of studio's own folder */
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
/** everything in data/ that a visitor could read */
const publicText = () => Object.entries(tree()).filter(([p]) => p.startsWith("data/") && !p.includes("/private/")).map(([, t]) => t).join("\n")
const stats = () => loadDashboard({ root, backupDir: backups(), now: NOW })
const totals = () => Object.values(stats().totals)
const seen = () => practiceOf(root, NOW)
const platform = (id: string) => seen().platforms.find((p) => p.id === id)!
const item = (id: string, name: string) => platform(id).items.find((i) => i.name === name)!
const look = (op: Op) => planPractice(root, op, seen().base, NOW).preview
function save(op: Op, more = {}) {
  const { base } = seen()
  const { token, preview } = planPractice(root, op, base, NOW)
  return { preview, ...savePractice({ root, backupDir: backups(), op, base, token, now: NOW, ...more }) }
}
const row = (name: string, category = "Cryptography", day = "", more: Partial<AddRow> & { difficulty?: string } = {}): AddRow => {
  const { difficulty = "Easy", ...rest } = more
  return { row: { ...rowOf({}), name, category, day, difficulty }, ...rest }
}
const own = (name: string, fields = {}) => save({ type: "platform-add", fields: { name, ...fields } }).opened

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "studio-practice-"))
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/activity/cryptohack.json", Array.from({ length: 11 }, (_, n) => ({ id: `ch-${n}`, day: "2026-03-01", source: "cryptohack", kind: "solve", count: 1, category: "crypto", title: `Hack ${n}`, uid: `cryptohack:general/hack-${n}`, origin: "import" })))
  put("data/activity/pwncollege.json", Array.from({ length: 28 }, (_, n) => ({ id: `pw-${n}`, day: "2026-03-02", source: "pwncollege", kind: "solve", count: 1, title: `Module One: Level ${n}`, origin: "import" })))
  put(PICO, Array.from({ length: 68 }, (_, n) => ({ id: n, name: `Pico ${n}`, category: n % 2 ? "Cryptography" : "Forensics", difficulty: "Easy" })))
  put("data/solved/picoctf.json", { total: 68, categories: [["Cryptography", 34], ["Forensics", 34]], difficulty: [["Easy", 68]] })
  // the platform's own heatmap says one more than its list, like the real one
  put("data/activity/picoctf.json", [{ id: "pico-1", day: "2026-02-01", source: "picoctf", kind: "solve", count: 60, total: true, origin: "import" }, { id: "pico-2", day: "2026-02-02", source: "picoctf", kind: "solve", count: 9, total: true, origin: "import" }])
  put("data/activity/private/portswigger-solved.json", Array.from({ length: 17 }, (_, n) => ({ name: `Lab ${n}`, category: "SQL injection", difficulty: "Apprentice" })))
  put("data/solved/portswigger.json", { total: 17, categories: [["SQL injection", 17]], difficulty: [["Apprentice", 17]] })
  const solves = ["Paper Boat", "Clear Glass", "Tin Drum", "Cage"].map((name, n) => ({ uid: `${"abcd"[n]}`.repeat(12), name, category: "crypto", day: "2026-10-25" }))
  put("data/activity/private/ctfd.json", [{ name: "Demo CTF 2026", showNames: false, solves }])
  put("data/competitions.json", [{ name: "Demo CTF 2026", total: 4, categories: [["crypto", 4]], solves: solves.map(({ uid, category, day }) => ({ uid, category, day })) }])
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("looking", () => {
  test("128 solves, 124 of them practice, and opening the page or a preview writes nothing", () => {
    const before = tree()
    expect(totals()).toEqual([128, 124, 4])
    const { platforms, unused } = seen()
    expect(platforms.map((p) => [p.id, p.total, p.method])).toEqual([["cryptohack", 11, "synced"], ["pwncollege", 28, "synced"], ["picoctf", 68, "individual"], ["portswigger", 17, "individual"]])
    // 68 and 69 are both shown as they are
    expect(platform("picoctf").heat).toEqual({ count: 69, days: 2 })
    expect(unused.map((p) => p.id)).toEqual(["tryhackme", "htb"])
    look({ type: "add", platform: "picoctf", rows: [row("New One")] })
    expect(tree()).toEqual(before)
    expect(has(".studio/journal")).toBe(false)
  })
})

describe("solves", () => {
  test("one more: counted once, on its day, and its name stays here", () => {
    const { preview } = save({ type: "add", platform: "portswigger", rows: [row("Secret Lab Name", "XSS", "04/11/2026", { difficulty: "Expert", notes: "my private words" })] })
    expect(preview.totals).toEqual({ all: [128, 129], practice: [124, 125], competitions: [4, 4] })
    expect(preview.days).toEqual([{ day: "2026-11-04", before: 0, after: 1 }])
    expect(preview.platforms).toEqual([{ name: "portswigger", before: 17, after: 18, public: true }])
    expect(preview.files.filter((f) => f.public).map((f) => f.path).sort()).toEqual(["data/activity/portswigger-solved.json", "data/solved/portswigger.json"])
    expect(totals()).toEqual([129, 125, 4])
    expect(item("portswigger", "Secret Lab Name")).toMatchObject({ day: "2026-11-04", difficulty: "Expert", notes: "my private words" })
    expect(publicText()).not.toMatch(/Secret Lab|private words/)
  })

  test("many at once from a spreadsheet, and the same paste again adds nothing", () => {
    const { rows } = parsePractice("lab\ttopic\tdifficulty\tsolved\turl\nBlind One\tSQL injection\tpractitioner\t01/11/2026\thttps://example.test/blind\nNo Date\tXSS\texpert\t\t\nBare")
    expect(rows).toHaveLength(3)
    const op: Op = { type: "add", platform: "portswigger", from: "table", rows: rows.map((r) => ({ row: r })) }
    expect(save(op).preview.rows.map((r) => r.state)).toEqual(["new", "new", "new"])
    expect(totals()).toEqual([131, 127, 4])
    expect(item("portswigger", "Bare")).toMatchObject({ category: "Other", difficulty: undefined, day: undefined })
    expect(data("data/solved/portswigger.json").difficulty).toContainEqual(["Unrated", 1])
    const again = look(op)
    expect(again.rows.map((r) => r.state)).toEqual(["skip", "skip", "skip"])
    expect(again.files).toEqual([])
  })

  test("a name you may already have is your decision", () => {
    const rows = [row("pico 3", "Web Exploitation")]
    expect(look({ type: "add", platform: "picoctf", rows }).rows[0]).toMatchObject({ state: "decide", ask: "same" })
    expect(() => save({ type: "add", platform: "picoctf", rows })).toThrow("for you to decide")
    expect(totals()[1]).toBe(124)
    save({ type: "add", platform: "picoctf", rows: [{ ...rows[0], decision: "add" }] })
    expect(totals()[1]).toBe(125)
  })

  test("a row that is wrong stops everything", () => {
    const rows = [row("Fine"), row("Bad", "XSS", "31/02/2026"), row("Later", "XSS", "06/11/2026"), row("Level", "XSS", "", { difficulty: "godlike" })]
    expect(look({ type: "add", platform: "picoctf", rows }).rows.map((r) => r.state)).toEqual(["new", "wrong", "wrong", "wrong"])
    expect(() => save({ type: "add", platform: "picoctf", rows })).toThrow("3 rows need a correction")
  })

  test("dates and categories move a solve and never add one; unknown fields of the old list stay", () => {
    const { ref } = item("picoctf", "Pico 5")
    save({ type: "edit", platform: "picoctf", ref, row: { ...rowOf(item("picoctf", "Pico 5")), day: "01/02/2026", category: "Web Exploitation" }, notes: "hm" })
    expect(totals()).toEqual([128, 124, 4])
    expect(data(PICO)[5]).toMatchObject({ id: 5, name: "Pico 5", category: "Web Exploitation", day: "2026-02-01", notes: "hm" })
    // the heatmap of that day already had it
    expect(stats().activity["2026-02-01"]).toBe(60)
    const refs = ["Pico 5", "Pico 6"].map((n) => item("picoctf", n).ref)
    save({ type: "batch", platform: "picoctf", refs, day: "02/02/2026", category: "Forensics" })
    expect(["Pico 5", "Pico 6"].map((n) => item("picoctf", n).day)).toEqual(["2026-02-02", "2026-02-02"])
    save({ type: "batch", platform: "picoctf", refs: [item("picoctf", "Pico 5").ref], day: "" })
    expect(item("picoctf", "Pico 5").day).toBeUndefined()
    expect(item("picoctf", "Pico 5").notes).toBe("hm")
  })

  test("a date the platform's own heatmap does not know is pointed out", () => {
    const { ref } = item("picoctf", "Pico 1")
    const { warnings } = look({ type: "batch", platform: "picoctf", refs: [ref], day: "31/01/2026" })
    expect(warnings.join()).toContain("heatmap shows 0")
  })

  test("removing one, and undo brings back exactly what was there", () => {
    save({ type: "edit", platform: "picoctf", ref: item("picoctf", "Pico 9").ref, row: rowOf(item("picoctf", "Pico 9")), notes: "keep" })
    const before = tree()
    const { undo } = save({ type: "remove", platform: "picoctf", refs: [item("picoctf", "Pico 9").ref] })
    expect(totals()).toEqual([127, 123, 4])
    save({ type: "restore", files: undo! })
    expect(tree()).toEqual(before)
    expect(listBackups(backups()).some((b) => b.kind === "before-practice")).toBe(true)
  })
})

describe("a total and a list", () => {
  test("detail for solves the total already has adds nothing, a new one adds one", () => {
    save({ type: "total", platform: "tryhackme", total: 68 })
    expect(totals()).toEqual([196, 192, 4])
    const op: Op = { type: "add", platform: "tryhackme", rows: [row("Room One", "Web", "01/10/2026")] }
    expect(look(op).rows[0]).toMatchObject({ state: "decide", ask: "covered" })
    save({ ...op, covered: "in" })
    expect(platform("tryhackme")).toMatchObject({ total: 68, listed: 1, method: "aggregate" })
    save({ type: "add", platform: "tryhackme", rows: [row("Room Two", "Web", "02/10/2026", { covered: "new" })] })
    expect(platform("tryhackme").total).toBe(69)
    expect(data("data/solved/tryhackme.json")).toEqual({ total: 69, categories: [["Web", 2], ["Not listed", 67]], difficulty: [["Easy", 2], ["Not listed", 67]] })
    // taking them back: the one inside the total leaves it alone
    expect(look({ type: "remove", platform: "tryhackme", refs: [item("tryhackme", "Room One").ref] }).platforms).toEqual([])
    save({ type: "remove", platform: "tryhackme", refs: [item("tryhackme", "Room Two").ref] })
    expect(platform("tryhackme").total).toBe(68)
  })

  test("a new total includes everything listed, and cannot be smaller than the list", () => {
    save({ type: "total", platform: "tryhackme", total: 10 })
    save({ type: "add", platform: "tryhackme", rows: [row("A", "Web", "", { covered: "new" })] })
    save({ type: "total", platform: "tryhackme", total: 12 })
    expect(platform("tryhackme").total).toBe(12)
    expect(() => save({ type: "total", platform: "tryhackme", total: 0 })).toThrow("cannot be 0")
    expect(() => save({ type: "total", platform: "tryhackme", total: 1.5 })).toThrow("whole number")
    // without a number of its own, the list counts
    save({ type: "total", platform: "tryhackme", total: null })
    expect(platform("tryhackme").total).toBe(1)
  })

  test("the command keeps working on what studio wrote, and never drops the total", () => {
    save({ type: "total", platform: "tryhackme", total: 30 })
    save({ type: "add", platform: "tryhackme", rows: [row("Room One", "Web", "01/10/2026", { covered: "in", notes: "mine" })] })
    const before = tree()
    const env = { ...process.env, ACTIVITY_DIR: join(root, "data/activity"), SOLVED_DIR: join(root, "data/solved") }
    const cli = (...args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "../scripts/solved.ts"), ...args], { env })
    const done = cli()
    expect(done.exitCode).toBe(0)
    expect(done.stdout.toString()).toContain("tryhackme: 30 counted, 1 dated")
    // the command also writes empty calendars for lists without a date
    for (const [path, was] of Object.entries(before)) expect(text(path)).toBe(was)
    expect(cli("list", "tryhackme").stdout.toString()).toContain("Room One")
  })
})

describe("platforms of your own", () => {
  test("private first: nothing about it is public, and the site's numbers stay", () => {
    const id = own("Quiet Range", { url: "https://range.test", username: "somebody", notes: "vpn first" })
    expect(id).toBe("quiet-range")
    save({ type: "add", platform: id, rows: [row("Box One", "Linux", "03/11/2026", { difficulty: "weird" })] })
    expect(platform(id)).toMatchObject({ total: 1, public: false, kind: "own", username: "somebody" })
    expect(totals()).toEqual([128, 124, 4])
    expect(has("data/practice.json")).toBe(false)
    expect(publicText()).not.toMatch(/quiet|range|Box One|somebody/i)
  })

  test("public when you say so: name, counts and nameless days. and private again leaves nothing", () => {
    const id = own("Quiet Range", { username: "somebody" })
    expect(save({ type: "platform-edit", platform: id, fields: { public: true } }).preview.files.map((f) => f.path)).toEqual([OWN])
    const { preview } = save({ type: "add", platform: id, rows: [row("Box One", "Linux", "03/11/2026"), row("Box Two", "Linux", "03/11/2026")] })
    expect(preview.totals.practice).toEqual([124, 126])
    expect(preview.days).toEqual([{ day: "2026-11-03", before: 0, after: 2 }])
    expect(data("data/practice.json")).toEqual([{ name: "Quiet Range", icon: "misc", total: 2, categories: [["Linux", 2]] }])
    expect(publicText()).not.toMatch(/Box One|somebody/)
    const hidden = save({ type: "platform-edit", platform: id, fields: { public: false } })
    expect(hidden.preview.warnings.join()).toContain("leaves the website")
    expect(has("data/practice.json") || has("data/activity/practice.json")).toBe(false)
    expect(totals()).toEqual([128, 124, 4])
  })

  test("known names go to the platform the site knows, and ids stay when names change", () => {
    expect(own("TryHackMe")).toBe("tryhackme")
    expect(platform("tryhackme")).toMatchObject({ total: 0, kind: "listed" })
    expect(() => own("Hack The Box", { url: "javascript:alert(1)" })).toThrow("web address")
    expect(() => own("CryptoHack")).toThrow("already there")
    const id = own("Range")
    save({ type: "platform-edit", platform: id, fields: { name: "Other Range" } })
    expect(own("Range")).toBe("range-2")
    expect(() => own("other range")).toThrow("already have")
    expect(() => save({ type: "platform-edit", platform: "picoctf", fields: { name: "x" } })).toThrow("keeps its name")
    expect(() => save({ type: "platform-remove", platform: "picoctf" })).toThrow("has solves")
  })

  test("removing one and bringing it back", () => {
    const id = own("Range")
    save({ type: "add", platform: id, rows: [row("Box", "Linux")] })
    const { undo } = save({ type: "platform-remove", platform: id })
    expect(platform(id)).toBeUndefined()
    save({ type: "restore", files: undo! })
    expect(platform(id).items[0].name).toBe("Box")
  })
})

describe("synced platforms", () => {
  test("nothing is added by hand, and your notes live next to the record", () => {
    expect(() => save({ type: "add", platform: "cryptohack", rows: [row("X")] })).toThrow("is synced")
    const before = text("data/activity/cryptohack.json")
    const ref = "cryptohack:general/hack-3"
    save({ type: "edit", platform: "cryptohack", ref, row: { ...rowOf({}), tags: "xor" }, notes: "read again", revisit: true })
    expect(item("cryptohack", "Hack 3")).toMatchObject({ notes: "read again", tags: ["xor"], revisit: true })
    expect(text("data/activity/cryptohack.json")).toBe(before)
    // a sync writes that file again, with one more in it
    put("data/activity/cryptohack.json", [...JSON.parse(before), { id: "ch-new", day: "2026-11-01", source: "cryptohack", kind: "solve", count: 1, title: "Fresh", uid: "cryptohack:rsa/fresh", origin: "import" }])
    expect(item("cryptohack", "Hack 3").notes).toBe("read again")
    expect(totals()[1]).toBe(125)
  })
})

describe("the backlog", () => {
  const todo = (name: string) => seen().backlog.find((t) => t.name === name)!

  test("it counts nowhere, is never public, and solved makes one record that keeps the notes", () => {
    const { preview } = save({ type: "todo-add", rows: [{ name: "Secret Plan", platform: "portswigger", category: "XSS", priority: "high", tags: "dom", notes: "try svg" }, { name: "Loose Idea" }] })
    expect(preview.totals.all).toEqual([128, 128])
    expect(preview.visible).toBe(false)
    const { uid } = todo("Secret Plan")
    save({ type: "todo-edit", uid, fields: { name: "Secret Plan", status: "stuck" } })
    expect(todo("Secret Plan")).toMatchObject({ status: "stuck", notes: "try svg", priority: "high", tags: ["dom"] })
    expect(() => save({ type: "todo-edit", uid, fields: { status: "solved" } as any })).toThrow("solved it")
    save({ type: "todo-solve", uid, difficulty: "Expert" })
    expect(totals()).toEqual([129, 125, 4])
    // no date was given, so none is made up
    expect(item("portswigger", "Secret Plan")).toMatchObject({ ref: uid, day: undefined, notes: "try svg", tags: ["dom"], from: "backlog" })
    expect(todo("Secret Plan")).toMatchObject({ status: "solved", state: "counted", notes: "try svg" })
    expect(publicText()).not.toMatch(/Secret Plan|Loose Idea|try svg/)
    expect(() => save({ type: "todo-solve", uid })).toThrow("solved already")
    expect(() => save({ type: "todo-solve", uid: todo("Loose Idea").uid })).toThrow("choose the platform")
  })

  test("revisit is only a mark: the count stays, on both sides", () => {
    const { ref } = item("picoctf", "Pico 7")
    save({ type: "batch", platform: "picoctf", refs: [ref], revisit: true })
    expect(item("picoctf", "Pico 7").revisit).toBe(true)
    save({ type: "todo-add", rows: [{ name: "Pico 7", platform: "picoctf" }] })
    const { uid } = todo("Pico 7")
    const op: Op = { type: "todo-solve", uid, category: "Cryptography" }
    expect(save(op).preview.rows[0].state).toBe("skip")
    save({ type: "todo-edit", uid, fields: { revisit: true } as any })
    expect(todo("Pico 7")).toMatchObject({ status: "solved", revisit: true, state: "counted" })
    expect(totals()).toEqual([128, 124, 4])
  })

  test("on a synced platform: a record that is there is used, one that is not is waited for", () => {
    save({ type: "todo-add", rows: [{ name: "Hack 4", platform: "cryptohack", category: "general", notes: "why" }, { name: "Fresh", platform: "cryptohack" }] })
    save({ type: "todo-solve", uid: todo("Hack 4").uid })
    expect(item("cryptohack", "Hack 4").notes).toBe("why")
    expect(save({ type: "todo-solve", uid: todo("Fresh").uid }).preview.infos.join()).toContain("once a sync brings it")
    expect(todo("Fresh").state).toBe("waiting")
    expect(totals()).toEqual([128, 124, 4])
    put("data/activity/cryptohack.json", [...data("data/activity/cryptohack.json"), { id: "ch-new", day: "2026-11-01", source: "cryptohack", kind: "solve", count: 1, title: "Fresh", uid: "cryptohack:rsa/fresh", origin: "import" }])
    expect(todo("Fresh").state).toBe("counted")
    expect(totals()).toEqual([129, 125, 4])
  })

  test("a solve that counts cannot quietly become unsolved", () => {
    save({ type: "todo-add", rows: [{ name: "Plan", platform: "portswigger" }] })
    const { uid } = todo("Plan")
    save({ type: "todo-solve", uid, category: "XSS" })
    expect(() => save({ type: "todo-edit", uid, fields: { status: "doing" } as any })).toThrow("counted on")
    save({ type: "remove", platform: "portswigger", refs: [uid] })
    expect(todo("Plan").state).toBe("gone")
    save({ type: "todo-edit", uid, fields: { status: "doing" } as any })
    expect(totals()[1]).toBe(124)
  })
})

describe("write-ups", () => {
  test("a draft knows what is known, and publishing it does not count the solve twice", async () => {
    save({ type: "add", platform: "tryhackme", rows: [row("Room One", "Web", "01/10/2026")] })
    expect(totals()).toEqual([129, 125, 4])
    const { opened } = save({ type: "draft", platform: "tryhackme", ref: item("tryhackme", "Room One").ref })
    expect(opened).toBe("tryhackme/room-one")
    expect(text("drafts/tryhackme/event.yaml")).toContain("kind: platform")
    const { ref, writeup } = item("tryhackme", "Room One")
    expect(writeup).toMatchObject({ id: opened, status: "draft" })
    const draft = text(`drafts/${opened}/index.md`)
    expect(draft).toContain(`uid: practice:${ref}`)
    expect(draft).toContain("solved: 2026-10-01")
    put(`drafts/${opened}/index.md`, `${draft}some words about it\n`)
    const now = stats().activity["2026-10-01"]
    // that there is a draft, and which solve it is about, is nobody's business yet
    expect(publicText()).not.toMatch(/practice:|room-one|Room One/)
    const ask = { id: opened, action: "publish" as const }
    const { token, review } = plan(root, ask, NOW)
    expect(review.checks.filter((c) => c.level === "error")).toEqual([])
    expect((await publish({ ...ask, root, backupDir: backups(), now: NOW, build: async () => ({ ok: true, log: "" }), token })).ok).toBe(true)
    expect(item("tryhackme", "Room One").writeup).toMatchObject({ status: "published" })
    expect(totals()).toEqual([129, 125, 4])
    expect(stats().activity["2026-10-01"]).toBe(now)
    expect(() => save({ type: "unlink", platform: "tryhackme", ref })).toThrow("unpublish it first")
    // public now, so the calendar may know the two are one. private again, and the link is gone
    expect(publicText()).toContain(`practice:${ref}`)
    const back = { id: opened!, action: "unpublish" as const }
    expect((await publish({ ...back, root, backupDir: backups(), now: NOW, build: async () => ({ ok: true, log: "" }), token: plan(root, back, NOW).token })).ok).toBe(true)
    expect(publicText()).not.toMatch(/practice:|room-one|Room One/)
    expect(item("tryhackme", "Room One").writeup).toMatchObject({ id: opened, status: "draft" })
    expect(totals()).toEqual([129, 125, 4])
    expect(stats().activity["2026-10-01"]).toBe(now)
  })

  test("link one you have, unlink it, and both stay", () => {
    put("drafts/notes/event.yaml", "name: notes\nkind: independent\n")
    put("drafts/notes/pico/index.md", "---\ntitle: Pico\ncategory: crypto\ndraft: true\n---\n\nwords\n")
    const { ref } = item("picoctf", "Pico 2")
    save({ type: "link", platform: "picoctf", ref, writeup: "notes/pico" })
    expect(item("picoctf", "Pico 2").writeup?.id).toBe("notes/pico")
    expect(() => save({ type: "link", platform: "picoctf", ref: item("picoctf", "Pico 3").ref, writeup: "notes/pico" })).toThrow("already about something else")
    expect(publicText()).not.toMatch(/practice:|notes\/pico/)
    save({ type: "unlink", platform: "picoctf", ref: item("picoctf", "Pico 2").ref })
    expect(item("picoctf", "Pico 2").writeup).toBeUndefined()
    expect(text("drafts/notes/pico/index.md")).toBe("---\ntitle: Pico\ncategory: crypto\ndraft: true\n---\n\nwords\n")
    expect(totals()).toEqual([128, 124, 4])
  })

  test("cryptohack uses its own id, and pwn.college gets no write-ups", () => {
    save({ type: "draft", platform: "cryptohack", ref: "cryptohack:general/hack-1" })
    expect(text("drafts/cryptohack/hack-1/index.md")).toContain("uid: cryptohack:general/hack-1")
    expect(() => save({ type: "draft", platform: "pwncollege", ref: "pw-1" })).toThrow("not to publish")
  })
})

describe("safety", () => {
  const add: Op = { type: "add", platform: "picoctf", rows: [row("One", "Cryptography", "01/11/2026")] }

  test("two tabs: the second one is told", () => {
    const { base } = seen()
    const { token } = planPractice(root, add, base, NOW)
    save({ type: "add", platform: "portswigger", rows: [row("Theirs", "XSS", "", { difficulty: "Expert" })] })
    expect(() => savePractice({ root, backupDir: backups(), op: add, base, token, now: NOW })).toThrow("another tab")
    expect(() => savePractice({ root, backupDir: backups(), op: { ...add, rows: [row("Else")] } as Op, base: seen().base, token: planPractice(root, add, seen().base, NOW).token, now: NOW })).toThrow("look at it again")
  })

  test("a write that fails leaves every file as it was", () => {
    const before = tree()
    let n = 0
    expect(() => save(add, { onWrite: () => { if (n++) throw new Error("disk full") } })).toThrow("disk full")
    expect(tree()).toEqual(before)
    expect(seen().pending).toBe(false)
  })

  for (const direction of ["finish", "undo"] as const) {
    test(`stopped halfway: ${direction}`, () => {
      const before = tree()
      const work = planPractice(root, add, seen().base, NOW)
      const at = join(root, ".studio/journal/practice")
      mkdirSync(at, { recursive: true })
      work.files.forEach((f, i) => {
        if (f.before) writeFileSync(join(at, `${i}.before`), text(f.path))
        writeFileSync(join(at, `${i}.after`), work.changes.get(f.path)!)
      })
      writeFileSync(`${at}.json`, JSON.stringify({ what: "add", started: NOW.toISOString(), ops: work.files }))
      put(work.files[0].path, work.changes.get(work.files[0].path)!.toString())
      expect(stats().unsaved).toBe("practice")
      expect(() => save(add)).toThrow("interrupted")
      // and nobody else builds on half of it
      const op = { type: "details", event: "demo-ctf-2026", fields: { stage: "final" } } as const
      const { base } = competitionsOf(root, NOW)
      expect(() => saveChange({ root, backupDir: backups(), op, base, token: planChange(root, op, base, NOW).token, now: NOW })).toThrow("practice was interrupted")
      expect(recoverPractice(root, direction)).toEqual({ undone: direction === "undo", skipped: [] })
      if (direction === "undo") expect(tree()).toEqual(before)
      expect(totals()[1]).toBe(direction === "undo" ? 124 : 125)
    })
  }

  test("a list that lost solves the site has is not built on", () => {
    put(PICO, data(PICO).slice(0, 5))
    expect(platform("picoctf").lost).toBe(68)
    expect(() => save(add)).toThrow("fewer solves than the 68")
    expect(data("data/solved/picoctf.json").total).toBe(68)
  })

  test("competitions never change, whatever happens here", () => {
    const files = () => Object.entries(tree()).filter(([p]) => /ctfd|competitions|\/ctf-solved/.test(p))
    const before = files()
    save(add)
    save({ type: "total", platform: "htb", total: 5 })
    save({ type: "todo-add", rows: [{ name: "Later" }] })
    expect(files()).toEqual(before)
    expect(totals()[2]).toBe(4)
  })

  test("the page's requests need a session, the token of what you saw, and a yes", async () => {
    const app = createApp({ root, backupDir: backups(), port: 4995, now: () => NOW })
    const origin = "http://127.0.0.1:4995"
    const call = (path: string, body?: unknown, auth: Record<string, string> = {}) => app.fetch(new Request(origin + path, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:4995", ...(body ? { origin } : {}), ...auth }, body: body ? JSON.stringify(body) : undefined }))
    expect((await call("/api/practice")).status).toBe(401)
    const { token, csrf } = (await (await call("/api/session", { code: app.newCode() })).json()) as any
    const auth = { authorization: `Bearer ${token}` }
    const { base } = (await (await call("/api/practice", undefined, auth)).json()) as any
    expect((await call("/api/practice/plan", { op: add, base }, auth)).status).toBe(403)
    const ok = { ...auth, "x-studio-csrf": csrf }
    const planned = (await (await call("/api/practice/plan", { op: add, base }, ok)).json()) as any
    expect((await call("/api/practice/save", { op: add, base, token: planned.token }, ok)).status).toBe(400)
    expect((await call("/api/practice/save", { op: add, base, token: planned.token, confirm: true }, ok)).status).toBe(200)
    expect((await call("/api/practice/save", { op: add, base, token: planned.token, confirm: true }, ok)).status).toBe(409)
    expect((await call("/api/practice/plan", { op: { type: "restore", files: { "../../x": "" } }, base: seen().base }, ok)).status).toBe(400)
    expect((await call("/api/practice/plan", { op: { type: "add", platform: "__proto__", rows: [] }, base: seen().base }, ok)).status).toBe(400)
  })
})

describe("reading rows", () => {
  test("addresses with a secret in them are refused", () => {
    const read = (url: string) => readRow({ ...rowOf({}), name: "a", url }, { today: TODAY, categories: [] }).problems.url
    expect(read("https://example.test/room/a")).toBeUndefined()
    expect(read("https://example.test/?token=abc")).toContain("secret")
    expect(read("https://me:pw@example.test/")).toContain("secret")
    expect(read("example.test")).toContain("https://")
  })

  test("the same address or name and category is the same, a name alone is a question", () => {
    const known = [{ name: "Two Words", category: "XSS", url: "https://a.test/1" }]
    expect(matchOf({ name: "two  words", category: "xss" }, known)?.kind).toBe("same")
    expect(matchOf({ name: "else", url: "https://a.test/1" }, known)?.kind).toBe("same")
    expect(matchOf({ name: "Two Words", category: "SQLi" }, known)?.kind).toBe("alike")
    expect(matchOf({ name: "Three" }, known)).toBeUndefined()
  })
})
