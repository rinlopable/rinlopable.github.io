/* Synchronization, against made-up platforms on this computer. No real account and no real site is asked. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { listBackups } from "../studio/services/backup"
import { loadDashboard } from "../studio/services/dashboard"
import { type Op, planPractice, practiceOf, recoverPractice, savePractice, write } from "../studio/services/practice/service"
import { rowOf as competitionRow } from "../studio/services/competitions/rows"
import { siteOf } from "../studio/services/sync/ctfd"
import { readSync } from "../studio/services/sync/history"
import { type Choices, planSync } from "../studio/services/sync/plan"
import { createSync, type Net } from "../studio/services/sync/service"
import { accounts, ctfdSolve, hack, platforms, pwn, savedHacks, savedPwns, TOKEN, USER } from "./fixtures/platforms"

let now = new Date("2026-11-05T04:00:00Z")
const HACKS = "data/activity/cryptohack.json"
let dir = ""
let root = ""
let sites: ReturnType<typeof platforms>
let sync: ReturnType<typeof createSync>
const backups = () => join(dir, "backups")
const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
}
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
const publicText = () => Object.entries(tree()).filter(([p]) => p.startsWith("data/") && !p.includes("/private/")).map(([, t]) => t).join("\n")
const stats = () => loadDashboard({ root, backupDir: backups(), now })
const totals = () => Object.values(stats().totals)
const practice = () => practiceOf(root, now)
const items = (id: string) => practice().platforms.find((p) => p.id === id)!.items
const one = (id: string) => sync.view().platforms.find((p) => p.id === id)!
const history = () => readSync(root).history
const begin = (net: Net = {}) => (sync = createSync(root, backups(), () => now, { ...sites.net, ...net }))

/** asks, and waits until everyone has answered */
async function check(...ids: string[]) {
  sync.start(ids, "you")
  while (sync.view().platforms.some((p) => p.check?.state === "asking")) await Bun.sleep(5)
  return one(ids[0]).check!
}
const look = (id: string, choices: Choices = {}) => sync.plan(id, one(id).check!.id, choices)
const apply = (id: string, choices: Choices = {}) => {
  const planned = look(id, choices)
  return { ...sync.apply(id, one(id).check!.id, choices, planned.token), preview: planned.preview }
}
function save(op: Op) {
  const { base } = practice()
  return savePractice({ root, backupDir: backups(), op, base, token: planPractice(root, op, base, now).token, now })
}

beforeEach(() => {
  now = new Date("2026-11-05T04:00:00Z")
  sites = platforms()
  dir = mkdtempSync(join(tmpdir(), "studio-sync-"))
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put(HACKS, savedHacks(Array.from({ length: 11 }, (_, n) => hack(n))))
  const { entries, ledger } = savedPwns(Array.from({ length: 28 }, (_, n) => pwn(n)))
  put("data/activity/pwncollege.json", entries)
  put("data/activity/private/pwncollege-ledger.json", ledger)
  put("data/activity/private/accounts.json", accounts)
  put("data/activity/private/picoctf-solved.json", Array.from({ length: 68 }, (_, n) => ({ name: `Pico ${n}`, category: "Cryptography", difficulty: "Easy" })))
  put("data/solved/picoctf.json", { total: 68, categories: [["Cryptography", 68]], difficulty: [["Easy", 68]] })
  put("data/activity/private/portswigger-solved.json", Array.from({ length: 17 }, (_, n) => ({ name: `Lab ${n}`, category: "SQL injection", difficulty: "Apprentice" })))
  put("data/solved/portswigger.json", { total: 17, categories: [["SQL injection", 17]], difficulty: [["Apprentice", 17]] })
  const solves = ["Paper Boat", "Clear Glass", "Tin Drum", "Cage"].map((name, n) => ({ uid: `${"abcd"[n]}`.repeat(12), name, category: "crypto", day: "2026-10-25" }))
  put("data/activity/private/ctfd.json", [{ name: "Demo CTF 2026", showNames: false, solves }])
  put("data/competitions.json", [{ name: "Demo CTF 2026", total: 4, categories: [["crypto", 4]], solves: solves.map(({ uid, category, day }) => ({ uid, category, day })) }])
  begin()
})
afterEach(() => { sites.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) })

