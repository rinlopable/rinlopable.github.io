import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createApp, startStudio } from "../studio/server/app"
import { createSafeFs } from "../studio/server/safe-fs"
import { createBackup } from "../studio/services/backup"
import { loadDashboard } from "../studio/services/dashboard"

const PORT = 4999
const HOST = `127.0.0.1:${PORT}`
const ORIGIN = `http://${HOST}`
const NOW = new Date("2026-06-15T04:00:00Z")

let root = ""
let outside = ""
let backups = ""

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const json = (path: string, value: unknown) => put(path, JSON.stringify(value))
const md = (title: string, extra: string) =>
  `---\ntitle: ${title}\ncategory: crypto\n${extra}---\n\nbody-secret CTF{flag-secret}\n`

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "studio-root-"))
  outside = mkdtempSync(join(tmpdir(), "studio-outside-"))
  backups = join(outside, "backups")
  writeFileSync(join(outside, "secret.md"), "outside-secret")

  put("drafts/demo-ctf/event.yaml", "name: Demo CTF\n")
  put("drafts/demo-ctf/older/index.md", md("Older Draft", ""))
  put("drafts/demo-ctf/newer/index.md", md("Newer Draft", "draft: true\n"))
  utimesSync(join(root, "drafts/demo-ctf/older/index.md"), new Date("2026-01-01"), new Date("2026-01-01"))
  utimesSync(join(root, "drafts/demo-ctf/newer/index.md"), new Date("2026-02-01"), new Date("2026-02-01"))
  put("src/content/writeups/demo-ctf/event.yaml", "name: Demo CTF\n")
  put("src/content/writeups/demo-ctf/live.md", md("Live One", "date: 2026-03-02\n"))
  put("src/content/writeups/demo-ctf/hidden.md", md("Committed Draft", "draft: true # soon\n"))
  put("src/content/writeups/_template/challenge.md", md("Template", ""))

  json("data/activity/cryptohack.json", [
    { id: "c1", day: "2026-03-01", source: "cryptohack", kind: "solve", count: 1, title: "A", uid: "cryptohack:general/a", origin: "import" },
  ])
  json("data/activity/manual.json", [])
  json("data/activity/ctf-solved.json", [
    { id: "ctf1", day: "2026-03-01", source: "ctf", kind: "solve", count: 1, event: "Demo CTF", category: "crypto", uid: "solve:aaaaaaaaaaaa", origin: "import" },
  ])
  json("data/solved/picoctf.json", { total: 5, categories: [["Cryptography", 5]], difficulty: [["Easy", 5]] })
  json("data/competitions.json", [
    { name: "Demo CTF", total: 2, categories: [["crypto", 2]], solves: [{ uid: "aaaaaaaaaaaa", category: "crypto", day: "2026-03-01" }, { uid: "bbbbbbbbbbbb", category: "crypto" }] },
  ])
  json("data/activity/private/accounts.json", { cryptohack: { username: "private-username" } })
  put(".gitignore", "/drafts/\ndata/activity/private/\n")
  put("src/components/PixelCat.astro", '<style is:global>\n@keyframes rin-blink {}\n</style>\n<script>\nlet petTimer: number | undefined\ndocument.body.classList.add("petted")\n</script>\n')
  put("src/components/CatArt.astro", '---\n---\n<svg viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>\n')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe("safe filesystem", () => {
  test("reads what an operation is allowed to read", () => {
    const fs = createSafeFs(root)
    expect(fs.list("writeups")).toContain("drafts/demo-ctf/newer/index.md")
    expect(fs.read("competitions", "data/competitions.json")).toContain("Demo CTF")
  })

  test("refuses everything else", () => {
    const fs = createSafeFs(root)
    for (const path of [
      "../secret.md",
      "drafts/../data/activity/private/accounts.json",
      "drafts\\..\\..\\secret.md",
      join(outside, "secret.md"),
      "C:/Windows/win.ini",
      "drafts/demo-ctf/older/index.md:stream",
      "drafts/demo-ctf/older/index.md\0.md",
      "drafts/demo-ctf/older/notes.txt",
      "package.json",
    ]) expect(() => fs.read("writeups", path)).toThrow("not allowed")
    expect(() => fs.read("activity", "data/activity/private/accounts.json")).toThrow("not allowed")
    expect(fs.list("activity").join()).not.toContain("private")
  })

  test("does not follow a link out of the project", () => {
    symlinkSync(outside, join(root, "drafts/link"), "junction")
    const fs = createSafeFs(root)
    expect(() => fs.read("writeups", "drafts/link/secret.md")).toThrow("not allowed")
    expect(fs.list("writeups").join()).not.toContain("link/")
    rmSync(join(root, "drafts/link"), { force: true, recursive: false })
  })
})

