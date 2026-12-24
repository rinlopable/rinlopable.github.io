import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { checkArticle } from "../studio/services/checks"
import { listVersions, readVersion, restoreVersion } from "../studio/services/history"
import { pendingPublish, plan, publish, recoverPublish, type Build, type Request as Ask } from "../studio/services/publish"
import { openWriteup, saveWriteup } from "../studio/services/writeups"
import { makeTemp } from "../studio/services/temp"

const NOW = new Date("2026-06-15T17:00:00Z") // already the 16th in Makassar
const PUB = "src/content/writeups/demo"
const good: Build = async () => ({ ok: true, log: "" })
const bad: Build = async () => ({ ok: false, log: "boom" })

let dir = ""
let root = ""
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const has = (path: string) => existsSync(join(root, path))
const data = (path: string) => JSON.parse(text(path))

const article = (title: string, extra = "", body = "![shot](./assets/a.png)\n\nwords\n") =>
  `---\ntitle: ${title}\ncategory: crypto\n${extra}draft: true\n---\n\n${body}`

beforeEach(() => {
  dir = makeTemp("studio-publish-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("drafts/demo/event.yaml", "name: Demo\nkind: competition\nstart: 2026-06-01\nteam: hidden-team\norder: [one, two, three]\n")
  put("drafts/demo/one/index.md", article("First Challenge", "solved: 2026-06-01\nwritten: 2026-06-02\n"))
  put("drafts/demo/one/assets/a.png", "picture-a")
  put("drafts/demo/one/assets/unused.png", "picture-unused")
  put("drafts/demo/two/index.md", article("Second Challenge", "", "words\n"))
  put("drafts/demo/three/index.md", article("Third Secret Challenge", "", "words\n"))
  put("data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo", showNames: false, solves: [
    { uid: "aaaaaaaaaaaa", name: "First Challenge", category: "crypto", day: "2026-06-01", writeup: "demo/one" },
    { uid: "bbbbbbbbbbbb", name: "Second Challenge", category: "crypto", day: "2026-06-01" },
  ] }]))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const args = (ask: Ask, build: Build = good) => ({ ...ask, root, backupDir: join(dir, "backups"), now: NOW, build, token: plan(root, ask, NOW).token })
const run = (ask: Ask, build?: Build) => publish(args(ask, build))
const one: Ask = { id: "demo/one", action: "publish" }
const two: Ask = { id: "demo/two", action: "publish", solve: "bbbbbbbbbbbb" }
const edit = (id: string, body: string) => saveWriteup(root, id, { hash: openWriteup(root, id).hash, body }, NOW)

describe("first publication", () => {
  test("a plan changes nothing", () => {
    const before = text("drafts/demo/one/index.md")
    const { review } = plan(root, one, NOW)
    expect(text("drafts/demo/one/index.md")).toBe(before)
    expect(has(PUB)).toBe(false)
    expect(review.date).toBe("2026-06-16")
    expect(review.url).toBe("https://rinlopable.github.io/writeups/demo/one/")
    expect(review.checks.filter((c) => c.level === "error")).toEqual([])
    expect(review.files.filter((f) => f.public).map((f) => f.path)).toContain(`${PUB}/one/assets/a.png`)
  })

  test("moves the article, its used pictures and its identity; hides the other drafts", async () => {
    expect((await run(one)).ok).toBe(true)
    const file = text(`${PUB}/one/index.md`)
    expect(file).toContain("date: 2026-06-16")
    expect(file).toContain("solved: 2026-06-01")
    expect(file).toContain("written: 2026-06-02")
    expect(file).toContain("uid: solve:aaaaaaaaaaaa")
    expect(file).not.toContain("draft:")
    expect(has(`${PUB}/one/assets/a.png`)).toBe(true)
    expect(has(`${PUB}/one/assets/unused.png`)).toBe(false)
    expect(has("drafts/demo/one/assets/unused.png")).toBe(true)
    expect(has("drafts/demo/one/index.md")).toBe(false)

    const event = text(`${PUB}/event.yaml`)
    expect(event).toContain("order: [one]")
    expect(event).not.toContain("hidden-team")
    expect(event).not.toContain("three")
    expect(text("drafts/demo/event.yaml")).toContain("order: [one, two, three]")

    const [ev] = data("data/competitions.json")
    expect(ev.total).toBe(2)
    expect(ev.solves.filter((s: { writeup?: string }) => s.writeup === "demo/one")).toHaveLength(1)
    expect(text("data/competitions.json")).not.toContain("Challenge")
    expect(data("data/activity/ctf-solved.json")).toHaveLength(2)
    expect(pendingPublish(root)).toBeNull()
  })

  test("a second article joins the event in the chosen order", async () => {
    await run(two)
    await run(one)
    expect(text(`${PUB}/event.yaml`)).toContain("order: [one, two]")
  })
})