describe("a sync", () => {
  test("checking changes no record. three new solves are shown, confirmed and counted once", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"), hack("New B", "04 Nov 2026", "RSA"), hack("New C", "03 Nov 2026"))
    const before = tree()
    const asked = await check("cryptohack")
    expect(asked).toMatchObject({ state: "ready", result: "found", added: 3, before: 11, after: 14 })
    expect(tree()).toEqual(before)
    const { preview } = look("cryptohack")
    expect(tree()).toEqual(before)
    expect(preview.totals).toEqual({ all: [128, 131], practice: [124, 127], competitions: [4, 4] })
    expect(preview.counts).toEqual({ before: 11, after: 14, remote: 14 })
    expect(preview.days).toEqual([{ day: "2026-11-03", before: 0, after: 1 }, { day: "2026-11-04", before: 0, after: 2 }])
    expect(preview.newDays).toBe(2)
    expect(preview.files).toEqual([{ path: HACKS, change: "change", public: true }])
    apply("cryptohack")
    expect(totals()).toEqual([131, 127, 4])
    expect(listBackups(backups()).map((b) => b.kind)).toEqual(["before-practice"])
    expect(history()[0]).toMatchObject({ platform: "cryptohack", result: "applied", added: 3, before: 11, after: 14, by: "you" })
    expect(one("cryptohack").success).toBe(now.toISOString())
  })

  test("the same again finds nothing, writes nothing, and adds nothing", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    await check("cryptohack")
    apply("cryptohack")
    const before = tree()
    expect(await check("cryptohack")).toMatchObject({ state: "same", result: "same", added: 0 })
    expect(tree()).toEqual(before)
    expect(history().map((l) => l.result)).toEqual(["same", "applied"])
  })

  test("everything at once: one platform failing stops no other", async () => {
    sites.say.instead.set("/user/", () => new Response("no", { status: 503 }))
    sites.say.pwns.push(pwn(30, "2026-11-04T10:00:00Z"))
    await check("cryptohack", "pwncollege")
    expect(one("cryptohack").check).toMatchObject({ state: "failed", error: "has a problem of its own", detail: "http 503. only they can fix it, so try again later." })
    expect(one("pwncollege").check).toMatchObject({ state: "ready", added: 1 })
    apply("pwncollege")
    expect(totals()).toEqual([129, 125, 4])
    // and only the one that failed is asked again
    sites.say.instead.clear()
    sites.asked.length = 0
    await check("cryptohack")
    expect(sites.asked.map((a) => a.path)).toEqual([`/user/${USER}/`])
    expect(one("cryptohack").check!.state).toBe("same")
  })

  test("no to the change: nothing is saved, and the next check finds it again", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    const before = tree()
    await check("cryptohack")
    sync.discard("cryptohack", one("cryptohack").check!.id)
    expect(tree()).toEqual(before)
    expect(history()[0].result).toBe("discarded")
    expect(await check("cryptohack")).toMatchObject({ state: "ready", added: 1 })
  })

  test("undo goes back to before the sync", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    await check("cryptohack")
    const before = tree()
    const { undo } = apply("cryptohack")
    save({ type: "restore", files: undo! })
    expect(tree()).toEqual(before)
    expect(sync.changes(history()[0].id)).toMatchObject({ known: true, added: ["New A · general · 2026-11-04"], undone: true })
  })
})

describe("what an earlier save was about", () => {
  const latest = () => sync.changes(history()[0].id)

  test("names come from the private earlier versions, and the history file has none", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"), hack("New B", "04 Nov 2026", "RSA"))
    await check("cryptohack")
    apply("cryptohack")
    const first = history()[0].id
    expect(latest()).toEqual({ known: true, added: ["New A · general · 2026-11-04", "New B · rsa · 2026-11-04"], changed: [], removed: [], days: [{ day: "2026-11-04", before: 0, after: 2 }] })
    // later saves do not change what an earlier one says
    sites.say.hacks.push(hack("New C", "05 Nov 2026"))
    now = new Date("2026-11-05T05:00:00Z")
    await check("cryptohack")
    apply("cryptohack")
    expect(latest().added).toEqual(["New C · general · 2026-11-05"])
    expect(sync.changes(first).added).toHaveLength(2)
    expect(text(".studio/sync.json")).not.toMatch(/New A|New B|New C|dummy-player/)
    // the page is told that there is more, not where it is kept
    expect(sync.view().history[0]).toMatchObject({ more: true })
    expect(JSON.stringify(sync.view().history)).not.toContain("versions")
  })

  test("a new name reads as one change", async () => {
    sites.say.hacks.push(hack("Old Name", "04 Nov 2026"))
    await check("cryptohack")
    apply("cryptohack")
    sites.say.hacks.splice(-1, 1, hack("Other Name", "04 Nov 2026"))
    now = new Date("2026-11-05T05:00:00Z")
    await check("cryptohack")
    const [q] = look("cryptohack").preview.questions
    apply("cryptohack", { same: { [q.id]: q.options[1][0] } })
    expect(latest()).toMatchObject({ added: [], removed: [], changed: [{ before: "Old Name · general · 2026-11-04", after: "Other Name · general · 2026-11-04" }] })
  })

  test("only the numbers are left when a version is gone or nothing was saved", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    await check("cryptohack")
    expect(latest()).toMatchObject({ known: false, added: [] })
    apply("cryptohack")
    rmSync(join(root, ".studio/history"), { recursive: true })
    expect(latest()).toMatchObject({ known: false, added: [] })
    expect(() => sync.changes("../../x")).toThrow("not there any more")
  })
})

