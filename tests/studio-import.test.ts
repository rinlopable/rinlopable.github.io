/*
  The import center's server, with a made-up project and a stand-in for the
  private converter, so this runs anywhere: no Python, no PyMuPDF, no Pandoc.
  How well real documents are read is tested next to the converter itself.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { listBackups } from "../studio/services/backup"
import { createDrafts, pendingImport, recoverImport, review } from "../studio/services/import/drafts"
import { HELD_NOTE, type Work } from "../studio/services/import/sections"
import { importsDir } from "../studio/services/import/sessions"
import { openWriteup, saveWriteup } from "../studio/services/writeups"
import { makeTemp } from "../studio/services/temp"

const PORT = 4997
const ORIGIN = `http://127.0.0.1:${PORT}`
let base = ""
let root = ""
let time = new Date("2026-06-15T04:00:00Z")
let app: ReturnType<typeof createApp>
let auth: Record<string, string> = {}
const settingBefore = process.env.STUDIO_IMPORTER_DIR

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(base, path)), { recursive: true })
  writeFileSync(join(base, path), content)
}
const get = (path: string) => readFileSync(join(root, path), "utf8")
const every = (folder: string): string[] =>
  existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(folder.length + 1).replaceAll("\\", "/")).sort() : []

async function call(path: string, body?: unknown, headers: Record<string, string> = {}) {
  const raw = body instanceof Uint8Array
  const response = await app.fetch(new Request(ORIGIN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { host: `127.0.0.1:${PORT}`, ...auth, ...(body !== undefined && { origin: ORIGIN }), ...headers },
    ...(body !== undefined && { body: raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }),
  }))
  const data = (await response.json()) as any
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}

const document = (mode: string, head = "%PDF-1.7") => new TextEncoder().encode(`${head}\n${mode}\n SOURCE-DOCUMENT`)
const upload = (mode = "ok", name = "team.pdf", head?: string) => call("/api/import/file", document(mode, head), { "x-file-name": encodeURIComponent(name) }).then((r) => r.id as string)
async function settle(id: string) {
  for (;;) {
    const now = await call(`/api/import/progress?id=${id}`)
    if (now.phase !== "reading") return now
    await Bun.sleep(20)
  }
}
async function ready(mode?: string, name?: string, head?: string) {
  const id = await upload(mode, name, head)
  expect((await settle(id)).phase).toBe("ready")
  return id
}
/** changes the saved work the way the desk does */
async function edit(id: string, change: (work: Work) => void) {
  const { session, work } = await call(`/api/import/open?id=${id}`)
  change(work)
  return call("/api/import/save", { id, rev: session.rev, work })
}
const pick = (more: object = {}) => (work: Work) => {
  Object.assign(work.sections[0], { chosen: true, event: "demo-ctf", ...more })
  work.sections[0].meta = { category: "crypto", ...work.sections[0].meta }
}
const makeAll = async (id: string, more = {}) => call("/api/import/create", { id, token: (await call(`/api/import/review?id=${id}`)).token, confirm: true, ...more })

async function restart() {
  app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => time })
  auth = {}
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
}