describe("updating, unpublishing, republishing", () => {
  test("changes wait in a working copy, and keep the first publication date", async () => {
    await run(one)
    expect(() => plan(root, { id: "demo/one", action: "update" }, NOW)).toThrow("no changes")
    edit("demo/one", "![shot](./assets/a.png)\n\nbetter words\n")
    expect(text(`${PUB}/one/index.md`)).not.toContain("better")
    const later = new Date("2026-08-01T00:00:00Z")
    const ask: Ask = { id: "demo/one", action: "update" }
    const { review, token } = plan(root, ask, later)
    expect(review.before!.body).not.toContain("better")
    expect(review.article.body).toContain("better")
    await publish({ ...args(ask), now: later, token })
    expect(text(`${PUB}/one/index.md`)).toContain("better words")
    expect(text(`${PUB}/one/index.md`)).toContain("date: 2026-06-16")
    expect(has("drafts/_working/demo/one/index.md")).toBe(false)
  })

  test("a new slug moves the files, the order, the link and the history", async () => {
    await run(one)
    const ask: Ask = { id: "demo/one", action: "update", slug: "renamed" }
    expect(plan(root, ask, NOW).review.checks.some((c) => c.message.includes("stop working"))).toBe(true)
    expect((await run(ask)).ok).toBe(true)
    expect(has(`${PUB}/renamed/index.md`)).toBe(true)
    expect(has(`${PUB}/renamed/assets/a.png`)).toBe(true)
    expect(has(`${PUB}/one/index.md`)).toBe(false)
    expect(text(`${PUB}/event.yaml`)).toContain("order: [renamed]")
    expect(data("data/activity/private/ctfd.json")[0].solves[0].writeup).toBe("demo/renamed")
    expect(listVersions(root, "demo/renamed").length).toBeGreaterThan(0)
  })

  test("unpublishing keeps everything privately and the solve stays", async () => {
    await run(one)
    await run(two)
    expect((await run({ id: "demo/one", action: "unpublish" })).ok).toBe(true)
    expect(has(`${PUB}/one/index.md`)).toBe(false)
    expect(has(`${PUB}/one/assets/a.png`)).toBe(false)
    expect(text("drafts/demo/one/index.md")).toContain("draft: true")
    expect(text("drafts/demo/one/assets/a.png")).toBe("picture-a")
    expect(text(`${PUB}/event.yaml`)).toContain("order: [two]")
    expect(has(`${PUB}/two/index.md`)).toBe(true)
    expect(data("data/competitions.json")[0].total).toBe(2)
    expect(data("data/competitions.json")[0].solves[0].writeup).toBeUndefined()

    // and again: same identity, same date, counted once
    const { review } = plan(root, one, new Date("2026-09-01T00:00:00Z"))
    expect(review.date).toBe("2026-06-16")
    await run(one)
    expect(text(`${PUB}/one/index.md`)).toContain("uid: solve:aaaaaaaaaaaa")
    expect(data("data/activity/ctf-solved.json")).toHaveLength(2)
  })

  test("unpublishing the last article removes only its event file", async () => {
    await run(one)
    await run({ id: "demo/one", action: "unpublish" })
    expect(has(`${PUB}/event.yaml`)).toBe(false)
    expect(has("drafts/demo/event.yaml")).toBe(true)
    expect(has("drafts/demo/two/index.md")).toBe(true)
  })
})

