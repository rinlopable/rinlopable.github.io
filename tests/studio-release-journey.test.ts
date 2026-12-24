/*
  One made-up year's end, every kind of record in it, and the numbers each page
  must say about it, counted by hand. Same requests the pages send.
*/
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { emptyRow as ctfRow } from "../studio/services/competitions/rows"
import { loadHome } from "../studio/services/home"
import { emptyRow } from "../studio/services/practice/rows"
import { statisticsView } from "../studio/services/statistics/routes"
import { makeTemp } from "../studio/services/temp"
import { listWriteups, openWriteup, solveList } from "../studio/services/writeups"

const PORT = 4991
const ORIGIN = `http://127.0.0.1:${PORT}`
// still the last day of the year in london, already the new one in makassar
const NOW = new Date("2026-12-31T20:00:00Z")
let base = ""
let root = ""
let app: ReturnType<typeof createApp>
let auth: Record<string, string> = {}

const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content))
}
async function call(path: string, body?: unknown) {
  const response = await app.fetch(new Request(ORIGIN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { host: `127.0.0.1:${PORT}`, ...auth, ...(body !== undefined && { origin: ORIGIN }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
  const data = (await response.json()) as any
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}
const save = async (area: "practice" | "competitions" | "upcoming", op: unknown) => {
  const { base: at } = await call(`/api/${area}`)
  const planned = await call(`/api/${area}/plan`, { op, base: at })
  return call(`/api/${area}/save`, { op, base: at, token: planned.token, confirm: true })
}
const ship = async (id: string, action: "publish" | "unpublish") => {
  const { token, review } = await call("/api/publish/plan", { id, action })
  expect(review.checks.filter((c: { level: string }) => c.level === "error")).toEqual([])
  const done = await call("/api/publish/run", { id, action, token, confirm: true })
  expect(done.ok).toBe(true)
}

const home = () => loadHome({ root, backupDir: join(base, "backups"), now: NOW, imports: () => [] })
const stats = (query = "range=all") => statisticsView(root, NOW, new URLSearchParams(query))
const EXPECTED = { total: 107, elsewhere: 0, practice: 105, archive: 2, competition: 2, played: 1, website: 106 }

beforeAll(async () => {
  base = makeTemp("studio-release-")
  root = join(base, "project")
  put(".gitignore", "/drafts/\ndata/activity/private/\n/.studio/\n")
  put("data/solved/tryhackme.json", { total: 100, categories: [["rooms", 100]], difficulty: [] })
  app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => NOW, build: async () => ({ ok: true, log: "" }) })
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }

  const practice = (name: string, category: string, day: string) => ({ row: { ...emptyRow(), name, category, day } })
  // two on the last day of 2026, one with no day at all
  await save("practice", { type: "add", platform: "portswigger", rows: [practice("Alpha Lab", "web", "31/12/2026"), practice("Beta Lab", "web", "31/12/2026"), practice("Gamma Lab", "web", "")] })
  await save("practice", { type: "archive", event: { event: "Harbor Demo", year: "2023" }, rows: [practice("Tide Clock", "crypto", "31/12/2026")] })
  await save("practice", { type: "archive", event: { event: "Paper Kite", year: "2025" }, rows: [practice("Box Kite", "web", "01/01/2027")] })
  await save("practice", { type: "platform-edit", platform: "archive-paper-kite-2025", fields: { public: true } })
  const solved = (name: string) => ({ row: { ...ctfRow(), name, category: "pwn", day: "01/01/2027" } })
  await save("competitions", { type: "create", fields: { name: "Lantern Demo CTF" }, rows: [solved("Lamp"), solved("Wick")] })
  await call("/api/writeups", { title: "Only A Draft", category: "notes", event: "notes" })
})
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("one dataset, the same numbers everywhere", () => {
  test("home, statistics and the calendar", () => {
    expect(home().numbers).toEqual(EXPECTED)
    expect(stats().figures).toMatchObject({ total: 107, practice: 105, competition: 2, competitions: 1, published: 0 })
    // one practice solve without a day, and the 100 known only as a total
    expect(stats().undated).toBe(101)
    expect(stats("range=y&year=2026").figures).toMatchObject({ total: 3, practice: 3, competition: 0 })
    expect(stats("range=y&year=2027").figures).toMatchObject({ total: 3, practice: 1, competition: 2, competitions: 1 })
    // the undated one is counted and never given a day
    expect(home().days["2026-12-31"]?.n).toBe(3)
    expect(home().days["2027-01-01"]?.n).toBe(3)
    expect(Object.values(home().days).reduce((n, d) => n + d.n, 0)).toBe(6)
  })

  test("recording the same ones again changes nothing", async () => {
    const again = (name: string) => ({ row: { ...emptyRow(), name, category: "web", day: "31/12/2026" } })
    await save("practice", { type: "add", platform: "portswigger", rows: [again("Alpha Lab")] }).catch(() => {})
    await save("practice", { type: "archive", platform: "archive-harbor-demo-2023", rows: [again("Tide Clock")] }).catch(() => {})
    await save("competitions", { type: "add", event: solveList(root).find((s) => s.name === "Lamp")!.event!, rows: [{ row: { ...ctfRow(), name: "Lamp", category: "pwn", day: "01/01/2027" } }] }).catch(() => {})
    expect(home().numbers).toEqual(EXPECTED)
  })

  test("publishing, unpublishing and publishing again never count a solve twice", async () => {
    const lamp = solveList(root).find((s) => s.name === "Lamp")!
    const { id } = await call("/api/competitions/draft", { uid: lamp.uid })
    const open = openWriteup(root, id)
    await call("/api/writeups/save", { id, hash: open.hash, body: "## how\n\nlight the lamp ^^\n", meta: { ...open.meta, description: "made up" } })
    expect(home().numbers).toEqual(EXPECTED)
    for (const action of ["publish", "unpublish", "publish"] as const) {
      await ship(id, action)
      expect(home().numbers).toEqual(EXPECTED)
    }
    // published on the day it was in your zone, not on the solve's day and not utc's
    const article = listWriteups(root).find((w) => w.id === id)!
    expect(article.published).toStartWith("2027-01-01")
    expect(solveList(root).filter((s) => s.name === "Lamp")).toHaveLength(1)
  })

  test("a write-up on an archived solve is not a competition", async () => {
    const platform = (await call("/api/practice")).platforms.find((p: any) => p.id === "archive-paper-kite-2025")
    await save("practice", { type: "draft", platform: platform.id, ref: platform.items[0].ref })
    const draft = listWriteups(root).find((w) => w.title === "Box Kite")!
    expect(draft.archive).toBe(true)
    const open = openWriteup(root, draft.id)
    await call("/api/writeups/save", { id: draft.id, hash: open.hash, body: "## how\n\nfly it ^^\n", meta: { ...open.meta, description: "made up" } })
    await ship(draft.id, "publish")
    expect(home().numbers).toEqual(EXPECTED)
    expect(stats().figures).toMatchObject({ total: 107, competition: 2, competitions: 1, published: 2 })
  })

  test("what the website is made from has the totals and none of the private names", () => {
    const read = (path: string) => readFileSync(join(root, path), "utf8")
    const files = ["data/practice.json", "data/competitions.json", "data/activity/practice.json"].map(read).join("\n")
    expect(files).not.toMatch(/Alpha|Beta|Gamma|Tide|Harbor/)
  })

  test("a competition that is only scheduled counts for nothing, today's included", async () => {
    const days = home().days
    const on = (name: string, day: string) => ({ name, zone: "Asia/Makassar", start: { day, time: "01:00" }, end: { day, time: "09:00" } })
    await save("upcoming", { type: "add", fields: on("Running Right Now CTF", "2027-01-01") })
    await save("upcoming", { type: "add", fields: on("Next Week CTF", "2027-01-08") })
    expect((await call("/api/upcoming")).events).toHaveLength(2)
    expect(home().numbers).toEqual(EXPECTED)
    expect(home().days).toEqual(days)
    expect(stats().figures).toMatchObject({ total: 107, competition: 2, competitions: 1 })
  })

  test("publishing several at once adds articles, never solves", async () => {
    const items = []
    for (const title of ["Batch One", "Batch Two"]) {
      const { id } = await call("/api/writeups", { title, category: "notes", event: "notes" })
      const open = openWriteup(root, id)
      await call("/api/writeups/save", { id, hash: open.hash, body: "## how\n\nwords ^^\n", meta: { ...open.meta, description: "made up" } })
      items.push({ id, action: "publish" })
    }
    const { token } = await call("/api/publish/batch/plan", { items })
    expect((await call("/api/publish/batch/run", { items, token, confirm: true })).ok).toBe(true)
    expect(home().numbers).toEqual(EXPECTED)
    expect(stats().figures).toMatchObject({ total: 107, competition: 2, published: 4 })
  })

  test("a backup brings everything back byte for byte, and the same numbers", async () => {
    await call("/api/capture/start", { key: "capture-0001", title: "Half Done", category: "web", kind: "practice", state: "solved", platform: "portswigger" })
    const draft = listWriteups(root).find((w) => w.title === "Only A Draft")!
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")
    mkdirSync(join(root, dirname(draft.path), "assets"), { recursive: true })
    writeFileSync(join(root, dirname(draft.path), "assets/shot.png"), png)

    const everything = () => {
      const paths = [".studio/captures.json"]
      for (const top of ["drafts", "data", "src/content"]) {
        for (const path of new Bun.Glob("**/*").scanSync({ cwd: join(root, top), dot: false })) paths.push(`${top}/${path.replaceAll("\\", "/")}`)
      }
      return Object.fromEntries(paths.sort().map((path) => [path, readFileSync(join(root, path)).toString("base64")]))
    }
    const before = everything()
    for (const part of ["drafts/", "data/activity/private/upcoming.json", ".studio/captures.json", "assets/shot.png", "src/content/writeups/"]) {
      expect(Object.keys(before).some((path) => path.includes(part))).toBe(true)
    }

    const { id } = await call("/api/backups", {})
    for (const gone of ["drafts", "data", "src/content", ".studio/captures.json"]) rmSync(join(root, gone), { recursive: true, force: true })
    const { token } = await call(`/api/backups/${id}`)
    await call(`/api/backups/${id}/restore`, { token, confirm: true })

    expect(everything()).toEqual(before)
    expect(home().numbers).toEqual(EXPECTED)
    expect((await call("/api/capture")).captures).toHaveLength(1)
    expect((await call("/api/upcoming")).events).toHaveLength(2)
  })
})