describe("dashboard data", () => {
  const load = () => loadDashboard({ root, backupDir: backups, now: NOW })

  test("counts from the files, each competition solve once", () => {
    const d = load()
    expect(d.totals).toEqual({ all: 8, practice: 6, competitions: 2 })
    expect(d.practice.map((p) => [p.label, p.total])).toEqual([["cryptohack", 1], ["picoctf", 5]])
    expect(d.competitions).toEqual([{ name: "Demo CTF", total: 2 }])
    expect(d.activity["2026-03-01"]).toBe(2)
    expect(d.warnings).toEqual([])
  })

  test("lists drafts newest first and published apart, titles only", () => {
    const d = load()
    expect(d.drafts.map((w) => w.title)).toEqual(expect.arrayContaining(["Newer Draft", "Older Draft", "Committed Draft"]))
    expect(d.drafts.findIndex((w) => w.title === "Newer Draft")).toBeLessThan(d.drafts.findIndex((w) => w.title === "Older Draft"))
    expect(d.published.map((w) => w.title)).toEqual(["Live One"])
    expect(d.published[0].group).toBe("Demo CTF")
    const sent = JSON.stringify(d)
    for (const secret of ["body-secret", "flag-secret", "private-username", "Template"]) expect(sent).not.toContain(secret)
  })

  test("a broken file is reported, not fatal", () => {
    put("data/solved/htb.json", "{ nope")
    expect(load().warnings.join()).toContain("data/solved/htb.json")
    rmSync(join(root, "data/solved/htb.json"))
  })

  test("says when there is no backup, and what changed since the last", () => {
    expect(load().backup.last).toBeNull()
    createBackup({ root, dir: backups, kind: "manual", now: NOW })
    expect(load().backup).toEqual({ last: NOW.toISOString(), changed: 0 })
  })

  test("a competitions file of the wrong shape is a warning, not a crash", () => {
    // the fixture is shared, so put it back afterwards
    const original = readFileSync(join(root, "data/competitions.json"), "utf8")
    put("data/competitions.json", "[]")
    const { totals } = load()
    put("data/competitions.json", '{"version":1}')
    expect(load().warnings.join()).toContain("competitions.json")
    expect(load().totals).toEqual(totals)
    put("data/competitions.json", original)
  })

  test("a backup folder inside the project is not accepted", () => {
    expect(() => loadDashboard({ root, backupDir: join(root, "backups"), now: NOW })).toThrow("outside")
  })
})