describe("what stops it", () => {
  const errors = (ask: Ask = one) => plan(root, ask, NOW).review.checks.filter((c) => c.level === "error").map((c) => c.message).join("; ")

  test("a missing picture, a taken address, a bad field, an unknown solve", async () => {
    rmSync(join(root, "drafts/demo/one/assets/a.png"))
    expect(errors()).toContain("missing image")
    await expect(run(one)).rejects.toThrow("fix these first")
    put("drafts/demo/one/assets/a.png", "picture-a")

    put(`${PUB}/one.md`, "---\ntitle: taken\ncategory: web\ndate: 2026-01-01\n---\nx\n")
    expect(() => plan(root, one, NOW)).toThrow()
    rmSync(join(root, `${PUB}/one.md`))

    put("drafts/demo/two/index.md", article("Second", "points: many\nuid: solve:zzzzzzzzzzzz\n"))
    expect(errors({ id: "demo/two", action: "publish" })).toContain("points")
    expect(errors({ id: "demo/two", action: "publish" })).toContain("does not exist")
    put("drafts/demo/two/index.md", "---\ntitle: [\n---\nx\n")
    expect(() => errors({ id: "demo/two", action: "publish" })).toThrow("frontmatter")
  })

  test("warnings are only warnings", () => {
    const body = [
      "TODO finish this", "![](./assets/a.png)", "password = hunter2hunter2", "C:\\Users\\someone\\x", "10.1.2.3",
      "CTF{abc_def}", "with hidden-team", "like Third Secret Challenge did", ":spoiler[x]",
    ].join("\n\n")
    put("drafts/demo/one/index.md", article("First Challenge", "", body))
    const found = plan(root, one, NOW).review.checks
    expect(found.filter((c) => c.level === "error")).toEqual([])
    const said = found.map((c) => c.message).join("\n")
    for (const part of ["placeholder", "no alt text", "password", "your own computer", "IP address", "flag", "hidden-team", "still a draft", "page source"]) {
      expect(said).toContain(part)
    }
    expect(text("drafts/demo/one/index.md")).toContain("hunter2hunter2")
    // named, never repeated; and each points at its line
    expect(said).not.toContain("hunter2")
    expect(said).toContain("password = ••••••")
    expect(found.find((c) => c.message.includes("IP address"))!.line).toBe(9)
    expect(said).toContain("1 picture was not checked")
  })

  test("code is not mistaken for links", () => {
    const checks = checkArticle({ meta: { title: "t", category: "web" }, body: "```\n![](./nope.png)\n```\n`[a](./b)`\n", has: () => false, assets: [], published: new Set(), draftTitles: [], privateNames: [] })
    expect(checks.filter((c) => c.level === "error")).toEqual([])
  })

  test("brackets in prose, maths and code are neither links, flags nor passwords", () => {
    const body = [
      "the key is in [0, 2^{32}) and also",
      "![a \\[tricky\\] name](./assets/a.png)",
      "$a \\equiv b \\pmod{4294967296}$ and $\\sum_{i=0}^{n} y_{abc}$",
      "$$\nx \\pmod{4294967296}\n$$",
      "```python\nsecret = self.rng.getrandbits(32)\nprint(f'{x}')\n```",
    ].join("\n\n")
    const checks = checkArticle({ meta: { title: "t", category: "web" }, body, has: (p) => p === "assets/a.png", assets: ["assets/a.png"], published: new Set(), draftTitles: [], privateNames: [] })
    expect(checks.filter((c) => c.level !== "info").map((c) => c.message)).toEqual([expect.stringContaining("1 picture was not checked")])
  })

  test("a stale review is refused", async () => {
    const stale = args(one)
    put("drafts/demo/one/index.md", article("First Challenge", "", "changed\n"))
    await expect(publish(stale)).rejects.toThrow("look at it again")
    expect(has(PUB)).toBe(false)
  })
})

describe("failure and interruption", () => {
  const snapshot = () => ["drafts/demo/one/index.md", "drafts/demo/one/assets/a.png", "data/activity/private/ctfd.json"].map(text)

  test("a failed build puts every file back", async () => {
    const before = snapshot()
    const result = await run(one, bad)
    expect(result.ok).toBe(false)
    expect(result.log).toBe("boom")
    expect(result).toMatchObject({ skipped: [] })
    expect(snapshot()).toEqual(before)
    expect(has(PUB + "/one/index.md")).toBe(false)
    expect(has(PUB + "/event.yaml")).toBe(false)
    expect(has("data/competitions.json")).toBe(false)
    expect(pendingPublish(root)).toBeNull()
  })

  test("an error while writing also puts every file back", async () => {
    const before = snapshot()
    await expect(publish({ ...args(one), onWrite: () => { throw new Error("disk full") } })).rejects.toThrow("disk full")
    expect(snapshot()).toEqual(before)
    expect(pendingPublish(root)).toBeNull()
  })

  for (const direction of ["undo", "finish"] as const) {
    test(`a publish cut off mid-way can be ${direction === "undo" ? "undone" : "finished"}`, async () => {
      const before = snapshot()
      // the computer "dies" during the build
      void publish(args(one, () => new Promise(() => {})))
      expect(pendingPublish(root)!.id).toBe("demo/one")
      await expect(publish({ ...args(two) })).rejects.toThrow("interrupted")
      const result = await recoverPublish(root, direction, good)
      expect(result.ok).toBe(true)
      expect(pendingPublish(root)).toBeNull()
      if (direction === "undo") {
        expect(snapshot()).toEqual(before)
        expect(has(PUB + "/one/index.md")).toBe(false)
      } else expect(has(PUB + "/one/index.md")).toBe(true)
    })
  }

  test("undo leaves a file you edited since", async () => {
    void publish(args(one, () => new Promise(() => {})))
    put(PUB + "/one/index.md", "my own edit")
    const { skipped } = await recoverPublish(root, "undo", good)
    expect(skipped).toEqual([`${PUB}/one/index.md`])
    expect(text(PUB + "/one/index.md")).toBe("my own edit")
  })
})