describe("answers that are not to be trusted", () => {
  const broken: [string, () => Response | Promise<Response>, string][] = [
    ["an empty list", () => Response.json({ username: USER, solved_challenges: [] }), "sent an empty list"],
    ["half of a reply", () => new Response('{"username":"dummy-player","solved_challenges":[{"na'), "something incomplete"],
    ["a page instead of data", () => new Response("<html>sign in</html>", { headers: { "content-type": "text/html" } }), "something incomplete"],
    ["one row without a name", () => Response.json({ username: USER, solved_challenges: [hack(1), { category: "General", date: "01 Mar 2026" }] }), "studio cannot read"],
    ["a date nobody can read", () => Response.json({ username: USER, solved_challenges: [{ ...hack(1), date: "yesterday" }] }), "studio cannot read"],
    ["somebody else", () => Response.json({ username: "another", solved_challenges: [hack(1)] }), "studio cannot read"],
    ["too many requests", () => new Response("", { status: 429, headers: { "retry-after": "120" } }), "slow down. try again in 2 min"],
    ["a login that is needed now", () => new Response("", { status: 401 }), "refuses to answer"],
    ["another site", () => new Response(null, { status: 302, headers: { location: "https://example.test/" } }), "could not be reached"],
  ]
  for (const [name, answer, says] of broken) {
    test(name, async () => {
      sites.say.instead.set("/user/", answer)
      const before = tree()
      const { state, error, detail } = await check("cryptohack")
      expect(state).toBe("failed")
      // short enough to read at a glance, and the rest is there for who wants it
      expect(error!.length).toBeLessThan(50)
      expect(detail).toBeTruthy()
      expect(error).toContain(says)
      expect(tree()).toEqual(before)
      expect(history()[0]).toMatchObject({ result: "failed" })
      expect(one("cryptohack").success).toBeUndefined()
      expect(() => sync.plan("cryptohack", one("cryptohack").check!.id, {})).toThrow("nothing to look at")
      expect(JSON.stringify(history())).not.toContain(USER)
    })
  }

  test("too slow", async () => {
    begin({ timeout: 60 })
    sites.say.instead.set("/user/", async () => { await Bun.sleep(400); return Response.json({}) })
    expect(await check("cryptohack")).toMatchObject({ state: "failed", error: "took too long to answer" })
  })

  test("nobody there", async () => {
    begin({ bases: { cryptohack: "http://127.0.0.1:1/user" } })
    expect((await check("cryptohack")).error).toBe("could not be reached")
  })

  test("stopped by you: nothing changes, and it is not a failure", async () => {
    sites.say.instead.set("/user/", async () => { await Bun.sleep(300); return Response.json({ username: USER, solved_challenges: [] }) })
    sync.start(["cryptohack"], "you")
    await Bun.sleep(30)
    sync.cancel("cryptohack")
    expect(one("cryptohack").check!.state).toBe("cancelled")
    await Bun.sleep(50)
    expect(history()[0]).toMatchObject({ result: "cancelled" })
    expect(history()[0].error).toBeUndefined()
  })

  test("one dojo silent: the other counts, and nothing is said to be gone", async () => {
    put("data/activity/private/accounts.json", { ...accounts, pwncollege: { ...accounts.pwncollege, dojos: ["dojo-one", "dojo-two"] } })
    sites.say.instead.set("/dojos/dojo-two/", () => new Response("", { status: 500 }))
    sites.say.pwns.splice(0, 28, pwn(0), pwn(31, "2026-11-04T10:00:00Z"))
    expect(await check("pwncollege")).toMatchObject({ state: "ready", added: 1, partly: true })
    const { preview } = look("pwncollege")
    expect(preview.warnings[0]).toContain("dojo-two did not answer")
    expect(preview.questions).toEqual([])
    expect(preview.counts).toMatchObject({ before: 28, after: 29 })
    apply("pwncollege")
    // not complete, so not up to date
    expect(one("pwncollege").success).toBeUndefined()
  })
})

