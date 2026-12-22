/* Settings, on made-up projects with made-up accounts. No real configuration is opened, no real site is asked. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { dayIn } from "../src/lib/activity"
import { TIME_ZONE, useTimeZone, zoneLabel } from "../src/lib/time"
import { formatDate } from "../src/lib/utils"
import { createApp } from "../studio/server/app"
import { monthDays, yearDays } from "../studio/services/calendar/view"
import { SCHEMA, SECTIONS } from "../studio/services/settings/preferences"
import { accounts, hack, platforms, pwn, savedHacks, savedPwns, USER } from "./fixtures/platforms"

const SETTINGS = ".studio/settings.json"
const ACCOUNTS = "data/activity/private/accounts.json"
const PICO = "data/activity/picoctf.json"
let now = new Date("2026-11-05T04:00:00Z")
let dir = ""
let root = ""
let sites: ReturnType<typeof platforms>
let app: ReturnType<typeof createApp>
let auth: Record<string, string> = {}
const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const data = (path: string) => JSON.parse(text(path))
const tree = (at = ""): Record<string, string> => Object.fromEntries(readdirSync(join(root, at), { withFileTypes: true }).flatMap((f) => {
  const path = at ? `${at}/${f.name}` : f.name
  return path === ".studio" ? [] : f.isDirectory() ? Object.entries(tree(path)) : [[path, text(path)]]
}))

async function call(path: string, body?: unknown, headers = auth) {
  const r = await app.fetch(new Request(`http://127.0.0.1:4993/api/${path}`, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:4993", ...(body ? { origin: "http://127.0.0.1:4993" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }))
  return { status: r.status, body: (await r.json()) as any }
}
/** studio from the start, like after a restart */
async function restart() {
  app = createApp({ root, backupDir: join(dir, "backups"), port: 4993, now: () => now, net: sites.net })
  const { token, csrf } = (await call("session", { code: app.newCode() }, {})).body
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
}
const start = async () => (await call("settings/start")).body
const prefs = async (section: string, values: unknown, hash?: string | null) => call("settings/prefs", { section, values, hash: hash === undefined ? (await start()).hash : hash })
const plan = async (op: unknown) => call("settings/plan", { op, base: (await call("settings")).body.base })
async function save(op: unknown) {
  const { base } = (await call("settings")).body
  const planned = await call("settings/plan", { op, base })
  expect(planned.body.preview?.errors ?? planned.body).toEqual([])
  return call("settings/save", { op, base, token: planned.body.token, confirm: true })
}
const account = (more: object = {}) => ({ type: "account", platform: "cryptohack", username: USER, enabled: true, showNames: true, ...more })
const problem = async (id: string) => (await call("sync")).body.platforms.find((p: any) => p.id === id).problem