describe("server", () => {
  const app = () => createApp({ root, backupDir: backups, port: PORT, now: () => NOW })
  const request = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    new Request(ORIGIN + path, { ...init, headers: { host: HOST, ...init.headers } })
  const login = (a: ReturnType<typeof app>, code: string, headers: Record<string, string> = { origin: ORIGIN }) =>
    a.fetch(request("/api/session", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ code }) }))
  type App = ReturnType<typeof app>
  type Session = { token: string; csrf: string }
  const signedIn = async (a: App = app()) => {
    const { token, csrf } = (await (await login(a, a.newCode())).json()) as Session
    return { a, token, csrf, auth: { authorization: `Bearer ${token}` } }
  }
  const dashboard = (a: App, headers: Record<string, string>) => a.fetch(request("/api/dashboard", { headers }))

  test("nothing is readable without a session", async () => {
    for (const path of ["/api/dashboard", "/api/session", "/api/art", "/api/backups"]) {
      expect((await app().fetch(request(path))).status).toBe(401)
    }
  })

  test("a login code works once, and nothing is kept in a cookie", async () => {
    const a = app()
    const code = a.newCode()
    const first = await login(a, code)
    expect(first.status).toBe(200)
    expect(first.headers.get("set-cookie")).toBeNull()
    const { token, csrf } = (await first.json()) as Session
    expect(new Set([token, csrf, code]).size).toBe(3)
    expect((await login(a, code)).status).toBe(401)
    expect((await login(a, "wrong")).status).toBe(401)
    // a cookie is not a way in: other servers on this machine would receive it
    expect((await dashboard(a, { cookie: `studio_session_${PORT}=${token}` })).status).toBe(401)
    expect((await dashboard(a, { authorization: "Bearer guess" })).status).toBe(401)
  })

  test("a login code expires, and so does a session", async () => {
    let now = NOW.getTime()
    const a = createApp({ root, backupDir: backups, port: PORT, now: () => new Date(now) })
    const code = a.newCode()
    now += 3 * 60_000
    expect((await login(a, code)).status).toBe(401)

    const hour = 3_600_000
    const idle = await signedIn(a)
    now += 4 * hour + 1
    expect((await dashboard(a, idle.auth)).status).toBe(401)

    const busy = await signedIn(a)
    for (let i = 0; i < 3; i++) {
      now += 3.5 * hour
      expect((await dashboard(a, busy.auth)).status).toBe(200)
    }
    // used all along, still not for ever
    now += 3.5 * hour
    expect((await dashboard(a, busy.auth)).status).toBe(401)
  })

  test("other hosts, origins and sites are turned away", async () => {
    const { a, auth } = await signedIn()
    for (const headers of [
      { host: "evil.test" },
      { host: `localhost:${PORT}` },
      { origin: "http://127.0.0.1:4321" },
      { "sec-fetch-site": "same-site" },
      { "sec-fetch-site": "cross-site" },
    ] as Record<string, string>[]) {
      expect((await dashboard(a, { ...auth, ...headers })).status).toBe(403)
    }
    const code = a.newCode()
    expect((await login(a, code, {})).status).toBe(403)
    expect((await login(a, code, { origin: "http://evil.test" })).status).toBe(403)
  })

  test("changes need the CSRF token too, and locking ends the session", async () => {
    const { a, auth, csrf } = await signedIn()
    const post = (path: string, headers: Record<string, string>) =>
      a.fetch(request(path, { method: "POST", headers: { ...auth, origin: ORIGIN, "content-type": "application/json", ...headers }, body: "{}" }))
    for (const path of ["/api/session/end", "/api/backups", "/api/recovery"]) {
      expect((await post(path, {})).status).toBe(403)
      expect((await post(path, { "x-studio-csrf": "guess" })).status).toBe(403)
      expect((await post(path, { "x-studio-csrf": csrf, origin: "http://127.0.0.1:4321" })).status).toBe(403)
    }
    expect((await post("/api/session/end", { "x-studio-csrf": csrf })).status).toBe(200)
    expect((await dashboard(a, auth)).status).toBe(401)
  })

  test("backs up, previews and restores only with confirmation", async () => {
    const { a, auth, csrf } = await signedIn()
    const send = (path: string, body?: unknown) =>
      a.fetch(request(path, body === undefined ? { headers: auth } : {
        method: "POST", headers: { ...auth, origin: ORIGIN, "content-type": "application/json", "x-studio-csrf": csrf }, body: JSON.stringify(body),
      }))
    const made = (await (await send("/api/backups", {})).json()) as { id: string; count: number }
    expect(made.count).toBeGreaterThan(3)
    const target = join(root, "drafts/demo-ctf/older/index.md")
    const original = readFileSync(target, "utf8")
    writeFileSync(target, "edited")
    const plan = (await (await send(`/api/backups/${made.id}`)).json()) as { replace: string[]; token: string }
    expect(plan.replace).toEqual(["drafts/demo-ctf/older/index.md"])
    expect(JSON.stringify(plan)).not.toContain("private-username")
    expect((await send(`/api/backups/${made.id}/restore`, { token: plan.token })).status).toBe(400)
    expect((await send(`/api/backups/${made.id}/restore`, { token: "stale", confirm: true })).status).toBe(409)
    expect(readFileSync(target, "utf8")).toBe("edited")
    expect((await send(`/api/backups/${made.id}/restore`, { token: plan.token, confirm: true })).status).toBe(200)
    expect(readFileSync(target, "utf8")).toBe(original)
    expect(existsSync(join(root, ".studio/journal/restore.json"))).toBe(false)
  })

  test("serves the site's own cat, taken from the homepage mascot", async () => {
    const a = app()
    const css = await (await a.fetch(request("/cat.css"))).text()
    const script = await (await a.fetch(request("/cat.js"))).text()
    expect(css).toContain("rin-blink")
    expect(script).toContain("petted")
    expect(script).not.toContain(": number | undefined")
  })

  test("serves only its own files, with strict headers", async () => {
    const a = app()
    const page = await a.fetch(request("/"))
    expect(page.status).toBe(200)
    const policy = page.headers.get("content-security-policy")!
    for (const rule of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'"]) expect(policy).toContain(rule)
    expect(policy).not.toContain("unsafe")
    expect(page.headers.get("cache-control")).toBe("no-store")
    for (const path of ["/../package.json", "/%2e%2e/package.json", "/data/competitions.json", "/server/app.ts", "/app.js/..%2f..%2fpackage.json"]) {
      expect((await a.fetch(request(path))).status).not.toBe(200)
    }
  })

  test("nothing in the website imports studio", () => {
    const src = join(import.meta.dir, "../src")
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(astro|ts|js)$/.test(f))
    expect(files.filter((f) => /from\s+["'][^"']*studio\//.test(readFileSync(join(src, f), "utf8")))).toEqual([])
  })

  test("reading the dashboard changes nothing on disk", async () => {
    const snapshot = () =>
      (readdirSync(root, { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name))
        .sort()
        .map((f) => f + createHash("sha256").update(readFileSync(f)).digest("hex"))
    const before = snapshot()
    const { a, auth } = await signedIn()
    for (const path of ["/api/dashboard", "/api/art", "/api/backups"]) {
      expect((await a.fetch(request(path, { headers: auth }))).status).toBe(200)
    }
    expect(snapshot()).toEqual(before)
  })

  test("listens on loopback only", async () => {
    const studio = startStudio({ root, backupDir: backups, port: 0 })
    expect(studio.server.hostname).toBe("127.0.0.1")
    expect(studio.link()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#code=[\w-]{20,}$/)
    expect((await fetch(studio.url)).status).toBe(200)
    studio.server.stop(true)
  })
})