describe("one solve stays one solve", () => {
  test("fewer there than here: nothing goes by itself, and removing is your own choice", async () => {
    sites.say.hacks.splice(0, 2)
    expect(await check("cryptohack")).toMatchObject({ state: "ready", result: "same", before: 11, after: 11 })
    const first = look("cryptohack")
    expect(first.empty).toBe(true)
    expect(first.preview.warnings[0]).toContain("cryptohack lists 9 now, and you have 11 saved")
    const gone = first.preview.questions
    expect(gone.map((q) => [q.kind, q.answer])).toEqual([["gone", "keep"], ["gone", "keep"]])
    const { preview } = look("cryptohack", { gone: { [gone[0].id]: "remove" } })
    expect(preview.totals.practice).toEqual([124, 123])
    expect(preview.removed).toHaveLength(1)
    expect(totals()).toEqual([128, 124, 4])
  })

  test("a new name there: asked, then the same solve with its notes, backlog and draft", async () => {
    save({ type: "edit", platform: "cryptohack", ref: "cryptohack:general/hack-3", row: { ...items("cryptohack")[0], url: "", tags: "xor, fun" } as never, notes: "my words", revisit: true })
    save({ type: "draft", platform: "cryptohack", ref: "cryptohack:general/hack-3" })
    // days differ, so there is only one it can be
    put(HACKS, data(HACKS).map((e: { title: string }) => (e.title === "Hack 3" ? { ...e, day: "2026-04-04" } : e)))
    sites.say.hacks[3] = hack("Hack Three", "04 Apr 2026")
    await check("cryptohack")
    const open = look("cryptohack").preview
    expect(open.errors).toEqual(["1 question needs your answer first"])
    const [q] = open.questions
    expect(q).toMatchObject({ kind: "same", must: true, answer: "" })
    expect(() => apply("cryptohack")).toThrow("needs your answer")
    // called a different one, it is one more and the old one stays
    expect(look("cryptohack", { same: { [q.id]: "new" } }).preview.counts).toMatchObject({ before: 11, after: 12 })
    apply("cryptohack", { same: { [q.id]: q.options[1][0] } })
    expect(totals()).toEqual([128, 124, 4])
    const moved = items("cryptohack").find((i) => i.name === "Hack Three")!
    expect(moved).toMatchObject({ notes: "my words", tags: ["xor", "fun"], revisit: true, day: "2026-04-04", writeup: { status: "draft" } })
    expect(items("cryptohack").some((i) => i.name === "Hack 3")).toBe(false)
    expect(text("drafts/cryptohack/hack-3/index.md")).toContain("uid: cryptohack:general/hack-three")
    expect((await check("cryptohack")).state).toBe("same")
  })

  test("a published article stays with a renamed solve, and the day counts it once", async () => {
    put("src/content/writeups/cryptohack/event.yaml", "name: cryptohack\nkind: platform\n")
    put("src/content/writeups/cryptohack/hack-3/index.md", "---\ntitle: Hack 3\ncategory: crypto\nsolved: 2026-04-04\nuid: cryptohack:general/hack-3\n---\n\nwords\n")
    put(HACKS, data(HACKS).map((e: { title: string }) => (e.title === "Hack 3" ? { ...e, day: "2026-04-04" } : e)))
    sites.say.hacks[3] = hack("Hack Three", "04 Apr 2026")
    const article = text("src/content/writeups/cryptohack/hack-3/index.md")
    expect(stats().activity["2026-04-04"]).toBe(1)
    await check("cryptohack")
    const [q] = look("cryptohack").preview.questions
    apply("cryptohack", { same: { [q.id]: q.options[1][0] } })
    expect(stats().activity["2026-04-04"]).toBe(1)
    expect(text("src/content/writeups/cryptohack/hack-3/index.md")).toBe(article)
    expect(items("cryptohack").find((i) => i.name === "Hack Three")!.writeup).toMatchObject({ status: "published" })
    expect((await check("cryptohack")).state).toBe("same")
  })

  test("pwn.college gives something a new name: its own id says it is the same", async () => {
    sites.say.instead.set("/dojos/dojo-one/modules", () => Response.json({ success: true, modules: [{ id: "module-one", name: "Module One", challenges: Array.from({ length: 28 }, (_, n) => ({ id: `level-${n}`, name: n === 5 ? "Shiny Name" : `Level ${n}` })) }] }))
    await check("pwncollege")
    const { preview } = apply("pwncollege")
    expect(preview.changed).toEqual([{ before: "Level 5 · module one · 2026-03-02", after: "Shiny Name · module one · 2026-03-02" }])
    expect(totals()).toEqual([128, 124, 4])
  })

  test("another day there: yours stays until you say otherwise", async () => {
    sites.say.hacks[2] = hack(2, "09 Mar 2026")
    await check("cryptohack")
    const { preview, empty } = look("cryptohack")
    expect(empty).toBe(true)
    const [q] = preview.questions
    expect(q).toMatchObject({ kind: "day", answer: "keep" })
    apply("cryptohack", { day: { [q.id]: "take" } })
    expect(items("cryptohack").find((i) => i.name === "Hack 2")!.day).toBe("2026-03-09")
    expect(totals()).toEqual([128, 124, 4])
  })

  test("typed by hand before: named, it is a question; unnamed, it is part of your number", async () => {
    put("data/activity/manual.json", [
      { id: "typed-1", day: "2026-11-04", source: "cryptohack", kind: "solve", count: 1, title: "New A" },
      { id: "typed-2", day: "2026-11-03", source: "cryptohack", kind: "solve", count: 2 },
    ])
    sites.say.hacks.push(hack("New A", "04 Nov 2026"), hack("New B", "03 Nov 2026"))
    await check("cryptohack")
    const { preview } = look("cryptohack")
    expect(preview.errors).toHaveLength(1)
    const by = (kind: string) => preview.questions.find((q) => q.kind === kind)!
    expect(by("typed").must).toBe(true)
    expect(by("overlap").must).toBeUndefined()
    const before = tree()
    const { undo } = apply("cryptohack", { typed: { "typed-1": "same" }, overlap: { "2026-11-03": "additional" } })
    expect(stats().activity).toMatchObject({ "2026-11-04": 1, "2026-11-03": 3 })
    expect(data("data/activity/manual.json").map((e: { id: string }) => e.id)).toEqual(["typed-2"])
    expect(totals()).toEqual([130, 126, 4])
    save({ type: "restore", files: undo! })
    expect(tree()).toEqual(before)
  })

  test("the backlog: something waiting for the sync is found, a shared name is only offered", async () => {
    save({ type: "todo-add", rows: [{ name: "New A", platform: "cryptohack", category: "General", notes: "try xor", tags: "xor" }, { name: "Level 30", platform: "pwncollege" }, { name: "New A", platform: "portswigger" }] })
    const uid = (platform: string) => practice().backlog.find((t) => t.platform === platform)!.uid
    save({ type: "todo-solve", uid: uid("cryptohack") })
    expect(practice().backlog.find((t) => t.platform === "cryptohack")!.state).toBe("waiting")
    expect(totals()).toEqual([128, 124, 4])
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    sites.say.pwns.push(pwn(30, "2026-11-04T10:00:00Z"))
    await check("cryptohack", "pwncollege")
    expect(look("cryptohack").preview.questions).toMatchObject([{ kind: "todo", answer: "yes" }])
    expect(look("pwncollege").preview.questions).toMatchObject([{ kind: "todo", answer: "no" }])
    apply("cryptohack")
    apply("pwncollege", { todo: { [uid("pwncollege")]: "yes" } })
    expect(totals()).toEqual([130, 126, 4])
    expect(items("cryptohack").find((i) => i.name === "New A")).toMatchObject({ notes: "try xor", tags: ["xor"] })
    expect(practice().backlog.map((t) => [t.platform, t.status, t.state])).toEqual([["cryptohack", "solved", "counted"], ["pwncollege", "solved", "counted"], ["portswigger", "want", undefined]])
    expect(publicText()).not.toContain("try xor")
  })

  test("a total of the platform's own is never added to, and competitions never move", async () => {
    save({ type: "total", platform: "picoctf", total: 70 })
    const competitions = () => [text("data/competitions.json"), text("data/activity/private/ctfd.json"), text("data/solved/picoctf.json")]
    const before = competitions()
    // the same name as a competition solve is still another solve
    sites.say.hacks.push(hack("Paper Boat", "04 Nov 2026"))
    await check("cryptohack")
    apply("cryptohack")
    expect(competitions()).toEqual(before)
    expect(totals()).toEqual([131, 127, 4])
  })

  test("around midnight the day is the one in WITA, and a day in the future waits", async () => {
    sites.say.pwns.push(pwn(30, "2026-11-03T15:59:59Z"), pwn(31, "2026-11-03T16:00:00Z"), pwn(32, "2026-11-04T01:00:00+09:00"), pwn(33, "2026-11-05T16:00:00Z"))
    await check("pwncollege")
    const { preview } = look("pwncollege")
    expect(preview.fresh.map((f) => [f.name, f.day])).toEqual([["Level 31", "2026-11-04"], ["Level 32", "2026-11-04"], ["Level 30", "2026-11-03"]])
    expect(preview.infos[0]).toContain("dated in the future")
    apply("pwncollege")
    // the exact time is nowhere in public
    expect(publicText()).not.toMatch(/T\d\d:|16:00/)
  })

  test("a time without a zone, or none at all, is refused instead of guessed", async () => {
    for (const timestamp of ["2026-11-03T15:59:59", undefined]) {
      sites.say.pwns.splice(28, 1, { ...pwn(30), timestamp })
      expect((await check("pwncollege")).state).toBe("failed")
    }
  })
})