describe("version history", () => {
  const id = "demo/two"

  test("restoring keeps the newer version, and compares details too", () => {
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
    const save = (body: string, title: string, minutes: number) =>
      saveWriteup(root, id, { hash: openWriteup(root, id).hash, body, meta: { title } }, at(minutes))
    save("second\n", "Renamed", 0)
    save("third\n", "Renamed", 10)
    const versions = listVersions(root, id)
    expect(versions.map((v) => v.kind)).toEqual(["autosave", "autosave"])
    const oldest = versions.at(-1)!
    const seen = readVersion(root, id, oldest.version)
    expect(seen.meta.title).toBe("Second Challenge")
    expect(seen.current.meta.title).toBe("Renamed")

    restoreVersion(root, id, { version: oldest.version, hash: openWriteup(root, id).hash }, at(20))
    expect(openWriteup(root, id).body).toBe("words\n")
    const after = listVersions(root, id)
    expect(after).toHaveLength(3)
    expect(after[0].kind).toBe("restore")
    expect(readVersion(root, id, after[0].version).body).toBe("third\n")
    expect(() => restoreVersion(root, id, { version: oldest.version, hash: "stale" }, at(30))).toThrow("changed somewhere else")
    expect(() => readVersion(root, id, "0/../../secret")).toThrow()
  })

  test("a published article's old version returns as a working copy, not in public", async () => {
    await run(one)
    const version = listVersions(root, "demo/one")[0]
    const before = text(`${PUB}/one/index.md`)
    restoreVersion(root, "demo/one", { version: version.version, hash: openWriteup(root, "demo/one").hash }, NOW)
    expect(text(`${PUB}/one/index.md`)).toBe(before)
    const copy = text("drafts/_working/demo/one/index.md")
    expect(copy).toContain("uid: solve:aaaaaaaaaaaa")
    expect(copy).toContain("date: 2026-06-16")
  })
})

describe("routes", () => {
  const HOST = "127.0.0.1:4997"
  async function signedIn(build: Build) {
    let time = NOW.getTime()
    const app = createApp({ root, backupDir: join(dir, "backups"), port: 4997, now: () => new Date(time), build })
    const request = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
      app.fetch(new Request(`http://${HOST}${path}`, { ...init, headers: { host: HOST, ...init.headers } }))
    const res = await request("/api/session", { method: "POST", headers: { origin: `http://${HOST}`, "content-type": "application/json" }, body: JSON.stringify({ code: app.newCode() }) })
    const { token, csrf } = (await res.json()) as { token: string; csrf: string }
    const post = (path: string, value: unknown) =>
      request(path, { method: "POST", headers: { authorization: `Bearer ${token}`, origin: `http://${HOST}`, "x-studio-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify(value) })
    return { post, request, wait: (ms: number) => (time += ms) }
  }

  test("publishing needs a session, a yes, and only unrelated drafts change meanwhile", async () => {
    let release = () => {}
    const { post, request, wait } = await signedIn(() => new Promise((done) => (release = () => done({ ok: true, log: "" }))))
    expect((await request("/api/publish/pending")).status).toBe(401)
    const { token } = (await (await post("/api/publish/plan", one)).json()) as { token: string }
    expect((await post("/api/publish/run", { ...one, token })).status).toBe(400)
    const running = post("/api/publish/run", { ...one, token, confirm: true })
    await Bun.sleep(100)
    expect((await post("/api/writeups", { title: "x", category: "web", event: "demo" })).status).toBe(200)
    expect((await post("/api/writeups/trash", { id: "demo/two" })).status).toBe(409)
    expect((await post("/api/publish/run", { ...one, token, confirm: true })).status).toBe(409)
    release()
    expect(((await (await running).json()) as { ok: boolean }).ok).toBe(true)

    wait(5 * 3_600_000)
    expect((await post("/api/publish/plan", { id: "demo/two", action: "publish" })).status).toBe(401)
  })

  test("the social card is a 1200x630 png, made locally", async () => {
    const { post } = await signedIn(good)
    const card = (await (await post("/api/og", { title: "A title", category: "web", event: "Demo" })).json()) as { png: string; fit: { cut: boolean } }
    const png = Buffer.from(card.png, "base64")
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
    expect(card.fit.cut).toBe(false)
  })
})
