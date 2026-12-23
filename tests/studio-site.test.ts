/* The site page and projects, on a made-up project in a temporary folder. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { publicCategory, publicStats } from "../src/lib/public-stats"
import { check, isHref, type Content } from "../src/lib/site-schema"
import { versionOf } from "../src/lib/site-version"
import { createApp } from "../studio/server/app"
import { merge } from "../studio/services/site/content"
import { assemble, createPreviews } from "../studio/services/site/preview"
import { calendarProject, NOW } from "./fixtures/calendar"
import { makeTemp, removeTemp } from "../studio/services/temp"
import { createProject } from "../studio/services/site/projects"
import { groupFor } from "../studio/services/statistics/engine"
import { CATEGORIES } from "../src/lib/categories"

const REPO = join(import.meta.dirname, "..")
const FILE = "data/site-content.json"
const original = JSON.parse(readFileSync(join(REPO, FILE), "utf8")) as Content
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64")

let dir = ""
let root = ""
let builds = true
let online: string | undefined
let call: (path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; body: any }>

const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" || content instanceof Buffer ? content : JSON.stringify(content, null, 2))
}
const read = (path: string) => readFileSync(join(root, path), "utf8")
const has = (path: string) => existsSync(join(root, path))

beforeEach(async () => {
  dir = makeTemp("rin-site-")
  root = join(dir, "site")
  builds = true
  online = undefined
  calendarProject(put)
  put(FILE, readFileSync(join(REPO, FILE), "utf8"))
  const app = createApp({
    root, backupDir: join(dir, "backups"), port: 4000, now: () => NOW,
    build: async () => ({ ok: builds, log: builds ? "built" : "Error: made-up build failure" }),
    net: { get: async () => new Response(JSON.stringify({ content: online })) },
  })
  const at = "http://127.0.0.1:4000"
  const fetch_ = (path: string, init: RequestInit & { headers?: Record<string, string> }) => app.fetch(new Request(`${at}${path}`, { ...init, headers: { host: "127.0.0.1:4000", ...init.headers } }))
  const signed = await (await fetch_("/api/session", { method: "POST", headers: { "content-type": "application/json", origin: at }, body: JSON.stringify({ code: app.newCode() }) })).json() as { token: string; csrf: string }
  call = async (path, body, headers) => {
    const post = body !== undefined
    const raw = body instanceof Uint8Array
    const response = await fetch_(path, {
      method: post ? "POST" : "GET",
      headers: { authorization: `Bearer ${signed.token}`, ...(post && { origin: at, "x-studio-csrf": signed.csrf, "content-type": raw ? "application/octet-stream" : "application/json" }), ...headers },
      ...(post && { body: raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const state = async () => (await call("/api/site")).body
const change = async (edit: (content: Content) => void) => {
  const now = await state()
  const content = structuredClone(now.content) as Content
  edit(content)
  return call("/api/site/draft", { content, rev: now.rev })
}
const apply = async () => {
  const { body } = await call("/api/site/plan", {})
  return call("/api/site/apply", { token: body.token, confirm: true })
}

describe("the rules for content", () => {
  test("the file the website ships with is accepted", () => {
    expect(check(original).problems).toEqual([])
  })

  test("only safe addresses", () => {
    for (const good of ["/writeups", "/tags/rsa?x=1#top", "https://github.com/x", "mailto:a@example.com"]) expect(isHref(good)).toBe(true)
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "http://insecure.example", "https://user:pw@example.com", "/a/../b", "/a b", "vbscript:x", "file:///c:/x"]) {
      expect(isHref(bad)).toBe(false)
    }
  })

  test("extra keys, unknown cards and broken links are refused", () => {
    expect(check({ ...original, html: "<script>" }).problems.length).toBeGreaterThan(0)
    expect(check({ ...original, home: { ...original.home, bio: "hi {nobody}" } }).problems[0].message).toContain("{nobody}")
    const bad = structuredClone(original)
    bad.header[0].href = "javascript:alert(1)"
    expect(check(bad).problems[0].path).toBe("header.0.href")
  })
})

describe("draft, review, apply", () => {
  test("a draft is private and survives, and nothing public changes until applied", async () => {
    const before = read(FILE)
    const saved = await change((c) => { c.home.heading = "made up" })
    expect(saved.status).toBe(200)
    expect(saved.body.hasDraft).toBe(true)
    expect(saved.body.changes).toEqual([{ area: "words", field: "home.heading", before: "rinverse", after: "made up" }])
    expect(has(".studio/site-draft.json")).toBe(true)
    expect(read(FILE)).toBe(before)
    expect((await state()).content.home.heading).toBe("made up")
  })

  test("an old tab cannot overwrite a newer draft", async () => {
    const first = await state()
    await change((c) => { c.home.heading = "newer" })
    const late = await call("/api/site/draft", { content: first.content, rev: first.rev })
    expect(late.status).toBe(409)
  })

  test("a draft that is not right yet is kept, and cannot be applied", async () => {
    const saved = await change((c) => { c.header[0].href = "javascript:alert(1)" })
    expect(saved.status).toBe(200)
    expect(saved.body.problems[0].path).toBe("header.0.href")
    expect((await apply()).status).toBe(400)
    expect(read(FILE)).not.toContain("javascript:")
  })

  test("removing a way in, and a link to nowhere, are warned about", async () => {
    const saved = await change((c) => { c.header[0].show = false; c.header[2].href = "/nowhere" })
    expect(saved.body.warnings.join(" ")).toContain("no longer leads to /writeups")
    expect(saved.body.warnings.join(" ")).toContain("/nowhere")
  })

  test("applying writes the file, keeps the old one, and can be taken back", async () => {
    await change((c) => { c.home.sections.reverse(); c.stats.radar = true })
    const done = await apply()
    expect(done.body.ok).toBe(true)
    expect(JSON.parse(read(FILE)).stats.radar).toBe(true)
    expect(has(".studio/site-draft.json")).toBe(false)
    const after = await state()
    expect(after.versions.length).toBe(1)
    const back = await call("/api/site/version", { name: after.versions[0], rev: after.rev })
    expect(back.body.content.stats.radar).toBe(false)
    await apply()
    expect(JSON.parse(read(FILE))).toEqual(original)
  })

  test("a build that fails puts everything back and keeps the draft", async () => {
    const before = read(FILE)
    await change((c) => { c.home.heading = "breaks" })
    builds = false
    const done = await apply()
    expect(done.body.ok).toBe(false)
    expect(read(FILE)).toBe(before)
    expect((await state()).content.home.heading).toBe("breaks")
  })

  test("a review that is out of date is refused", async () => {
    await change((c) => { c.home.heading = "one" })
    const { body } = await call("/api/site/plan", {})
    await change((c) => { c.home.heading = "two" })
    expect((await call("/api/site/apply", { token: body.token, confirm: true })).status).toBe(409)
  })

  test("an edit made outside studio is kept beside yours", async () => {
    await change((c) => { c.home.heading = "mine" })
    const outside = structuredClone(original)
    outside.home.aside = "typed in an editor"
    put(FILE, outside)
    const now = await state()
    expect(now.outside).toEqual(["home.aside"])
    expect([now.content.home.heading, now.content.home.aside]).toEqual(["mine", "typed in an editor"])
  })

  test("merging says when both changed the same words", () => {
    const both: string[] = []
    expect(merge({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 3, b: 1 }, "", both)).toEqual({ a: 3, b: 1 })
    expect(both).toEqual(["a"])
  })

  test("a broken file is said, and an earlier one can be brought back", async () => {
    await change((c) => { c.home.heading = "good" })
    await apply()
    await change((c) => { c.home.heading = "better" })
    await apply()
    put(FILE, "{ not json")
    const broken = await state()
    expect(broken.broken.problems[0].message).toContain("not valid JSON")
    const back = await call("/api/site/version", { name: broken.broken.recover, rev: broken.rev })
    expect(back.body.content.home.heading).toBe("good")
    expect((await apply()).body.ok).toBe(true)
  })

  test("whether it is online is only what the live site says", async () => {
    online = versionOf(original)
    expect((await call("/api/site/online", {})).body.state).toBe("same")
    online = "something-else"
    expect((await call("/api/site/online", {})).body.state).toBe("different")
    online = undefined
    expect((await call("/api/site/online", {})).body.state).toBe("unknown")
  })

  test("a chosen social picture can be applied, and is kept and suggested like the rest", async () => {
    await call("/api/publishing") // studio starts watching here
    const card = await call("/api/site/card-picture", PNG, { "x-file-name": "card.png" })
    const path = card.body.path as string
    await change((content) => (content.social.image = path))
    const result = await apply()
    expect({ status: result.status, ok: result.body.ok, error: result.body.error }).toEqual({ status: 200, ok: true, error: undefined })
    expect(readFileSync(join(root, path))).toEqual(PNG)
    const view = (await call("/api/publishing")).body
    expect(view.pending.map((p: { path: string }) => p.path)).toContain(path)
    expect((await call("/api/backups", {})).status).toBe(200)
    const [backup] = readdirSync(join(dir, "backups")).sort().reverse()
    expect(existsSync(join(dir, "backups", backup, "files", path))).toBe(true)
  })

  test("changes need the session's token", async () => {
    expect((await call("/api/site/discard", { rev: "" }, { "x-studio-csrf": "wrong" })).status).toBe(403)
    expect((await call("/api/site/discard", { rev: "" }, { origin: "http://evil.example" })).status).toBe(403)
  })
})

describe("projects", () => {
  const meta = { name: "Made Up Tool", description: "does nothing, on purpose", demo: "https://example.com/tool", github: "", stack: ["ts"], tags: [], categories: [], gallery: [] as string[], image: "", role: "all of it", contributions: "", team: false, featured: true, status: "finished", startDate: "2026-01-02", endDate: "" }
  const make = async () => {
    await call("/api/site/project/create", { name: meta.name, slug: "made-up-tool" })
    const open = (await call("/api/site/project?slug=made-up-tool")).body
    const cover = await call("/api/site/project/picture?slug=made-up-tool", PNG, { "x-file-name": "cover.png" })
    await call("/api/site/project/picture?slug=made-up-tool", PNG, { "x-file-name": "unused.png" })
    return call("/api/site/project/save", { slug: "made-up-tool", meta: { ...meta, image: cover.body.name }, body: "# notes\n\nprivate for now", hash: open.hash })
  }
  const run = async (action: "publish" | "unpublish") => {
    const { body } = await call("/api/site/project/plan", { slug: "made-up-tool", action })
    return call("/api/site/project/run", { slug: "made-up-tool", action, token: body.token, confirm: true })
  }

  test("an empty collection is just empty", async () => {
    expect((await state()).projects).toEqual([])
  })

  test("a draft stays in drafts/", async () => {
    const saved = await make()
    expect(saved.body.state).toBe("draft")
    expect(has("drafts/_projects/made-up-tool/index.md")).toBe(true)
    expect(has("src/content/projects/made-up-tool")).toBe(false)
  })

  test("publishing copies the text and only the pictures it uses", async () => {
    await make()
    expect((await run("publish")).body.ok).toBe(true)
    expect(has("src/content/projects/made-up-tool/index.md")).toBe(true)
    expect(has("src/content/projects/made-up-tool/cover.png")).toBe(true)
    expect(has("src/content/projects/made-up-tool/unused.png")).toBe(false)
    expect(has("drafts/_projects/made-up-tool/index.md")).toBe(false)
    expect((await state()).projects[0]).toMatchObject({ slug: "made-up-tool", state: "published", featured: true })
  })

  test("editing a published project changes nothing public until published again", async () => {
    await make()
    await run("publish")
    const public_ = read("src/content/projects/made-up-tool/index.md")
    const open = (await call("/api/site/project?slug=made-up-tool")).body
    const saved = await call("/api/site/project/save", { slug: "made-up-tool", meta: { ...open.meta, description: "newer words" }, body: open.body, hash: open.hash })
    expect(saved.body.state).toBe("changed")
    expect(read("src/content/projects/made-up-tool/index.md")).toBe(public_)
    const stale = await call("/api/site/project/save", { slug: "made-up-tool", meta: open.meta, body: open.body, hash: open.hash })
    expect(stale.status).toBe(409)
  })

  test("unpublishing takes it off the website and keeps it privately", async () => {
    await make()
    await run("publish")
    expect((await run("unpublish")).body.ok).toBe(true)
    expect(has("src/content/projects/made-up-tool")).toBe(false)
    expect(has("drafts/_projects/made-up-tool/index.md")).toBe(true)
    expect(has("drafts/_projects/made-up-tool/cover.png")).toBe(true)
  })

  test("a failed build publishes nothing", async () => {
    await make()
    builds = false
    expect((await run("publish")).body.ok).toBe(false)
    expect(has("src/content/projects/made-up-tool/index.md")).toBe(false)
    expect(has("drafts/_projects/made-up-tool/index.md")).toBe(true)
  })

  test("half filled projects and unsafe addresses are refused", async () => {
    await call("/api/site/project/create", { name: "Empty", slug: "empty" })
    const plan = await call("/api/site/project/plan", { slug: "empty", action: "publish" })
    // only the description is missing: a project needs no address elsewhere, it has its own page
    expect(plan.body.review.errors.length).toBe(1)
    const open = (await call("/api/site/project?slug=empty")).body
    expect((await call("/api/site/project/save", { slug: "empty", meta: { ...meta, demo: "javascript:alert(1)" }, body: "", hash: open.hash })).status).toBe(400)
    expect((await call("/api/site/project/create", { name: "x", slug: "../escape" })).status).toBe(400)
  })

  test("duplicating and removing touch only private copies", async () => {
    await make()
    await run("publish")
    expect((await call("/api/site/project/duplicate", { slug: "made-up-tool" })).body.slug).toBe("made-up-tool-copy")
    expect((await call("/api/site/project/remove", { slug: "made-up-tool", confirm: true })).status).toBe(400)
    expect((await call("/api/site/project/remove", { slug: "made-up-tool-copy", confirm: true })).status).toBe(200)
    expect(has("drafts/_projects/made-up-tool-copy")).toBe(false)
    expect(has("src/content/projects/made-up-tool/index.md")).toBe(true)
  })
})

describe("public charts", () => {
  const rows = [
    { label: "cryptohack", total: 3, groups: [{ label: "general", count: 2 }, { label: "rsa", count: 1 }] },
    { label: "portswigger", total: 5, groups: [{ label: "SQL injection", count: 4 }] },
  ]

  test("they are made from the public rows only, and add up to them", () => {
    const stats = publicStats(rows, [{ label: "Demo CTF", total: 2, groups: [{ label: "rev", count: 2 }] }])
    expect(stats.total).toBe(10)
    expect(stats.categories.reduce((n, c) => n + c.n, 0)).toBe(10)
    expect(stats.categories.find((c) => c.label === "not listed")?.n).toBe(1)
    expect(Object.fromEntries(stats.axes.map((a) => [a.key, a.n]))).toMatchObject({ crypto: 3, rev: 2 })
    expect(JSON.stringify(stats)).not.toContain("Secret")
  })

  test("short topic names fold into web on portswigger only, and keep their own name", () => {
    const stats = publicStats([{ label: "portswigger", total: 5, groups: [{ label: "SQL injection", count: 3 }, { label: "XSS", count: 2 }] }], [])
    expect(stats.categories).toEqual([{ label: "web", n: 5, topics: [{ label: "sql injection", n: 3 }, { label: "xss", n: 2 }] }])
    expect(publicCategory("Open Wargame", "xss")).toBeUndefined()
  })

  test("the website and studio put the same record in the same category", () => {
    const records = [["portswigger", "XSS"], ["portswigger", "CSRF"], ["portswigger", "SQL injection"], ["portswigger", "made up topic"], ["picoctf", "general skills"], ["pwn.college", "program security"]] as const
    for (const [platform, topic] of records) {
      const publicSide = publicCategory(platform, topic)
      expect(publicSide ? CATEGORIES[publicSide] : topic.toLowerCase()).toBe(groupFor({ platform, topic }))
    }
  })

  test("a category only where it is certain", () => {
    expect(publicCategory("cryptohack", "general")).toBe("crypto")
    expect(publicCategory("portswigger", "SQL injection")).toBe("web")
    expect(publicCategory("picoctf", "general skills")).toBeUndefined()
  })
})

describe("project addresses", () => {
  test("one project per address, and none takes the list's own", () => {
    expect(() => createProject(root, "Index", "index")).toThrow("taken")
    createProject(root, "Made Up", "made-up")
    expect(() => createProject(root, "Another", "made-up")).toThrow("already")
  })
})

describe("previews", () => {
  test("a copy holds the changes and no private files, and the project is untouched", () => {
    put("src/pages/index.astro", "made up")
    put("drafts/_projects/x/index.md", "private")
    mkdirSync(join(root, "node_modules/marker"), { recursive: true })
    const before = read(FILE)
    const copy = assemble(root, new Map([[FILE, Buffer.from("{}")]]))
    try {
      expect(readFileSync(join(copy, FILE), "utf8")).toBe("{}")
      expect(read(FILE)).toBe(before)
      expect(existsSync(join(copy, "data/activity/private"))).toBe(false)
      expect(existsSync(join(copy, "drafts"))).toBe(false)
      expect(existsSync(join(copy, ".studio"))).toBe(false)
    } finally {
      removeTemp(copy)
    }
    expect(has("node_modules/marker")).toBe(true)
  })

  test("a preview is built, served on this computer only, and cleared away", async () => {
    put("src/pages/index.astro", "made up")
    mkdirSync(join(root, "node_modules/marker"), { recursive: true })
    let folder = ""
    const previews = createPreviews(root, () => "http://127.0.0.1:4000", async (copy) => {
      folder = copy
      mkdirSync(join(copy, "dist"), { recursive: true })
      writeFileSync(join(copy, "dist/index.html"), "<html><head></head><body>preview</body></html>")
      return { ok: true, log: "" }
    })
    previews.start("current", new Map())
    await previews.idle()
    const status = previews.status("current", new Map())
    expect(status).toMatchObject({ state: "ready", stale: false, pages: ["/"] })
    previews.setTheme("dark")
    const page = await fetch(`${status.url}/`)
    expect(await page.text()).toContain('localStorage.theme="dark"')
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors http://127.0.0.1:4000")
    expect((await fetch(`${status.url}/..%2F..%2Fpackage.json`)).status).toBe(404)
    expect(previews.status("current", new Map([[FILE, Buffer.from("{}")]])).stale).toBe(true)
    previews.close()
    expect(existsSync(folder)).toBe(false)
    expect(has("node_modules/marker")).toBe(true)
  })

  test("a failed build is reported, not served", async () => {
    mkdirSync(join(root, "node_modules"), { recursive: true })
    const previews = createPreviews(root, () => "", async () => ({ ok: false, log: "Error: nope" }))
    previews.start("proposed", new Map())
    await previews.idle()
    expect(previews.status("proposed", new Map())).toMatchObject({ state: "failed" })
    previews.close()
  })
})