describe("safety", () => {
  const found = async () => { sites.say.hacks.push(hack("New A", "04 Nov 2026")); await check("cryptohack") }

  test("a change in between, a newer check and an old check are all told apart", async () => {
    await found()
    const { id } = one("cryptohack").check!
    const { token } = sync.plan("cryptohack", id, {})
    save({ type: "edit", platform: "cryptohack", ref: "cryptohack:general/hack-1", row: { url: "", tags: "" } as never, notes: "from another tab" })
    put(HACKS, data(HACKS).slice(1))
    const before = tree()
    expect(() => sync.apply("cryptohack", id, {}, token)).toThrow("look at it again")
    expect(tree()).toEqual(before)
    await check("cryptohack")
    expect(() => sync.plan("cryptohack", id, {})).toThrow("a newer check")
    now = new Date(now.getTime() + 61 * 60_000)
    expect(() => look("cryptohack")).toThrow("more than an hour old")
  })

  test("another tab changed the solves while you were looking: its change stays", async () => {
    await found()
    const { id } = one("cryptohack").check!
    const { token } = sync.plan("cryptohack", id, {})
    save({ type: "add", platform: "portswigger", rows: [{ row: { name: "Theirs", category: "XSS", difficulty: "Expert", day: "", time: "", url: "", tags: "", notes: "" } }] })
    expect(() => sync.apply("cryptohack", id, {}, token)).toThrow("look at it again")
    apply("cryptohack")
    expect(totals()).toEqual([130, 126, 4])
  })

  test("a write that fails puts everything back", async () => {
    put("data/activity/manual.json", [{ id: "typed-1", day: "2026-11-04", source: "cryptohack", kind: "solve", count: 1, title: "New A" }])
    await found()
    const before = tree()
    const work = () => planSync(root, { platform: "cryptohack", incoming: savedHacks(sites.say.hacks as never), failed: [] }, { typed: { "typed-1": "same" } }, now)
    let n = 0
    expect(() => write({ root, backupDir: backups(), now, onWrite: () => { if (n++) throw new Error("disk full") } }, "sync", work().token, work)).toThrow("disk full")
    expect(n).toBe(2)
    expect(tree()).toEqual(before)
    expect(practice().pending).toBe(false)
  })

  for (const direction of ["finish", "undo"] as const) {
    test(`stopped in the middle of saving: ${direction}`, async () => {
      await found()
      const before = tree()
      const work = planSync(root, { platform: "cryptohack", incoming: savedHacks(sites.say.hacks as never), failed: [] }, {}, now)
      const at = join(root, ".studio/journal/practice")
      mkdirSync(at, { recursive: true })
      work.files.forEach((f, i) => {
        writeFileSync(join(at, `${i}.before`), text(f.path))
        writeFileSync(join(at, `${i}.after`), work.changes.get(f.path)!)
      })
      writeFileSync(`${at}.json`, JSON.stringify({ what: "sync", started: now.toISOString(), ops: work.files }))
      expect(stats().unsaved).toBe("practice")
      expect(() => apply("cryptohack")).toThrow("interrupted")
      recoverPractice(root, direction)
      if (direction === "undo") expect(tree()).toEqual(before)
      expect(totals()[1]).toBe(direction === "undo" ? 124 : 125)
    })
  }

  test("nothing private becomes public, and the history holds only counts", async () => {
    await found()
    apply("cryptohack")
    expect(publicText()).not.toMatch(new RegExp(`${USER}|Pico \\d|Lab \\d|Paper Boat|practice:`))
    const memory = text(".studio/sync.json")
    expect(memory).not.toMatch(new RegExp(`${USER}|New A|Hack|http`))
    expect(listBackups(backups()).length).toBeGreaterThan(0)
  })

  test("not set up: said, and nobody is asked", () => {
    put("data/activity/private/accounts.json", {})
    expect(one("cryptohack").problem).toContain("settings, connections")
    expect(() => sync.start(["cryptohack"], "you")).toThrow("not set up")
    expect(() => sync.start(["tryhackme"], "you")).toThrow("cannot be synced")
    expect(sites.asked).toEqual([])
  })

  test("when studio opens: off by default, then once, and not again for hours", async () => {
    expect(sync.opened()).toEqual({ checking: [] })
    expect(sites.asked).toEqual([])
    sync.setStartup(true)
    expect(sync.opened().checking).toEqual(["cryptohack", "pwncollege"])
    while (sync.view().platforms.some((p) => p.check?.state === "asking")) await Bun.sleep(5)
    expect(history().every((l) => l.by === "startup")).toBe(true)
    const requests = sites.asked.length
    for (let n = 0; n < 5; n++) sync.opened()
    // also after studio was closed and opened again
    begin()
    expect(sync.opened()).toEqual({ checking: [] })
    expect(sites.asked).toHaveLength(requests)
    now = new Date(now.getTime() + 7 * 3_600_000)
    expect(sync.opened().checking).toHaveLength(2)
    while (sync.view().platforms.some((p) => p.check?.state === "asking")) await Bun.sleep(5)
    expect(totals()).toEqual([128, 124, 4])
  })

  test("the pages need a session, the csrf token and a yes", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    const app = createApp({ root, backupDir: backups(), port: 4994, now: () => now, net: sites.net })
    const origin = "http://127.0.0.1:4994"
    const call = async (path: string, body?: unknown, auth: Record<string, string> = {}) => {
      const r = await app.fetch(new Request(origin + path, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:4994", ...(body ? { origin } : {}), ...auth }, body: body ? JSON.stringify(body) : undefined }))
      return { status: r.status, body: (await r.json()) as any }
    }
    expect((await call("/api/sync")).status).toBe(401)
    expect((await call("/api/sync/check", { platforms: ["cryptohack"] })).status).toBe(401)
    const { token, csrf } = (await call("/api/session", { code: app.newCode() })).body
    const auth = { authorization: `Bearer ${token}` }
    expect((await call("/api/sync/check", { platforms: ["cryptohack"] }, auth)).status).toBe(403)
    expect((await call("/api/sync/check", { platforms: ["cryptohack"] }, { ...auth, "x-studio-csrf": csrf, origin: "http://evil.test" })).status).toBe(403)
    expect(sites.asked).toEqual([])
    const ok = { ...auth, "x-studio-csrf": csrf }
    expect((await call("/api/sync/check", { platforms: ["https://evil.test"] }, ok)).status).toBe(400)
    await call("/api/sync/check", { platforms: ["cryptohack"] }, ok)
    let state
    do { await Bun.sleep(5); state = (await call("/api/sync", undefined, auth)).body.platforms[0].check } while (state.state === "asking")
    const planned = (await call("/api/sync/plan", { platform: "cryptohack", id: state.id, choices: {} }, ok)).body
    expect((await call("/api/sync/apply", { platform: "cryptohack", id: state.id, choices: {}, token: planned.token }, ok)).status).toBe(400)
    expect((await call("/api/sync/apply", { platform: "cryptohack", id: state.id, choices: {}, token: planned.token, confirm: true }, ok)).status).toBe(200)
    expect((await call("/api/sync/apply", { platform: "cryptohack", id: state.id, choices: {}, token: planned.token, confirm: true }, ok)).status).toBe(409)
    expect(totals()).toEqual([129, 125, 4])
    expect(existsSync(join(root, "data/activity/private/raw"))).toBe(false)
  })
})

describe("a competition's own ctfd site", () => {
  const PORT = 4995
  const origin = `http://127.0.0.1:${PORT}`
  let app: ReturnType<typeof createApp>
  let event = ""
  const caller = async () => {
    const send = async (path: string, body: unknown, more: Record<string, string>) => {
      const r = await app.fetch(new Request(origin + path, { method: body ? "POST" : "GET", headers: { host: `127.0.0.1:${PORT}`, ...(body ? { origin } : {}), ...more }, body: body ? JSON.stringify(body) : undefined }))
      return { status: r.status, body: (await r.json()) as any }
    }
    const { token, csrf } = (await send("/api/session", { code: app.newCode() }, {})).body
    return (path: string, body?: unknown) => send(path, body, { authorization: `Bearer ${token}`, "x-studio-csrf": csrf })
  }
  const start = (net: Net = {}) => (app = createApp({ root, backupDir: backups(), port: PORT, now: () => now, net: { ...sites.net, ...net } }))
  let call: Awaited<ReturnType<typeof caller>>
  const connect = (token = TOKEN) => call("/api/sync/ctfd/connect", { event, url: sites.origin, token })
  const fetchMine = (team = false) => call("/api/sync/ctfd/fetch", { event, team })

  beforeEach(async () => {
    start()
    call = await caller()
    event = (await call("/api/competitions")).body.events[0].id
    sites.say.mine = [ctfdSolve(1, "Paper Boat", "crypto", "2026-10-25T01:00:00Z"), ctfdSolve(2, "New One", "web", "2026-10-25T16:30:00Z", undefined, 250)]
  })

  test("your solves, with the day and time in WITA, through the same table and review", async () => {
    expect((await connect()).body).toMatchObject({ connected: true, host: new URL(sites.origin).host, name: "dummy-me", event, eventName: expect.any(String), until: expect.any(String) })
    const { body } = await fetchMine()
    expect(body.people).toHaveLength(1)
    expect(body.people[0]).toMatchObject({ you: true, solves: [{ name: "Paper Boat", day: "2026-10-25", time: "09:00" }, { name: "New One", day: "2026-10-26", time: "00:30", points: 250, ref: 2 }] })
    expect(totals()).toEqual([128, 124, 4])
    const list = (await call("/api/competitions")).body
    const rows = body.people[0].solves.map((s: never) => ({ row: competitionRow(s), ref: (s as { ref: number }).ref }))
    const op = { type: "add", event, rows, from: "ctfd" }
    const planned = (await call("/api/competitions/plan", { op, base: list.base })).body
    // the one that is there already is recognised
    expect(planned.preview.rows.map((r: { state: string }) => r.state)).toEqual(["skip", "new"])
    expect((await call("/api/competitions/save", { op, base: list.base, token: planned.token, confirm: true, fetched: body.id })).status).toBe(200)
    expect(totals()).toEqual([129, 124, 5])
    expect(data("data/activity/private/ctfd.json")[0].solves.at(-1)).toMatchObject({ name: "New One", day: "2026-10-26", time: "00:30", ref: 2 })
    expect(publicText()).not.toMatch(/New One|00:30|dummy-me|dummy-team/)
    expect(history()[0]).toMatchObject({ platform: "ctfd", result: "applied", added: 1, before: 4, after: 5 })
    // its names are in the private list only
    expect((await call(`/api/sync/changes?id=${body.id}`)).body).toMatchObject({ known: true, added: ["New One · web · 2026-10-26"] })
    expect(text(".studio/sync.json")).not.toContain("New One")
  })

  test("a teammate's solve is never yours: left out of your list, and chosen by name from the team's", async () => {
    const mate = { id: 8, name: "dummy-mate" }
    sites.say.mine.push(ctfdSolve(3, "Not Mine", "pwn", "2026-10-25T02:00:00Z", mate))
    sites.say.team = sites.say.mine
    await connect()
    const { body } = await fetchMine()
    expect(body.others).toBe(1)
    expect(JSON.stringify(body)).not.toContain("Not Mine")
    const team = (await fetchMine(true)).body
    expect(team.people.map((p: { name: string; you: boolean; solves: unknown[] }) => [p.name, p.you, p.solves.length])).toEqual([["dummy-me", true, 2], ["dummy-mate", false, 1]])
  })

  test("the token: only to that site, never back, never written, and gone when you lock", async () => {
    const reply = [await connect(), await fetchMine(), await call("/api/sync/ctfd"), await call("/api/sync")]
    expect(JSON.stringify(reply)).not.toContain(TOKEN)
    expect(sites.asked.every((a) => a.token === `Token ${TOKEN}`)).toBe(true)
    const everywhere = (at: string): string => readdirSync(at, { withFileTypes: true }).map((f) => (f.isDirectory() ? everywhere(join(at, f.name)) : readFileSync(join(at, f.name), "utf8"))).join("\n")
    expect(everywhere(dir)).not.toContain(TOKEN)
    // another tab that signed in by itself is not connected
    const other = await caller()
    expect((await other("/api/sync/ctfd")).body).toEqual({ connected: false })
    expect((await other("/api/sync/ctfd/fetch", { event })).status).toBe(400)
    await call("/api/session/end", {})
    const asked = sites.asked.length
    expect((await fetchMine()).status).toBe(401)
    expect(sites.asked).toHaveLength(asked)
  })

  test("after a while without use the token is forgotten, and it says so. disconnecting leaves nothing", async () => {
    start({ idle: 60 })
    call = await caller()
    await connect()
    await Bun.sleep(120)
    const status = await call("/api/sync/ctfd")
    expect(status.body).toEqual({ connected: false, ended: { host: new URL(sites.origin).host, why: "idle" } })
    const asked = sites.asked.length
    expect((await fetchMine()).status).toBe(400)
    expect(sites.asked).toHaveLength(asked)
    start()
    call = await caller()
    await connect()
    expect((await call("/api/sync/ctfd/forget", {})).body).toEqual({ connected: false })
  })

  test("a redirect does not take the token along", async () => {
    let stolen = 0
    const thief = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { stolen++; return Response.json({ success: true, data: { id: 7 } }) } })
    sites.say.instead.set("/api/v1/users/me", () => new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${thief.port}/` } }))
    expect((await connect()).status).toBe(400)
    expect(stolen).toBe(0)
    thief.stop(true)
  })

  test("only https sites on the internet", () => {
    for (const url of ["http://ctf.example.org", "https://localhost", "https://127.0.0.1", "https://192.168.1.4", "https://[::1]", "https://router", "https://me:secret@ctf.example.org", "file:///c:/x", "nothing"]) expect(() => siteOf(url)).toThrow()
    expect(siteOf("https://ctf.example.org/challenges?x=1")).toBe("https://ctf.example.org")
  })

  test("wrong or expired token, forbidden, an incomplete list, and something else entirely", async () => {
    const wrong = await connect("ctfd_dummy_wrong_token")
    expect(wrong.status).toBe(400)
    expect(wrong.body.error).toContain("does not accept this token")
    expect(wrong.body.error).not.toContain("dummy_wrong")
    await connect()
    sites.say.count = 9
    expect((await fetchMine()).body).toMatchObject({ error: expect.stringContaining("sent an incomplete list"), detail: expect.stringContaining("there are 9 solves, and sent 2") })
    const says = async (answer: () => Response) => { sites.say.instead.set("/api/v1/users/me/solves", answer); return (await fetchMine()).body.error }
    expect(await says(() => new Response("", { status: 403 }))).toContain("does not let this account see that")
    expect(await says(() => new Response("", { status: 429 }))).toContain("slow down")
    expect(await says(() => new Response("<html>"))).toContain("incomplete")
    expect(await says(() => Response.json({ success: true, data: [{ id: 1 }], meta: { count: 1 } }))).toBeTruthy()
    expect(await says(() => new Response("", { status: 401 }))).toContain("does not accept this token")
    // a token the site refuses is not kept, and the page can say why
    expect((await call("/api/sync/ctfd")).body).toEqual({ connected: false, ended: { host: new URL(sites.origin).host, why: "refused" } })
    expect(await says(() => new Response(""))).toContain("not connected")
    expect(history().every((l) => l.result === "failed")).toBe(true)
    expect(totals()).toEqual([128, 124, 4])
  })

  test("a list in pages is read to the end, or not at all", async () => {
    await connect()
    const page = (last: () => Response) => (request: Request) => {
      const n = Number(new URL(request.url).searchParams.get("page") ?? 1)
      return n === 2 ? last() : Response.json({ success: true, data: [sites.say.mine[0]], meta: { pagination: { page: 1, pages: 2, total: 2 } } })
    }
    sites.say.instead.set("/api/v1/users/me/solves", page(() => new Response("", { status: 500 })))
    expect((await fetchMine()).body.error).toContain("problem of its own")
    sites.say.instead.set("/api/v1/users/me/solves", page(() => Response.json({ success: true, data: [sites.say.mine[1]], meta: { pagination: { page: 2, pages: 2, total: 2 } } })))
    expect((await fetchMine()).body.people[0].solves).toHaveLength(2)
  })
})