beforeEach(async () => {
  base = makeTemp("studio-import-")
  root = join(base, "project")
  time = new Date("2026-06-15T04:00:00Z")
  put("project/.gitignore", "/drafts/\ndata/activity/private/\n/.studio/\n")
  put("project/drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("project/drafts/demo-ctf/existing/index.md", "---\ntitle: Existing\ncategory: web\ndraft: true\n---\n\nmine\n")
  put("project/data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", solves: [{ uid: "abcdef", name: "Paper Boat", category: "crypto", day: "2026-05-01" }, { uid: "taken0", name: "Existing", category: "web", writeup: "demo-ctf/existing" }] }]))
  put("project/data/activity/private/accounts.json", JSON.stringify({ x: { username: "private-handle" } }))
  put("tool/converter.json", JSON.stringify({ name: "fake", protocol: 1, command: [process.execPath, join(import.meta.dir, "fixtures/fake-converter.ts")] }))
  process.env.STUDIO_IMPORTER_DIR = join(base, "tool")
  await restart()
})
afterEach(() => {
  if (settingBefore === undefined) delete process.env.STUDIO_IMPORTER_DIR
  else process.env.STUDIO_IMPORTER_DIR = settingBefore
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe("the converter", () => {
  test("ready, missing, not set up, another version: each says so, and the rest of studio works", async () => {
    expect(await call("/api/import/converter")).toMatchObject({ ready: true, from: "environment", versions: { fake: "1" } })
    put("tool/converter.json", JSON.stringify({ name: "x", protocol: 1, command: ["not-there.exe"] }))
    expect(await call("/api/import/converter")).toMatchObject({ ready: false, reason: "incomplete" })
    put("tool/converter.json", JSON.stringify({ name: "x", protocol: 9, command: [process.execPath] }))
    expect(await call("/api/import/converter")).toMatchObject({ ready: false, reason: "broken", message: expect.stringContaining("version 9") })
    delete process.env.STUDIO_IMPORTER_DIR
    put("project/.studio/settings.json", JSON.stringify({ importerDir: join(base, "nowhere") }))
    expect(await call("/api/import/converter")).toMatchObject({ ready: false, reason: "missing", from: "settings", dir: join(base, "nowhere") })

    expect((await call("/api/writeups")).writeups).toHaveLength(1)
    expect((await call("/api/import")).imports).toEqual([])
    const id = await upload()
    expect(await settle(id)).toMatchObject({ phase: "failed", error: expect.stringContaining("not set up"), canRetry: true })
  })

  test("a program is only ever started from its folder or by its full path", async () => {
    put("tool/converter.json", JSON.stringify({ name: "x", protocol: 1, command: ["bun"] }))
    expect(await call("/api/import/converter")).toMatchObject({ ready: false, reason: "incomplete" })
  })
})

describe("reading", () => {
  test("pdf and docx: nothing is chosen, and a word file is not kept", async () => {
    const pdf = await ready("ok", "../../team.pdf")
    const open = await call(`/api/import/open?id=${pdf}`)
    expect(open.session).toMatchObject({ kind: "pdf", pages: 3, name: ".. .. team.pdf" })
    expect(open.work.sections.map((s: any) => s.chosen)).toEqual([false, false, false])
    expect(open.canShowPages).toBe(true)

    const docx = await ready("ok", "team.docx", "PK\x03\x04")
    expect((await call(`/api/import/open?id=${docx}`)).canShowPages).toBe(false)
    expect(every(join(importsDir(root), docx)).sort()).toEqual(["document.json", "pictures/picture-01.png", "pictures/picture-02.png", "pictures/picture-03.png", "session.json", "work.json"])
  })

  test("what is not a document is refused before anything is kept", async () => {
    for (const head of ["MZ", "\xd0\xcf\x11\xe0", "hello"]) {
      await expect(call("/api/import/file", Uint8Array.from(Buffer.from(`${head} xxxxxxxxx`, "latin1")))).rejects.toMatchObject({ status: 400 })
    }
    expect(every(importsDir(root))).toEqual([])
    put("project/.gitignore", "/drafts/\n")
    await expect(upload()).rejects.toThrow("/.studio/")
  })

  test("problems are readable, and a retry works", async () => {
    expect(await settle(await upload("refuse"))).toMatchObject({ phase: "failed", error: expect.stringContaining("password") })
    expect(await settle(await upload("garbage"))).toMatchObject({ phase: "failed", error: expect.stringContaining("stopped unexpectedly") })
    expect(await settle(await upload("sly"))).toMatchObject({ phase: "failed", error: expect.stringContaining("does not understand") })
    const id = await upload("crash")
    expect((await settle(id)).phase).toBe("failed")
    writeFileSync(join(importsDir(root), id, "source"), document("ok"))
    await call("/api/import/retry", { id })
    expect((await settle(id)).phase).toBe("ready")
  })

  test("progress is the converter's own, cancel stops it, and one is read at a time", async () => {
    const id = await upload("slow")
    let now = await call(`/api/import/progress?id=${id}`)
    while (now.step !== "pages" && (await Bun.sleep(20), true)) now = await call(`/api/import/progress?id=${id}`)
    expect(now).toMatchObject({ phase: "reading", done: 1, total: 3 })
    await expect(upload()).rejects.toMatchObject({ status: 409 })
    await call("/api/import/cancel", { id })
    expect(await settle(id)).toMatchObject({ phase: "stopped", canRetry: true })
    await call("/api/import/discard", { id, confirm: true })
    expect(every(importsDir(root))).toEqual([])
  })

  test("discarding while it reads leaves nothing behind", async () => {
    const id = await upload("slow")
    await call("/api/import/discard", { id, confirm: true })
    await Bun.sleep(200)
    expect(existsSync(join(importsDir(root), id))).toBe(false)
    await ready()
  })

  test("pages, pictures and a matching pdf; no other file can be asked for", async () => {
    const id = await ready("ok", "team.docx", "PK\x03\x04")
    await expect(call(`/api/import/page?id=${id}&page=1&width=900`)).rejects.toThrow("cleaned up")
    expect((await call(`/api/import/reference?id=${id}`, document("ok"), { "x-file-name": "same.pdf" })).reference).toEqual({ name: "same.pdf", pages: 5 })
    expect((await call(`/api/import/page?id=${id}&page=5&width=900`)).mime).toBe("image/png")
    for (const bad of ["page=6&width=900", "page=0&width=900", "page=1&width=1"]) await expect(call(`/api/import/page?id=${id}&${bad}`)).rejects.toMatchObject({ status: 400 })
    await expect(call(`/api/import/reference?id=${id}`, document("ok", "PK\x03\x04"))).rejects.toThrow("not a pdf")
    for (const name of ["../session.json", "session.json", "..%2F..%2Fx.png", "nope.png"]) await expect(call(`/api/import/picture?id=${id}&name=${name}`)).rejects.toMatchObject({ status: 400 })
    for (const other of ["../../drafts", "..", "0123456789abcdef"]) await expect(call(`/api/import/open?id=${encodeURIComponent(other)}`)).rejects.toMatchObject({ status: 400 })
    await call("/api/import/reference/remove", { id })
    expect((await call(`/api/import/open?id=${id}`)).canShowPages).toBe(false)
  })

  test("the same doors as the rest of studio: signed in, same origin, csrf", async () => {
    const id = await ready()
    const { "x-studio-csrf": _, ...noCsrf } = auth
    const status = async (headers: Record<string, string>, body?: string) =>
      (await app.fetch(new Request(`${ORIGIN}/api/import/${body ? "discard" : `open?id=${id}`}`, { method: body ? "POST" : "GET", headers: { host: `127.0.0.1:${PORT}`, ...headers }, body }))).status
    expect(await status({})).toBe(401)
    expect(await status({ ...auth, origin: "http://evil.test" })).toBe(403)
    expect(await status({ ...noCsrf, origin: ORIGIN }, JSON.stringify({ id, confirm: true }))).toBe(403)
    expect(await status({ ...auth, origin: ORIGIN }, JSON.stringify({ id }))).toBe(400)
  })
})

describe("coming back later", () => {
  test("choices, details and edits are there after a restart, and two tabs never overwrite each other", async () => {
    const id = await ready()
    await edit(id, (w) => {
      pick({ title: "Boat", meta: { solved: "2026-05-01", points: 100 } })(w)
      w.sections[0].text = `${w.sections[0].text}\n\nmy own words`
    })
    const { session, work } = await call(`/api/import/open?id=${id}`)
    await call("/api/import/save", { id, rev: session.rev, work })
    await expect(call("/api/import/save", { id, rev: session.rev, work })).rejects.toMatchObject({ status: 409 })

    await restart()
    expect((await call("/api/import")).imports[0]).toMatchObject({ id, phase: "ready", chosen: 1, name: "team.pdf" })
    const again = await call(`/api/import/open?id=${id}`)
    expect(again.work.sections[0]).toMatchObject({ title: "Boat", meta: { solved: "2026-05-01", points: 100, category: "crypto" } })
    expect(again.work.sections[0].text).toEndWith("my own words")
  })

  test("nonsense is not saved", async () => {
    const id = await ready()
    for (const spoil of [
      (w: any) => (w.sections[0].meta = { draft: false }),
      (w: any) => (w.sections[0].meta = { date: "2026-01-01" }),
      (w: any) => (w.sections[0].marks[0].at = 1e9),
      (w: any) => (w.sections[1].id = "s1"),
      (w: any) => (w.sections = "x"),
    ]) await expect(edit(id, spoil)).rejects.toMatchObject({ status: 400 })
  })

  test("copies of documents go after a while; your work stays until you decide", async () => {
    const id = await ready()
    const failed = await upload("refuse")
    await settle(failed)
    await call(`/api/import/page?id=${id}&page=1&width=900`)
    time = new Date(time.getTime() + 15 * 86_400_000)
    await restart()
    expect(readdirSync(importsDir(root))).toEqual([id])
    expect(every(join(importsDir(root), id)).filter((f) => /pdf|pages/.test(f))).toEqual([])
    expect(await call("/api/import")).toMatchObject({ imports: [{ id, phase: "ready" }] })
  })

  test("an import is not part of a backup", async () => {
    await ready()
    await call("/api/backups", {})
    const dir = join(base, "backups")
    expect(listBackups(dir).length).toBeGreaterThan(0)
    expect(every(dir).filter((f) => /import|source|document\.json/.test(f))).toEqual([])
  })
})

describe("the review", () => {
  test("says what would be made, what is left out, and what is still open", async () => {
    const id = await ready()
    await edit(id, (w) => {
      pick()(w)
      Object.assign(w.sections[1], { chosen: true, eventName: "Other Cup", meta: { category: "web" } })
    })
    const { review: plan } = await call(`/api/import/review?id=${id}`)
    expect(plan.drafts.map((d: any) => [d.path, d.event.isNew, d.pictures.length, d.held])).toEqual([
      ["drafts/demo-ctf/paper-boat/index.md", false, 1, []],
      ["drafts/other-cup/glass-key/index.md", true, 0, ["picture-02.png"]],
    ])
    expect(plan.excluded).toEqual([expect.objectContaining({ title: "Lost Cat", pages: [3, 3] })])
    expect(plan.drafts[1].warnings.map((w: any) => w.kind)).toEqual(["formula", "layout", "decision", "personal"])
    expect(plan.ready).toBe(true)
  })

  test("nothing is guessed: event and category have to be chosen, and dates have to be real", async () => {
    const id = await ready()
    await edit(id, (w) => Object.assign(w.sections[0], { chosen: true, meta: { solved: "2026-02-31" } }))
    const { review: plan, token } = await call(`/api/import/review?id=${id}`)
    expect(plan.drafts[0].errors).toEqual(expect.arrayContaining(["choose an event", "choose a category", expect.stringContaining("solved must be a real date")]))
    expect(plan.ready).toBe(false)
    await expect(call("/api/import/create", { id, token, confirm: true })).rejects.toMatchObject({ status: 400 })
    expect(every(join(root, "drafts"))).toHaveLength(2)
  })

  test("duplicates: a taken address blocks, a look-alike asks, two chosen ones never collide", async () => {
    const id = await ready()
    const duplicates = async () => (await call(`/api/import/review?id=${id}`)).review.drafts.map((d: any) => [d.duplicates.map((x: any) => [x.id, x.blocking]), d.errors])
    await edit(id, pick({ title: "Existing" }))
    expect(await duplicates()).toEqual([[[["demo-ctf/existing", true]], []]])
    await edit(id, (w) => void (w.sections[0].slug = "existing-two"))
    expect(await duplicates()).toEqual([[[["demo-ctf/existing", false]], []]])
    await edit(id, (w) => void w.distinct.push("s1|demo-ctf/existing"))
    expect(await duplicates()).toEqual([[[], []]])
    await edit(id, (w) => void (w.sections[0].solve = "taken0"))
    expect(await duplicates()).toEqual([[[["demo-ctf/existing", true]], []]])
    await edit(id, (w) => {
      w.sections[0].solve = ""
      Object.assign(w.sections[1], { chosen: true, event: "demo-ctf", slug: "existing-two", meta: { category: "web" } })
    })
    expect((await duplicates()).map(([, errors]: any) => errors)).toEqual([["two chosen sections would get this address"], ["two chosen sections would get this address"]])
  })

  test("personal details and private names are pointed at, and can be marked as seen", async () => {
    const id = await ready()
    await edit(id, (w) => void (w.sections[0].text += "\n\nlogged in as private-handle"))
    const seen = await call(`/api/import/inspect?id=${id}`)
    expect(seen.s1.personal[0]).toMatchObject({ kind: "personal", message: expect.stringContaining("private-handle") })
    const { work } = await call(`/api/import/open?id=${id}`)
    expect(work.sections[0].text.slice(seen.s1.personal[0].at)).toStartWith("logged in as")
    await edit(id, (w) => {
      pick()(w)
      w.checked.push(seen.s1.personal[0].key)
    })
    expect((await call(`/api/import/review?id=${id}`)).review.drafts[0].warnings.map((w: any) => w.kind)).toEqual(["field", "code"])
  })
})

describe("details once for a whole document", () => {
  const drafts = async (id: string) => (await call(`/api/import/review?id=${id}`)).review.drafts

  test("shared details reach every challenge, also ones chosen later, and never a field you filled in", async () => {
    const id = await ready("facts")
    expect((await call(`/api/import/open?id=${id}`)).work).toMatchObject({ defaults: {}, setup: false })
    await edit(id, (w) => {
      Object.assign(w, { defaults: { event: "demo-ctf", solved: "2026-10-24", written: "2026-11-01" }, setup: true })
      w.sections[0].chosen = true
    })
    expect((await drafts(id))[0]).toMatchObject({ event: { slug: "demo-ctf" }, errors: [], meta: { category: "crypto", points: 100, challengeAuthor: "Budi Contoh", solved: "2026-10-24", written: "2026-11-01" }, origins: { category: "document", solved: "default" } })
    await edit(id, (w) => {
      w.sections[1].chosen = true
      w.sections[0].meta.written = "2026-11-05"
    })
    // glass key says its own day, in jakarta time: half past eleven there is the next day here
    expect((await drafts(id))[1]).toMatchObject({ event: { slug: "demo-ctf" }, meta: { category: "misc", solved: "2026-10-26", solvedTime: "00:30", written: "2026-11-01" }, origins: { solved: "document" } })
    await edit(id, (w) => void Object.assign(w.defaults, { solved: "2026-10-23", written: "2026-11-02" }))
    await restart()
    expect((await drafts(id)).map((d: any) => [d.meta.solved, d.meta.written])).toEqual([["2026-10-23", "2026-11-05"], ["2026-10-26", "2026-11-02"]])
    // back to the shared one
    await edit(id, (w) => void delete w.sections[0].meta.written)
    expect((await drafts(id))[0].meta.written).toBe("2026-11-02")
    // a day that was emptied on purpose is not filled in again
    await edit(id, (w) => void ((w.sections[0].meta as any).solved = null))
    expect((await drafts(id))[0].meta.solved).toBeUndefined()
  })

  test("names of the people in the document stay out of the drafts' details, and are pointed at in the text", async () => {
    const id = await ready("facts")
    await edit(id, (w) => {
      Object.assign(w, { defaults: { eventName: "Fox Cup", stage: "final", start: "2026-10-24" } })
      w.sections[0].chosen = true
    })
    const [d] = await drafts(id)
    expect(d.warnings.some((w: any) => w.kind === "personal" && w.message.includes("Regi Dummy"))).toBe(true)
    await makeAll(id)
    const text = get("drafts/fox-cup/paper-boat/index.md")
    expect(text.split("---")[1]).toBe("\ntitle: Paper Boat\ncategory: crypto\nchallengeAuthor: Budi Contoh\npoints: 100\ndraft: true\n")
    // a prepared event is a folder for drafts, and no competition
    expect(get("drafts/fox-cup/event.yaml")).toBe("kind: competition\nname: Fox Cup\nstart: 2026-10-24\n")
    expect(get("data/activity/private/ctfd.json")).not.toContain("Fox Cup")
  })

  test("your solve record goes before the document, says so when they differ, and is not changed", async () => {
    const id = await ready("facts")
    const before = get("data/activity/private/ctfd.json")
    await edit(id, (w) => {
      Object.assign(w.sections[1], { chosen: true, solve: "abcdef" })
      w.defaults = { event: "demo-ctf" }
    })
    const [d] = await drafts(id)
    expect(d).toMatchObject({ meta: { category: "crypto", solved: "2026-05-01" }, origins: { category: "solve", solved: "solve" } })
    expect(d.meta.solvedTime).toBeUndefined()
    expect(d.warnings.filter((w: any) => w.kind === "field").length).toBe(2)
    await makeAll(id)
    expect(get("data/activity/private/ctfd.json")).toBe(before)
  })

  test("your names stay in the private settings", async () => {
    const id = await ready("facts")
    put("project/.studio/settings.json", JSON.stringify({ importerDir: "somewhere" }))
    expect(await call("/api/import/aliases", { aliases: [" regi  dummy ", "regi dummy", "dummyhandle", ""] })).toEqual({ aliases: ["regi dummy", "dummyhandle"] })
    expect(JSON.parse(get(".studio/settings.json"))).toEqual({ importerDir: "somewhere", aliases: ["regi dummy", "dummyhandle"] })
    const open = await call(`/api/import/open?id=${id}`)
    expect(open.aliases).toEqual(["regi dummy", "dummyhandle"])
    expect(open.work.sections.some((s: any) => s.chosen)).toBe(false)
    await edit(id, (w) => {
      w.sections[0].chosen = true
      w.defaults = { event: "demo-ctf" }
    })
    await makeAll(id)
    for (const file of every(root).filter((f) => f !== ".studio/settings.json")) expect(readFileSync(join(root, file), "latin1")).not.toContain("dummyhandle")
    for (const bad of [["x"], "me", [1]]) await expect(call("/api/import/aliases", { aliases: bad })).rejects.toMatchObject({ status: 400 })
    // a project that does not ignore the folder never gets them
    put("project/.gitignore", "/drafts/\n")
    await expect(call("/api/import/aliases", { aliases: ["other name"] })).rejects.toThrow()
    expect(get(".studio/settings.json")).not.toContain("other name")
  })

  test("a competition you already have is offered, also when its folder has another name", async () => {
    put("project/data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF 2026 Final", id: "demo-ctf-2026", folder: "demo-ctf", solves: [] }, { name: "Quiet Cup", solves: [] }]))
    const { events } = await call(`/api/import/open?id=${await ready("facts", "Quiet Cup.pdf")}`)
    expect(events).toMatchObject([{ slug: "demo-ctf", name: "Demo CTF", hasFolder: true, competition: "demo-ctf-2026" }, { slug: "quiet-cup", name: "Quiet Cup", competition: "quiet-cup" }])
  })

  test("nonsense in the shared details is not saved", async () => {
    const id = await ready()
    for (const defaults of [{ zone: "Mars/Olympus" }, { solved: 5 }, { written: "x".repeat(300) }]) await expect(edit(id, (w) => void ((w as any).defaults = defaults))).rejects.toMatchObject({ status: 400 })
  })

  test("an import from before all this still opens", async () => {
    const id = await ready()
    const path = join(importsDir(root), id, "work.json")
    const { defaults, setup, replaced, ...old } = JSON.parse(readFileSync(path, "utf8"))
    writeFileSync(path, JSON.stringify(old))
    expect((await call(`/api/import/open?id=${id}`)).work).toMatchObject({ defaults: {}, replaced: {} })
  })
})

