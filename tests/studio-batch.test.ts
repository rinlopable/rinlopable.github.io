/* Publishing several write-ups as one change. All in a made-up project. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { planBatch, publishBatch } from "../studio/services/batch"
import { pendingPublish, recoverPublish, type Build, type Request as Ask } from "../studio/services/publish"
import { makeTemp, removeTemp } from "../studio/services/temp"
import { openWriteup, saveWriteup } from "../studio/services/writeups"

const NOW = new Date("2026-06-16T03:00:00Z")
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

const article = (title: string, extra = "", body = "words\n") => `---\ntitle: ${title}\ncategory: crypto\n${extra}draft: true\n---\n\n${body}`
const SOLVE = { one: "aaaaaaaaaaaa", two: "bbbbbbbbbbbb", four: "dddddddddddd" }

beforeEach(() => {
  dir = makeTemp("studio-batch-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("drafts/demo/event.yaml", "name: Demo\nkind: competition\nstart: 2026-06-01\nteam: hidden-team\norder: [one, two, three, four]\n")
  put("drafts/demo/one/index.md", article("First Challenge", "solved: 2026-06-01\n", "![shot](./assets/a.png)\n"))
  put("drafts/demo/one/assets/a.png", "picture-a")
  put("drafts/demo/one/assets/unused.png", "picture-unused")
  put("drafts/demo/two/index.md", article("Second Challenge", "solved: 2026-06-02\n"))
  put("drafts/demo/three/index.md", article("Third Secret Challenge", "", "not for anyone yet\n"))
  put("data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo", showNames: false, solves: [
    { uid: SOLVE.one, name: "First Challenge", category: "crypto", day: "2026-06-01", writeup: "demo/one" },
    { uid: SOLVE.two, name: "Second Challenge", category: "crypto", day: "2026-06-02" },
  ] }]))
})
afterEach(() => void removeTemp(dir))

const one: Ask = { id: "demo/one", action: "publish" }
const two: Ask = { id: "demo/two", action: "publish", solve: SOLVE.two }
const errorsOf = (review: ReturnType<typeof planBatch>["review"], id: string) => review.items.find((i) => i.id === id)!.checks.filter((c) => c.level === "error").map((c) => c.message)
const run = (items: Ask[], build: Build = good, token = planBatch(root, items, NOW).token) => publishBatch({ root, backupDir: join(dir, "backups"), now: NOW, build, items, token })

describe("the review", () => {
  test("changes nothing and leaves nothing behind", () => {
    const before = text("drafts/demo/one/index.md")
    planBatch(root, [one, two], NOW)
    expect(text("drafts/demo/one/index.md")).toBe(before)
    expect(has(PUB)).toBe(false)
    expect(has("data/competitions.json")).toBe(false)
    expect(has(".studio/stage")).toBe(false)
  })

  test("shows each article and one combined list of files", () => {
    const { review } = planBatch(root, [two, one], NOW)
    expect(review.items.map((i) => i.title)).toEqual(["First Challenge", "Second Challenge"])
    expect(review.ready).toBe(true)
    const open = review.files.filter((f) => f.public).map((f) => f.path)
    expect(open).toContain(`${PUB}/one/index.md`)
    expect(open).toContain(`${PUB}/two/index.md`)
    expect(open).toContain(`${PUB}/one/assets/a.png`)
    expect(open.filter((p) => p === `${PUB}/event.yaml`)).toHaveLength(1)
    expect(open.join()).not.toContain("unused.png")
    expect(open.join()).not.toContain("three")
    expect(open.join()).not.toContain("private")
  })

  test("adds up what the whole batch does to the numbers", () => {
    const { review } = planBatch(root, [one, two], NOW)
    expect(review.effects?.find((e) => e.key === "competition")).toEqual({ key: "competition", from: 0, to: 2 })
  })

  test("refuses the same article twice", () => {
    expect(() => planBatch(root, [one, one], NOW)).toThrow("twice")
  })

  test("says which article is in the way, and why", () => {
    put("drafts/demo/two/index.md", article("Second Challenge", "", "![gone](./assets/missing.png)\n"))
    const { review } = planBatch(root, [one, two], NOW)
    expect(review.ready).toBe(false)
    expect(errorsOf(review, "demo/one")).toEqual([])
    expect(errorsOf(review, "demo/two").join()).toContain("missing.png")
  })

  test("keeps an article it cannot even plan in the list, with the reason", () => {
    const { review } = planBatch(root, [one, { id: "demo/three", action: "update" }], NOW)
    expect(review.items).toHaveLength(2)
    expect(errorsOf(review, "demo/three").join()).toContain("not published")
  })

  test("never lets two articles count the same solve", () => {
    const { review } = planBatch(root, [one, { id: "demo/three", action: "publish", solve: SOLVE.one }, two], NOW)
    expect(errorsOf(review, "demo/three").length).toBeGreaterThan(0)
  })

  test("accepts a link between two articles of the batch, and not to one left out", () => {
    put("drafts/demo/two/index.md", article("Second Challenge", "solved: 2026-06-02\n", "see [the first](/writeups/demo/one/)\n"))
    expect(planBatch(root, [one, two], NOW).review.ready).toBe(true)
    expect(errorsOf(planBatch(root, [two], NOW).review, "demo/two").join()).toContain("not published")
  })
})

describe("publishing", () => {
  test("publishes all of them with one build, and nothing else", async () => {
    let builds = 0
    const done = await run([one, two], async () => (builds++, { ok: true, log: "" }))
    expect(done.ok).toBe(true)
    expect(builds).toBe(1)
    expect(has(`${PUB}/one/index.md`)).toBe(true)
    expect(has(`${PUB}/two/index.md`)).toBe(true)
    expect(has(`${PUB}/three`)).toBe(false)
    expect(has("drafts/demo/three/index.md")).toBe(true)
    expect(has("drafts/demo/one/assets/unused.png")).toBe(true)
    expect(text(`${PUB}/event.yaml`)).not.toContain("hidden-team")
    expect(data("data/competitions.json")[0].total).toBe(2)
    expect(has(".studio/stage")).toBe(false)
  })

  test("ends the same as publishing them one after the other", async () => {
    await run([one, two])
    const together = [`${PUB}/event.yaml`, `${PUB}/one/index.md`, `${PUB}/two/index.md`, "data/competitions.json", "data/activity/ctf-solved.json", "data/activity/private/ctfd.json"].map(text)
    const { plan, publish } = await import("../studio/services/publish")
    removeTemp(dir)
    dir = makeTemp("studio-batch-")
    root = join(dir, "project")
    put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
    put("drafts/demo/event.yaml", "name: Demo\nkind: competition\nstart: 2026-06-01\nteam: hidden-team\norder: [one, two, three, four]\n")
    put("drafts/demo/one/index.md", article("First Challenge", "solved: 2026-06-01\n", "![shot](./assets/a.png)\n"))
    put("drafts/demo/one/assets/a.png", "picture-a")
    put("drafts/demo/two/index.md", article("Second Challenge", "solved: 2026-06-02\n"))
    put("data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo", showNames: false, solves: [
      { uid: SOLVE.one, name: "First Challenge", category: "crypto", day: "2026-06-01", writeup: "demo/one" },
      { uid: SOLVE.two, name: "Second Challenge", category: "crypto", day: "2026-06-02" },
    ] }]))
    for (const ask of [one, two]) await publish({ ...ask, root, backupDir: join(dir, "backups"), now: NOW, build: good, token: plan(root, ask, NOW).token })
    expect([`${PUB}/event.yaml`, `${PUB}/one/index.md`, `${PUB}/two/index.md`, "data/competitions.json", "data/activity/ctf-solved.json", "data/activity/private/ctfd.json"].map(text)).toEqual(together)
  })

  test("handles a new article and an update together", async () => {
    await run([one])
    saveWriteup(root, "demo/one", { hash: openWriteup(root, "demo/one").hash, body: "rewritten\n" }, NOW)
    const done = await run([{ id: "demo/one", action: "update" }, two])
    expect(done.ok).toBe(true)
    expect(text(`${PUB}/one/index.md`)).toContain("rewritten")
    expect(has(`${PUB}/two/index.md`)).toBe(true)
    expect(has("drafts/demo/one/index.md")).toBe(false)
    expect(data("data/competitions.json")[0].total).toBe(2)
  })

  test("publishes nothing while one article has a problem, until you leave it out", async () => {
    put("drafts/demo/two/index.md", article("Second Challenge", "", "![gone](./assets/missing.png)\n"))
    expect(run([one, two])).rejects.toThrow("missing.png")
    expect(has(PUB)).toBe(false)
    expect((await run([one])).ok).toBe(true)
    expect(has(`${PUB}/two`)).toBe(false)
  })

  test("puts everything back when the build fails", async () => {
    const before = ["drafts/demo/one/index.md", "drafts/demo/two/index.md", "drafts/demo/event.yaml", "data/activity/private/ctfd.json"].map(text)
    const done = await run([one, two], bad)
    expect(done.ok).toBe(false)
    expect(has(PUB)).toBe(false)
    expect(has("data/competitions.json")).toBe(false)
    expect(["drafts/demo/one/index.md", "drafts/demo/two/index.md", "drafts/demo/event.yaml", "data/activity/private/ctfd.json"].map(text)).toEqual(before)
    expect(pendingPublish(root)).toBeNull()
  })

  test("refuses when anything changed since the review", async () => {
    const { token } = planBatch(root, [one, two], NOW)
    put("drafts/demo/two/index.md", article("Second Challenge", "solved: 2026-06-02\n", "changed after you looked\n"))
    expect(run([one, two], good, token)).rejects.toThrow("changed since")
    expect(has(PUB)).toBe(false)
  })

  test("sent twice, it happens once", async () => {
    const { token } = planBatch(root, [one, two], NOW)
    await run([one, two], good, token)
    const after = text(`${PUB}/event.yaml`)
    expect(run([one, two], good, token)).rejects.toThrow()
    expect(text(`${PUB}/event.yaml`)).toBe(after)
    expect(data("data/competitions.json")[0].total).toBe(2)
  })

  /** the disk as a studio that died mid-build would leave it, opened again elsewhere */
  async function stopped() {
    void run([one, two], () => new Promise(() => {}))
    await Bun.sleep(0)
    const after = join(dir, "after-the-crash")
    cpSync(root, after, { recursive: true })
    root = after
    expect(pendingPublish(root)).not.toBeNull()
  }

  test("a studio that stopped during the build can undo the whole batch", async () => {
    await stopped()
    await recoverPublish(root, "undo", good)
    expect(has(PUB)).toBe(false)
    expect(has("drafts/demo/one/index.md")).toBe(true)
    expect(has("drafts/demo/two/index.md")).toBe(true)
  })

  test("or finish the whole batch", async () => {
    await stopped()
    expect((await recoverPublish(root, "finish", good)).ok).toBe(true)
    expect(has(`${PUB}/one/index.md`)).toBe(true)
    expect(has(`${PUB}/two/index.md`)).toBe(true)
    expect(pendingPublish(root)).toBeNull()
  })
})