beforeEach(async () => {
  now = new Date("2026-11-05T04:00:00Z")
  sites = platforms()
  dir = mkdtempSync(join(tmpdir(), "studio-settings-"))
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/activity/cryptohack.json", savedHacks(Array.from({ length: 11 }, (_, n) => hack(n))))
  // 17:30 utc: already tomorrow in Makassar and in Jakarta, still today in London
  const { entries, ledger } = savedPwns([pwn(0, "2026-03-02T17:30:00Z"), pwn(1, "2026-03-02T16:30:00Z")])
  put("data/activity/pwncollege.json", entries)
  put("data/activity/private/pwncollege-ledger.json", ledger)
  put(ACCOUNTS, accounts)
  put(PICO, ["2026-02-01", "2026-02-02"].map((day, n) => ({ id: `picoctf:${day}`, day, source: "picoctf", kind: "solve", count: n + 2, total: true, origin: "import" })))
  await restart()
})
afterEach(() => {
  useTimeZone()
  sites.stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe("preferences", () => {
  test("without a file everything is the default, and looking writes nothing", async () => {
    expect(await start()).toMatchObject({ hash: null, wrong: [], prefs: { general: { startPage: "dashboard", weekStart: "sunday" }, editor: { fontSize: 14, lineHeight: 1.75, wrap: true, spellcheck: false, autosave: 1.2 }, media: { format: "", clean: false }, privacy: { practicePublic: false, checklist: [], lockMinutes: 240 } }, site: { zone: "Asia/Makassar", label: "WITA", changed: false } })
    await call("settings")
    await call("settings/about")
    expect(existsSync(join(root, SETTINGS))).toBe(false)
  })

  test("what you save is there after a restart, and only what differs is stored", async () => {
    const before = tree()
    expect((await prefs("editor", { fontSize: 17, wrap: true })).status).toBe(200)
    await prefs("general", { weekStart: "monday", displayZone: "Asia/Jakarta" })
    expect(data(SETTINGS)).toEqual({ editor: { fontSize: 17 }, general: { weekStart: "monday", displayZone: "Asia/Jakarta" } })
    await restart()
    expect((await start()).prefs).toMatchObject({ editor: { fontSize: 17 }, general: { weekStart: "monday", displayZone: "Asia/Jakarta" } })
    // none of it is a record, or on the website
    expect(tree()).toEqual(before)
  })

  test("what studio does not know stays in the file, also in a reset", async () => {
    put(SETTINGS, { aliases: ["dummy name"], importerDir: "somewhere", later: { x: 1 }, editor: { fontSize: 20, zoom: 3 } })
    await prefs("editor", { spellcheck: true })
    expect(data(SETTINGS)).toEqual({ aliases: ["dummy name"], importerDir: "somewhere", later: { x: 1 }, editor: { fontSize: 20, zoom: 3, spellcheck: true } })
    const reset = await call("settings/reset", { section: "editor", hash: (await start()).hash })
    expect(reset.body.prefs.editor.fontSize).toBe(14)
    expect(data(SETTINGS)).toEqual({ aliases: ["dummy name"], importerDir: "somewhere", later: { x: 1 }, editor: { zoom: 3 } })
    await call("settings/undo", { version: reset.body.undo, hash: (await start()).hash })
    expect((await start()).prefs.editor).toMatchObject({ fontSize: 20, spellcheck: true })
  })

  test("values that make no sense are refused, and nothing is written", async () => {
    for (const [section, values] of [["editor", { fontSize: 99 }], ["editor", { fontSize: "14" }], ["editor", { nope: 1 }], ["editor", { toString: 1 }], ["general", { displayZone: "Mars/Base" }], ["general", { displayZone: "+07:00" }], ["privacy", { lockMinutes: 0 }], ["privacy", { checklist: [""] }], ["media", { quality: 5 }], ["secrets", { token: "x" }], ["constructor", {}]] as [string, Record<string, unknown>][]) {
      expect({ values, status: (await prefs(section, values)).status }).toEqual({ values, status: 400 })
    }
    expect(existsSync(join(root, SETTINGS))).toBe(false)
  })

  test("a value broken by hand counts as the default, is named, and stays until you save", async () => {
    put(SETTINGS, { editor: { fontSize: "huge", spellcheck: true }, privacy: { lockMinutes: 1e9 } })
    const now = await start()
    expect(now.prefs).toMatchObject({ editor: { fontSize: 14, spellcheck: true }, privacy: { lockMinutes: 240 } })
    expect(now.wrong).toHaveLength(2)
    expect(data(SETTINGS).editor.fontSize).toBe("huge")
  })

  test("two tabs: the second is told, and the first one's choice stays", async () => {
    const { hash } = await start()
    expect((await prefs("editor", { fontSize: 16 }, hash)).status).toBe(200)
    expect((await prefs("editor", { fontSize: 12 }, hash)).status).toBe(409)
    expect(data(SETTINGS).editor.fontSize).toBe(16)
    // the same for what is reviewed first
    const { base } = (await call("settings")).body
    const op = account({ showNames: false })
    const { token } = (await call("settings/plan", { op, base })).body
    put(ACCOUNTS, { ...accounts, cryptohack: { ...accounts.cryptohack, enabled: false } })
    expect((await call("settings/save", { op, base, token, confirm: true })).status).toBe(409)
    expect(data(ACCOUNTS).cryptohack.enabled).toBe(false)
  })

  test("a damaged file: studio still opens, touches nothing, and you choose what to go on with", async () => {
    await prefs("editor", { fontSize: 16 })
    await prefs("editor", { fontSize: 18 })
    const broken = '{"editor": {"fontSize": 18'
    put(SETTINGS, broken)
    await restart()
    expect(await start()).toMatchObject({ prefs: { editor: { fontSize: 14 } }, problem: expect.stringContaining("damaged") })
    expect((await call("dashboard")).body.warnings).toContainEqual(expect.stringContaining("damaged"))
    expect((await call("import")).status).toBe(200)
    expect((await prefs("editor", { fontSize: 12 })).status).toBe(400)
    expect(text(SETTINGS)).toBe(broken)
    const fixed = await call("settings/repair", { how: "earlier" })
    expect(fixed.body.prefs.editor.fontSize).toBe(16)
    expect(text(fixed.body.aside)).toBe(broken)
    put(SETTINGS, "[]")
    expect((await call("settings/repair", { how: "fresh" })).body).toMatchObject({ hash: expect.any(String), prefs: { editor: { fontSize: 14 } } })
    expect((await call("settings/repair", { how: "fresh" })).status).toBe(400)
  })

  test("a file along to another computer: only choices, never anything of yours", async () => {
    put(SETTINGS, { aliases: ["secret alias"], backupDir: join(dir, "backups"), importerDir: "C:/somewhere/private", editor: { fontSize: 18, template: "MY TEMPLATE" }, privacy: { checklist: ["ask dummy-friend"] } })
    const file = JSON.stringify((await call("settings/export")).body)
    expect(file).not.toMatch(new RegExp(`${USER}|alias|somewhere|backups|TEMPLATE|dummy-friend|dojo-one|recordsOf`))
    await call("settings/reset", { section: "editor", hash: (await start()).hash })
    const looked = (await call("settings/import/plan", { text: file })).body
    expect(looked.changes).toEqual([{ section: "editor", key: "fontSize", before: 14, after: 18 }])
    const { hash } = await start()
    expect((await call("settings/import", { text: file, hash })).status).toBe(400)
    expect((await call("settings/import", { text: file, hash, confirm: true })).body.prefs.editor.fontSize).toBe(18)
    expect(data(SETTINGS)).toMatchObject({ aliases: ["secret alias"], importerDir: "C:/somewhere/private", privacy: { checklist: ["ask dummy-friend"] } })
  })

  test("a strange file is refused, and what does not belong in it is left out by name", async () => {
    for (const text of ["{", "[]", "{}", '{"what":"rinverse studio preferences","version":2}', `"${"x".repeat(70_000)}"`]) expect((await call("settings/import/plan", { text })).status).toBe(400)
    const text = JSON.stringify({ what: "rinverse studio preferences", version: 1, importerDir: "C:/evil", editor: { fontSize: 900, wrap: false, template: "theirs" }, accounts: { x: 1 } })
    const { changes, ignored } = (await call("settings/import/plan", { text })).body
    expect(changes).toEqual([{ section: "editor", key: "wrap", before: true, after: false }])
    expect(ignored.sort()).toEqual(["accounts", "editor.fontSize", "editor.template", "importerDir"])
  })

  test("the page needs a session, the csrf token and the right origin", async () => {
    expect((await call("settings", undefined, {})).status).toBe(401)
    expect((await call("settings/prefs", { section: "editor", values: {}, hash: null }, { authorization: auth.authorization })).status).toBe(403)
    expect((await call("settings/prefs", { section: "editor", values: {}, hash: null }, { ...auth, origin: "http://evil.test" })).status).toBe(403)
  })

  test("the lock you chose counts on the server too", async () => {
    await prefs("privacy", { lockMinutes: 15 })
    now = new Date(now.getTime() + 14 * 60_000)
    expect((await call("session")).status).toBe(200)
    now = new Date(now.getTime() + 16 * 60_000)
    expect((await call("session")).status).toBe(401)
  })

  test("a new writeup takes your template, is always a draft, and the others stay", async () => {
    put("drafts/demo/old.md", "---\ntitle: Old\ncategory: web\ndraft: true\n---\n\nold words\n")
    await prefs("editor", { template: "## challenge\n\n## solution\n" })
    const { id } = (await call("writeups", { title: "New One", category: "web", eventName: "Demo" })).body
    const made = Object.entries(tree()).find(([path]) => path.includes("new-one"))!
    expect({ id, text: made[1] }).toEqual({ id: "demo/new-one", text: expect.stringMatching(/draft: true[\s\S]*---\n\n## challenge\n\n## solution\n$/) })
    expect(text("drafts/demo/old.md")).toContain("old words")
  })

  test("no setting could hold a secret, and every default is allowed", () => {
    for (const section of SECTIONS) for (const [key, rule] of Object.entries(SCHEMA[section])) {
      expect(key).not.toMatch(/token|password|cookie|secret|username/i)
      expect(rule.ok(rule.default)).toBe(true)
    }
  })
})

describe("the time zone solves are counted in", () => {
  test("you see what changes first, no saved day moves, and the way back works", async () => {
    // 23:30 in Jakarta is 00:30 in Makassar
    now = new Date("2026-11-05T16:30:00Z")
    await restart()
    put("data/activity/private/ctfd.json", [{ name: "Demo CTF", showNames: false, solves: [{ uid: "a".repeat(12), name: "Late", category: "web", day: "2026-11-06", time: "00:30" }] }])
    const before = tree()
    const planned = (await plan({ type: "zone", zone: "Asia/Jakarta" })).body
    expect(tree()).toEqual(before)
    expect(planned.preview.warnings.join("\n")).toContain("“today” is 2026-11-05 there, and 2026-11-06 now")
    expect(planned.preview.warnings.join("\n")).toContain("1 record dated after 2026-11-05")
    expect(planned.preview.changed[1]).toEqual({ before: "a new day starts at 16:00 utc", after: "17:00 utc" })
    expect(planned.preview.infos.join("\n")).toContain("1 saved clock time stays as written")
    expect(planned.preview.infos.join("\n")).toMatch(/1 pwn\.college solve would be on another day/)
    expect(planned.preview.files).toEqual([{ path: "data/site.json", change: "add", public: true }])
    const done = await save({ type: "zone", zone: "Asia/Jakarta" })
    expect(data("data/site.json")).toEqual({ timeZone: "Asia/Jakarta", earlier: ["Asia/Makassar"] })
    expect({ TIME_ZONE, today: dayIn(now), label: zoneLabel() }).toEqual({ TIME_ZONE: "Asia/Jakarta", today: "2026-11-05", label: "WIB" })
    const { "data/site.json": _, ...rest } = tree()
    expect(rest).toEqual(before)
    await restart()
    expect((await start()).site).toMatchObject({ zone: "Asia/Jakarta", label: "WIB", changed: true })
    await save({ type: "restore", files: done.body.undo })
    expect(tree()).toEqual(before)
    expect(TIME_ZONE).toBe("Asia/Makassar")
  })

  test("a sync after the change keeps the days it has, and counts new ones in the new zone", async () => {
    sites.say.pwns = [pwn(0, "2026-03-02T17:30:00Z"), pwn(1, "2026-03-02T16:30:00Z")]
    const days = () => data("data/activity/pwncollege.json").map((e: any) => e.day).sort()
    expect(days()).toEqual(["2026-03-03", "2026-03-03"])
    await save({ type: "zone", zone: "Asia/Jakarta" })
    sites.say.pwns.push(pwn(2, "2026-03-04T16:30:00Z"))
    await call("sync/check", { platforms: ["pwncollege"] })
    let check
    do { await Bun.sleep(5); check = (await call("sync")).body.platforms.find((p: any) => p.id === "pwncollege").check } while (check.state === "asking")
    const { token } = (await call("sync/plan", { platform: "pwncollege", id: check.id, choices: {} })).body
    expect((await call("sync/apply", { platform: "pwncollege", id: check.id, choices: {}, token, confirm: true })).status).toBe(200)
    expect(days()).toEqual(["2026-03-03", "2026-03-03", "2026-03-04"])
  })

  test("a date without a time is that day in every zone", () => {
    const day = new Date("2026-03-09")
    for (const zone of ["Asia/Makassar", "Asia/Jakarta", "America/Los_Angeles", "Pacific/Kiritimati", "UTC"]) {
      useTimeZone(zone)
      expect(formatDate(day)).toMatch(/9/)
      expect(formatDate(day)).not.toMatch(/8|10/)
    }
  })

  test("no such zone, and a damaged file: refused or said, never guessed", async () => {
    expect((await plan({ type: "zone", zone: "Mars/Base" })).status).toBe(400)
    put("data/site.json", '{"timeZone":"Mars/Base"}')
    expect((await start()).site).toMatchObject({ zone: "Asia/Makassar", problem: expect.stringContaining("damaged") })
    await save({ type: "zone", zone: "Asia/Makassar" })
    expect((await start()).site.problem).toBeUndefined()
  })

  test("weeks can start on monday, and hold the same days", () => {
    expect(monthDays("2026-11-05")[0]).toBe("2026-11-01")
    expect(monthDays("2026-11-05", 1)[0]).toBe("2026-10-26")
    for (const day of ["2026-03-10", "2026-06-10", "2028-02-10", "2026-02-10"]) for (const first of [0, 1]) {
      const days = monthDays(day, first)
      expect(days.length % 7).toBe(0)
      expect(new Date(days[0]).getUTCDay()).toBe(first)
      expect(days.length).toBeLessThanOrEqual(42)
    }
    expect([yearDays(2026).offset, yearDays(2026, 1).offset, yearDays(2023, 1).offset]).toEqual([4, 3, 6])
  })
})

describe("connections", () => {
  test("the same file as the terminal, and what studio does not know in it stays", async () => {
    put(ACCOUNTS, { ...accounts, cryptohack: { ...accounts.cryptohack, note: "mine" }, picoctf: { username: "x", enabled: false } })
    await save(account({ showNames: false }))
    expect(data(ACCOUNTS)).toEqual({ ...accounts, cryptohack: { username: USER, enabled: true, showNames: false, note: "mine" }, picoctf: { username: "x", enabled: false } })
    expect(sites.asked).toEqual([])
  })

  test("another username asks whose solves you have. two accounts never end up in one list", async () => {
    const solves = text("data/activity/cryptohack.json")
    expect((await plan(account({ username: "other-player" }))).body.preview.errors[0]).toContain("11 saved solves came from another username")
    await save(account({ username: "other-player", owner: "other" }))
    expect(data(ACCOUNTS).cryptohack).toEqual({ username: "other-player", enabled: false, showNames: true, recordsOf: expect.stringMatching(/^[0-9a-f]{16}$/) })
    expect(text(ACCOUNTS).match(new RegExp(USER, "g"))).toHaveLength(1)
    expect(text("data/activity/cryptohack.json")).toBe(solves)
    // also when someone turns it on by hand
    const by = data(ACCOUNTS)
    put(ACCOUNTS, { ...by, cryptohack: { ...by.cryptohack, enabled: true } })
    expect(await problem("cryptohack")).toContain("another account")
    expect((await call("sync/check", { platforms: ["cryptohack"] })).status).toBe(400)
    expect(sites.asked).toEqual([])
    // the first one is back: no question, no mark
    await save(account())
    expect(data(ACCOUNTS).cryptohack).toEqual({ username: USER, enabled: true, showNames: true })
    expect(await problem("cryptohack")).toBeUndefined()
  })

  test("the same account under a new name goes on", async () => {
    await save(account({ username: "renamed-player", owner: "same" }))
    expect(data(ACCOUNTS).cryptohack).toEqual({ username: "renamed-player", enabled: true, showNames: true })
    // only capitals: that is no other account
    expect((await plan(account({ username: "Renamed-Player" }))).body.preview.errors).toEqual([])
  })

  test("a check from before a change of username is not used", async () => {
    sites.say.hacks.push(hack("New A", "04 Nov 2026"))
    await call("sync/check", { platforms: ["cryptohack"] })
    let check
    do { await Bun.sleep(5); check = (await call("sync")).body.platforms[0].check } while (check.state === "asking")
    await save(account({ username: "renamed-player", owner: "same" }))
    expect((await call("sync/plan", { platform: "cryptohack", id: check.id, choices: {} })).status).toBe(409)
  })

  test("forgetting keeps every solve, and still knows they were someone's", async () => {
    const before = tree()
    await save({ type: "forget", platform: "cryptohack" })
    const after = tree()
    expect(Object.keys(after).filter((p) => after[p] !== before[p])).toEqual([ACCOUNTS])
    expect(data(ACCOUNTS).cryptohack).toEqual({ username: "", enabled: false, recordsOf: expect.any(String) })
    expect((await plan(account({ username: "other-player" }))).body.preview.errors).toHaveLength(1)
    expect((await plan(account())).body.preview.errors).toEqual([])
  })

  test("only something like a username gets in, and no address of your own", async () => {
    for (const more of [{ username: "" }, { username: "a/../b" }, { username: "x".repeat(65) }, { username: "https://evil.test" }, { username: "a=b;c" }, { platform: "tryhackme" }, { platform: "https://evil.test" }]) expect((await plan(account(more))).status).toBe(400)
    expect((await plan({ ...account(), platform: "pwncollege", dojos: ["https://evil.test/x"] })).status).toBe(400)
    await save({ ...account(), platform: "pwncollege", dojos: ["https://pwn.college/dojo-two/", "dojo-one", "dojo-one"] })
    expect(data(ACCOUNTS).pwncollege.dojos).toEqual(["dojo-two", "dojo-one"])
  })

  test("a test asks once, and leaves nothing behind", async () => {
    const before = tree()
    sites.say.instead.set("/user/", () => Response.json({ username: "someone-new", solved_challenges: Array.from({ length: 11 }, (_, n) => hack(n)) }))
    expect((await call("settings/test", { platform: "cryptohack", username: "someone-new" })).body).toMatchObject({ ok: true, solves: 11 })
    expect(sites.asked.map((a) => a.path)).toEqual(["/user/someone-new/"])
    sites.say.instead.set("/user/", () => new Response("", { status: 404 }))
    expect((await call("settings/test", { platform: "cryptohack", username: "nobody" })).body).toMatchObject({ ok: false, error: expect.stringContaining("does not know") })
    expect(tree()).toEqual(before)
    expect((await call("sync")).body).toMatchObject({ history: [] })
  })

  test("verified only after an answer for this username. another one starts unverified", async () => {
    const hackers = async () => (await call("settings")).body.connections.accounts.cryptohack
    expect(await hackers()).toMatchObject({ username: "dummy-player" })
    expect((await hackers()).verified).toBeUndefined()
    sites.say.instead.set("/user/", () => Response.json({ username: "dummy-player", solved_challenges: [hack(1)] }))
    await call("settings/test", { platform: "cryptohack", username: "dummy-player" })
    expect((await hackers()).verified).toBeString()
    sites.say.instead.set("/user/", () => new Response("", { status: 404 }))
    await call("settings/test", { platform: "cryptohack", username: "nobody" })
    expect((await hackers()).failed).toBeUndefined()
    await call("settings/test", { platform: "cryptohack", username: "dummy-player" })
    expect((await hackers()).failed).toMatchObject({ error: expect.stringContaining("does not know") })
    writeFileSync(join(root, "data/activity/private/accounts.json"), JSON.stringify({ cryptohack: { username: "someone-else", enabled: true } }))
    expect((await hackers()).verified).toBeUndefined()
    expect((await hackers()).failed).toBeUndefined()
  })
})

describe("picoctf's daily numbers", () => {
  const op = (text: unknown, more = {}) => ({ type: "picoctf", text: typeof text === "string" ? text : JSON.stringify(text), ...more })
  const days = () => Object.fromEntries(data(PICO).map((e: any) => [e.day, e.count]))

  test("new and higher days are taken over, once. the terminal's file says the same", async () => {
    const file = { "2026-02-01": 2, "2026-02-02": 5, "2026-03-01": 4, "2027-01-01": 9, "2026-03-02": 0 }
    const { preview } = (await plan(op(file))).body
    expect(preview.added).toEqual(["2026-03-01: 4 solves"])
    expect(preview.changed).toEqual([{ before: "2026-02-02: 3", after: "5" }])
    expect(preview.warnings).toContain("1 day after today is left out")
    const done = await save(op(file))
    expect(days()).toEqual({ "2026-02-01": 2, "2026-02-02": 5, "2026-03-01": 4 })
    expect(data("data/activity/private/exports/picoctf.json")).toEqual({ "2026-02-01": 2, "2026-02-02": 5, "2026-03-01": 4 })
    expect((await plan(op(file))).body.empty).toBe(true)
    await save({ type: "restore", files: done.body.undo })
    expect(days()).toEqual({ "2026-02-01": 2, "2026-02-02": 3 })
    expect(existsSync(join(root, "data/activity/private/exports/picoctf.json"))).toBe(false)
  })

  test("a lower number stays yours, unless you say so", async () => {
    const file = { "2026-02-02": 1 }
    const kept = (await plan(op(file))).body
    expect(kept.empty).toBe(true)
    expect(kept.preview.warnings[0]).toContain("lower number")
    await save(op(file, { lower: "take" }))
    expect(days()).toEqual({ "2026-02-01": 2, "2026-02-02": 1 })
  })

  test("a file that is something else is refused in words", async () => {
    for (const text of ["", "{", "[]", "{}", "<html>", '{"username":"x"}', '{"1999-01-01":3}', '{"2026-02-01":-3}', '{"2026-02-31":3}', "x".repeat(600_000)]) {
      const r = await plan(op(text))
      expect({ text: text.slice(0, 30), status: r.status, said: typeof r.body.error }).toEqual({ text: text.slice(0, 30), status: 400, said: "string" })
    }
  })
})

describe("names of a competition", () => {
  test("public only after a review that lists every one of them", async () => {
    const solves = ["Paper Boat", "Tin Drum"].map((name, n) => ({ uid: "ab"[n].repeat(12), name, category: "crypto", day: "2026-10-25" }))
    put("data/activity/private/ctfd.json", [{ name: "Demo CTF 2026", showNames: false, solves }])
    put("data/competitions.json", [{ name: "Demo CTF 2026", total: 2, categories: [["crypto", 2]], solves: solves.map(({ uid, category, day }) => ({ uid, category, day })) }])
    const { base, events } = (await call("competitions")).body
    const op = { type: "names", event: events[0].id, show: true }
    const { preview, token } = (await call("competitions/plan", { op, base })).body
    expect(preview.links).toEqual(["becomes public: Paper Boat", "becomes public: Tin Drum"])
    expect(preview.totals.all[0]).toBe(preview.totals.all[1])
    expect(text("data/competitions.json")).not.toContain("Paper Boat")
    expect((await call("competitions/save", { op, base, token, confirm: true })).status).toBe(200)
    expect(text("data/competitions.json")).toContain("Paper Boat")
  })
})

describe("looking after things", () => {
  test("a look says what it found, keeps when it was, and changes no record", async () => {
    expect((await call("settings/about")).body.health).toBeNull()
    await call("backups", {})
    const before = tree()
    const good = (await call("settings/check", {})).body
    expect(good.findings.flatMap((f: any) => f.problems)).toEqual([])
    put("data/activity/manual.json", "[{")
    put("drafts/demo/no-title.md", "---\ndraft: true\n---\n")
    const bad = (await call("settings/check", {})).body.findings.flatMap((f: any) => f.problems).join("\n")
    expect(bad).toContain("data/activity/manual.json")
    expect(bad).toContain("drafts/demo/no-title.md")
    rmSync(join(root, "data/activity/manual.json"))
    rmSync(join(root, "drafts"), { recursive: true })
    expect(tree()).toEqual(before)
    await restart()
    expect((await call("settings")).body.health.at).toBe(now.toISOString())
  })

  test("another backup folder counts from the next start, and is never inside the project", async () => {
    const { hash } = await start()
    expect((await call("settings/folder", { dir: join(root, "public"), hash })).status).toBe(400)
    expect((await call("settings/folder", { dir: join(dir, "elsewhere"), hash })).status).toBe(200)
    expect((await call("settings")).body.backup).toMatchObject({ dir: join(dir, "backups"), next: join(dir, "elsewhere") })
  })

  test("a backup brings accounts and time zone back, and studio counts with them at once", async () => {
    const { id } = (await call("backups", {})).body
    await save({ type: "zone", zone: "Asia/Jakarta" })
    await save({ type: "forget", platform: "cryptohack" })
    await call("backups", {})
    const { backups } = (await call("backups")).body
    const newest = backups.find((b: any) => b.kind === "manual")
    put("data/site.json", { timeZone: "UTC" })
    const { token } = (await call(`backups/${newest.id}`)).body
    expect((await call(`backups/${newest.id}/restore`, { token, confirm: true })).status).toBe(200)
    expect((await start()).site.zone).toBe("Asia/Jakarta")
    const first = (await call(`backups/${id}`)).body
    await call(`backups/${id}/restore`, { token: first.token, confirm: true })
    expect(data(ACCOUNTS)).toEqual(accounts)
  })
})

describe("the terminal", () => {
  const run = async (script: string, args: string[], input: string[] = []) => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, `../scripts/${script}.ts`), ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, ACTIVITY_DIR: join(root, "data/activity"), ACTIVITY_CRYPTOHACK_URL: sites.net.bases.cryptohack, ACTIVITY_PWNCOLLEGE_URL: sites.net.bases.pwncollege } })
    for (const line of input) p.stdin.write(`${line}\n`)
    p.stdin.end()
    return (await new Response(p.stdout).text()) + (await new Response(p.stderr).text())
  }

  test("reads what settings wrote, and does not mix accounts either", async () => {
    await save(account({ showNames: false }))
    expect(await run("sync", ["cryptohack"], ["n"])).not.toContain("another account")
    expect(sites.asked.some((a) => a.path === `/user/${USER}/`)).toBe(true)
    await save(account({ username: "other-player", owner: "other" }))
    put(ACCOUNTS, { ...data(ACCOUNTS), cryptohack: { ...data(ACCOUNTS).cryptohack, enabled: true } })
    sites.asked.length = 0
    expect(await run("sync", ["cryptohack"])).toContain("belong to another account")
    expect(sites.asked).toEqual([])
  })

  test("setup asks the same question when the username changes", async () => {
    expect(await run("setup", ["cryptohack"], ["other-player", "n", "y"])).toContain("kept apart")
    expect(data(ACCOUNTS).cryptohack).toMatchObject({ username: "other-player", enabled: false, recordsOf: expect.any(String) })
    // clearing the name does not lose whose they are
    await run("setup", ["cryptohack"], ["-", "y"])
    expect(data(ACCOUNTS).cryptohack).toMatchObject({ username: "", enabled: false, recordsOf: expect.any(String) })
  })
})