describe("making the drafts", () => {
  test("private drafts, only what was chosen, and the import is gone afterwards", async () => {
    const id = await ready()
    const solves = get("data/activity/private/ctfd.json")
    await edit(id, (w) => {
      pick({ solve: "abcdef", meta: { solved: "2026-05-01", points: 100, tags: ["rsa"], cover: "./assets/picture-01.png", coverAlt: "a boat" } })(w)
      Object.assign(w.sections[1], { chosen: true, eventName: "Other Cup", meta: { category: "web" } })
    })
    expect((await makeAll(id)).drafts.map((d: any) => d.id)).toEqual(["demo-ctf/paper-boat", "other-cup/glass-key"])
    expect(every(join(root, "drafts"))).toEqual([
      "demo-ctf/event.yaml", "demo-ctf/existing/index.md", "demo-ctf/paper-boat/assets/picture-01.png", "demo-ctf/paper-boat/index.md", "other-cup/event.yaml", "other-cup/glass-key/index.md",
    ])
    const text = get("drafts/demo-ctf/paper-boat/index.md")
    expect(text).toStartWith("---\ntitle: Paper Boat\ncategory: crypto\nsolved: 2026-05-01\npoints: 100\ntags: [rsa]\n")
    expect(text).toContain("uid: solve:abcdef\ndraft: true\n---\n\nAuthor: Andi Contoh\n\n## Solution")
    expect(text).not.toMatch(/^date:/m)
    expect(get("drafts/other-cup/event.yaml")).toBe("kind: competition\nname: Other Cup\n")
    expect(get("drafts/other-cup/glass-key/index.md")).toContain(HELD_NOTE)

    // nothing from the section that was not chosen, and nothing of the source, anywhere in the project
    const everything = every(root).map((f) => readFileSync(join(root, f), "latin1")).join("\n")
    for (const word of ["NOT-MINE", "picture-03", "SOURCE-DOCUMENT", "picture-02.png"]) expect(everything).not.toContain(word)
    // what studio noted when it started, for the publishing page
    expect(every(join(root, ".studio")).filter((file) => file !== "publishing.json")).toEqual([])
    // solves and existing drafts are as they were
    expect(get("data/activity/private/ctfd.json")).toBe(solves)
    expect(get("drafts/demo-ctf/existing/index.md")).toEndWith("mine\n")

    // and it is an ordinary draft for the editor
    const doc = openWriteup(root, "demo-ctf/paper-boat")
    expect(doc).toMatchObject({ status: "draft", solve: "abcdef", meta: { title: "Paper Boat", points: 100 }, images: [{ name: "picture-01.png", used: true }] })
    saveWriteup(root, doc.id, { hash: doc.hash, body: `${doc.body}\nmore` }, time)
  })

  test("a held picture is only used when you say so", async () => {
    const id = await ready()
    await edit(id, (w) => {
      Object.assign(w.sections[1], { chosen: true, event: "demo-ctf", meta: { category: "web" } })
      w.shown.push("picture-02.png")
    })
    await makeAll(id)
    expect(get("drafts/demo-ctf/glass-key/index.md")).toContain("![a covered value](./assets/picture-01.png)")
    expect(readFileSync(join(root, "drafts/demo-ctf/glass-key/assets/picture-01.png"), "latin1")).toEndWith("picture-02.png")
  })

  test("a held picture is not handed out by accident, and your own can take its place", async () => {
    const id = await ready()
    const url = `/api/import/picture?id=${id}&name=picture-02.png`
    await expect(call(url)).rejects.toThrow("held back")
    expect((await call(`${url}&look=1`)).mime).toBe("image/png")
    const mine = new Uint8Array([...Buffer.from("89504e470d0a1a0a", "hex"), ...new TextEncoder().encode("MY-OWN-PICTURE")])
    await expect(call(url, document("ok"))).rejects.toThrow("not a picture")
    await expect(call(`/api/import/picture?id=${id}&name=nope.png`, mine)).rejects.toMatchObject({ status: 400 })
    const { name } = await call(url, mine)
    await edit(id, (w) => {
      Object.assign(w.sections[1], { chosen: true, event: "demo-ctf", meta: { category: "web" } })
      w.replaced["picture-02.png"] = name
    })
    // replacing it is not a permission to show the original
    expect((await call(`/api/import/picture?id=${id}&name=${name}`)).mime).toBe("image/png")
    for (const bad of ["../../x.png", "picture-02.png"]) await expect(edit(id, (w) => void (w.replaced["picture-02.png"] = bad))).rejects.toMatchObject({ status: 400 })
    await makeAll(id)
    expect(get("drafts/demo-ctf/glass-key/index.md")).toContain("![a covered value](./assets/picture-01.png)")
    expect(readFileSync(join(root, "drafts/demo-ctf/glass-key/assets/picture-01.png"), "latin1")).toEndWith("MY-OWN-PICTURE")
    for (const file of every(root)) expect(readFileSync(join(root, file), "latin1")).not.toContain("picture-02.png")
  })

  test("a page that is still being drawn does not get in the way of making drafts", async () => {
    const id = await ready("slowpage")
    await edit(id, pick())
    const page = call(`/api/import/page?id=${id}&page=1&width=900`).catch((e) => e)
    await Bun.sleep(300)
    expect((await makeAll(id)).leftover).toBe(false)
    expect((await page).status).toBe(409)
    expect(every(importsDir(root))).toEqual([])
  })

  test("what is left of an import that is over goes when studio starts", async () => {
    put("project/.studio/import/0123456789abcdef/source.pdf", "%PDF left behind")
    await restart()
    expect(every(importsDir(root))).toEqual([])
  })

  test("what you confirm is what you reviewed", async () => {
    const id = await ready()
    await edit(id, pick())
    const { token } = await call(`/api/import/review?id=${id}`)
    await expect(call("/api/import/create", { id, token })).rejects.toMatchObject({ status: 400 })
    await edit(id, (w) => void (w.sections[0].text += " changed"))
    await expect(call("/api/import/create", { id, token, confirm: true })).rejects.toMatchObject({ status: 409 })
    // someone else took the address after the review
    const second = await call(`/api/import/review?id=${id}`)
    put("project/drafts/demo-ctf/paper-boat/index.md", "---\ntitle: Theirs\ncategory: misc\ndraft: true\n---\n\ntheirs\n")
    await expect(call("/api/import/create", { id, token: second.token, confirm: true })).rejects.toMatchObject({ status: 409 })
    expect(get("drafts/demo-ctf/paper-boat/index.md")).toEndWith("theirs\n")
  })

  test("keeping the import open remembers what was already made", async () => {
    const id = await ready()
    await edit(id, pick())
    await makeAll(id, { keep: true })
    const { work } = await call(`/api/import/open?id=${id}`)
    expect(work.sections[0]).toMatchObject({ chosen: false, made: "demo-ctf/paper-boat" })
    await edit(id, (w) => void (w.sections[0].chosen = true))
    expect((await call(`/api/import/review?id=${id}`)).review.drafts[0].duplicates[0]).toMatchObject({ blocking: true })
  })

  test("a write that fails takes the whole batch out again, and the import stays", async () => {
    const id = await ready()
    await edit(id, (w) => {
      pick()(w)
      Object.assign(w.sections[1], { chosen: true, eventName: "Other Cup", meta: { category: "web" } })
    })
    const before = every(join(root, "drafts"))
    let n = 0
    expect(() => createDrafts(root, id, { token: review(root, id).token, now: time, onFile: () => { if (++n === 4) throw new Error("the disk is full") } })).toThrow("the disk is full. nothing was imported")
    expect(every(join(root, "drafts"))).toEqual(before)
    expect(existsSync(join(root, "drafts/other-cup"))).toBe(false)
    expect(pendingImport(root)).toBe(null)
    expect((await makeAll(id)).drafts).toHaveLength(2)
  })

  /** studio dies for real, in another process, while writing the third file */
  async function interrupted() {
    const id = await ready()
    await edit(id, (w) => {
      pick()(w)
      Object.assign(w.sections[1], { chosen: true, eventName: "Other Cup", meta: { category: "web" } })
    })
    const script = `import { createDrafts, review } from ${JSON.stringify(join(import.meta.dir, "../studio/services/import/drafts.ts"))}
      let n = 0
      createDrafts(process.argv[1], ${JSON.stringify(id)}, { token: review(process.argv[1], ${JSON.stringify(id)}).token, now: new Date(), onFile: () => { if (++n === 4) process.kill(process.pid, "SIGKILL") } })`
    const child = Bun.spawn([process.execPath, "-e", script, root], { stdout: "ignore", stderr: "ignore" })
    await child.exited
    expect((await call("/api/import")).pending).toMatchObject({ session: id, drafts: [{ id: "demo-ctf/paper-boat" }, { id: "other-cup/glass-key" }] })
    expect(existsSync(join(root, "drafts/demo-ctf/paper-boat/index.md"))).toBe(true)
    expect(existsSync(join(root, "drafts/other-cup/glass-key/index.md"))).toBe(false)
    // until you choose, neither a new batch nor a change to this one
    await expect(edit(id, () => {})).rejects.toMatchObject({ status: 409 })
    await expect(call("/api/import/create", { id, token: "x", confirm: true })).rejects.toMatchObject({ status: 409 })
    return id
  }

  test("stopped in the middle: finish it", async () => {
    const id = await interrupted()
    expect((await call("/api/import/recover", { direction: "finish" })).drafts).toHaveLength(2)
    expect(existsSync(join(root, "drafts/other-cup/glass-key/index.md"))).toBe(true)
    expect(existsSync(join(importsDir(root), id))).toBe(false)
    expect((await call("/api/import")).pending).toBe(null)
  })

  test("stopped in the middle: undo it, except what you changed since", async () => {
    const id = await interrupted()
    writeFileSync(join(root, "drafts/demo-ctf/paper-boat/index.md"), "---\ntitle: Mine now\ncategory: misc\ndraft: true\n---\n")
    expect(recoverImport(root, "undo")).toMatchObject({ left: ["drafts/demo-ctf/paper-boat/index.md"] })
    expect(get("drafts/demo-ctf/paper-boat/index.md")).toContain("Mine now")
    expect(existsSync(join(root, "drafts/other-cup"))).toBe(false)
    expect((await call(`/api/import/open?id=${id}`)).work.sections[0].chosen).toBe(true)
  })
})

test("the converter itself never lands in this repository", () => {
  const repo = join(import.meta.dir, "..")
  const files = ["studio", "scripts", "src", "public", "tests"].filter((d) => existsSync(join(repo, d)))
    .flatMap((d) => (readdirSync(join(repo, d), { recursive: true }) as string[]).map((f) => `${d}/${f.replaceAll("\\", "/")}`))
  expect(files.filter((f) => /\.(py|pyc|pyd|exe|dll|whl|pdf|docx)$|\/\.venv\//i.test(f))).toEqual([])
  expect(readFileSync(join(repo, "package.json"), "utf8")).not.toMatch(/mupdf|pandoc/i)
})