describe("while the build runs", () => {
  const PORT = 4991
  const ORIGIN = `http://127.0.0.1:${PORT}`
  let finish: (result: { ok: boolean; log: string }) => void

  async function studio() {
    const gate: Build = () => new Promise((resolve) => (finish = resolve))
    const app = createApp({ root, backupDir: join(dir, "backups"), port: PORT, now: () => NOW, build: gate })
    let auth: Record<string, string> = {}
    const call = async (path: string, body?: unknown) => {
      const response = await app.fetch(new Request(ORIGIN + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { host: `127.0.0.1:${PORT}`, ...auth, ...(body !== undefined && { origin: ORIGIN }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }))
      return { status: response.status, data: (await response.json()) as any }
    }
    const { data } = await call("/api/session", { code: app.newCode() })
    auth = { authorization: `Bearer ${data.token}`, "x-studio-csrf": data.csrf }
    const save = async (id: string, body: string) => {
      const doc = (await call(`/api/writeups/doc?id=${id}`)).data
      return call("/api/writeups/save", { id, hash: doc.hash, body })
    }
    const start = async (items: Ask[]) => {
      const { data } = await call("/api/publish/batch/plan", { items })
      const done = call("/api/publish/batch/run", { items, token: data.token, confirm: true })
      while (!pendingPublish(root)) await Bun.sleep(5)
      return { done, token: data.token as string }
    }
    return { call, save, start }
  }

  test("you can go on writing what is not being published", async () => {
    const { call, save, start } = await studio()
    const { done } = await start([one])
    expect((await save("demo/three", "still writing\n")).status).toBe(200)
    expect((await call("/api/writeups", { title: "Brand New", category: "web", event: "demo" })).status).toBe(200)
    expect((await call("/api/render", { body: "hi", meta: {}, group: "demo" })).status).toBe(200)
    finish({ ok: true, log: "" })
    expect((await done).data.ok).toBe(true)
    expect(text("drafts/demo/three/index.md")).toContain("still writing")
    expect(has(`${PUB}/three`)).toBe(false)
    expect(has("drafts/demo/brand-new/index.md")).toBe(true)
  })

  test("what is being published cannot be touched, and nothing can be published twice", async () => {
    const { call, save, start } = await studio()
    const { done, token } = await start([one])
    const late = await save("demo/one", "too late\n")
    expect(late.status).toBe(409)
    expect(late.data.error).toContain("being published")
    expect((await call("/api/publish/batch/run", { items: [one], token, confirm: true })).status).toBe(409)
    expect((await call("/api/publish/run", { ...two, token: "x", confirm: true })).status).toBe(409)
    expect((await call("/api/competitions/save", {})).status).toBe(409)
    expect((await call("/api/writeups/delete", { id: "demo/three", confirm: true })).status).toBe(409)
    finish({ ok: true, log: "" })
    expect((await done).data.ok).toBe(true)
    expect(text(`${PUB}/one/index.md`)).not.toContain("too late")
    expect((await call("/api/writeups/delete", { id: "demo/three", confirm: true })).status).toBe(200)
  })

  test("a published article you were not publishing keeps your edit apart", async () => {
    const studio_ = await studio()
    const a = await studio_.start([two])
    finish({ ok: true, log: "" })
    await a.done
    const b = await studio_.start([one])
    expect((await studio_.save("demo/two", "a later thought\n")).status).toBe(200)
    finish({ ok: false, log: "boom" })
    expect((await b.done).data.ok).toBe(false)
    expect(text("drafts/_working/demo/two/index.md")).toContain("a later thought")
    expect(text(`${PUB}/two/index.md`)).not.toContain("a later thought")
  })

  test("while an update is going out, its working copy waits too", async () => {
    const studio_ = await studio()
    const a = await studio_.start([one])
    finish({ ok: true, log: "" })
    await a.done
    await studio_.save("demo/one", "second version\n")
    const b = await studio_.start([{ id: "demo/one", action: "update" }])
    const late = await studio_.save("demo/one", "third\n")
    expect(late.status).toBe(409)
    expect(late.data.error).toContain("being published")
    finish({ ok: false, log: "boom" })
    await b.done
    expect(text("drafts/_working/demo/one/index.md")).toContain("second version")
  })
})
