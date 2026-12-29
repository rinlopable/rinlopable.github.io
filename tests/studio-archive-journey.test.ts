/*
  One whole journey, the way it is used: an old challenge is solved, its markdown
  is imported and the solve recorded with it, then edited, published, taken back,
  published again, and a second challenge of the same event is added. Made-up
  names only, through the same requests the pages send.
*/
import { archiveFor } from "../studio/app/capture-match.js"
import { emptyRow } from "../studio/services/competitions/rows"
import { solveList } from "../studio/services/writeups"
import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { calendarOf } from "../studio/services/calendar/read"
import { loadDashboard } from "../studio/services/dashboard"
import type { Work } from "../studio/services/import/sections"
import { plan, publish } from "../studio/services/publish"
import { collectStatistics } from "../studio/services/statistics/collect"
import { makeTemp } from "../studio/services/temp"
import { listWriteups, openWriteup, saveWriteup } from "../studio/services/writeups"

const PORT = 4995
const ORIGIN = `http://127.0.0.1:${PORT}`
const NOW = new Date("2026-11-05T04:00:00Z")
const EVENT = "archive-harbor-demo-2023"
let base = ""
let root = ""
let app: ReturnType<typeof createApp>
let auth: Record<string, string> = {}

const put = (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content))
}
async function call(path: string, body?: unknown) {
  const form = body instanceof FormData
  const response = await app.fetch(new Request(ORIGIN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { host: `127.0.0.1:${PORT}`, ...auth, ...(body !== undefined && { origin: ORIGIN }) },
    ...(body !== undefined && { body: form ? body : JSON.stringify(body) }),
  }))
  const data = (await response.json()) as any
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}

/** every file the website is made from */
function publicText(at = ""): string {
  return readdirSync(join(root, at), { withFileTypes: true }).map((item) => {
    const path = at ? `${at}/${item.name}` : item.name
    if ([".studio", "drafts", "data/activity/private"].includes(path)) return ""
    if (item.isDirectory()) return publicText(path)
    return path === ".gitignore" ? "" : readFileSync(join(root, path), "utf8")
  }).join("\n")
}

/** what every page would say now */
function counts(step: string) {
  const home = loadDashboard({ root, backupDir: join(base, "backups"), now: NOW })
  const { data } = collectStatistics(root, NOW)
  const calendar = calendarOf(root, NOW)
  const row = {
    step,
    website: home.totals.all,
    home: home.totals.all + home.kept,
    statistics: data.solves.reduce((n, s) => n + s.n, 0),
    competitions: home.totals.competitions,
    "calendar, 1 nov": calendar.rows.filter((r) => r.day === "2026-11-01").reduce((n, r) => n + r.count, 0),
    "write-ups": listWriteups(root).map((w) => w.status).join(", ") || "none",
  }
  if (process.env.NUMBERS) console.log(JSON.stringify(row))
  return [row.website, row.home, row.statistics, row.competitions, row["calendar, 1 nov"]]
}

async function ship(id: string, action: "publish" | "unpublish") {
  const review = plan(root, { id, action }, NOW)
  expect(review.review.checks.filter((c) => c.level === "error")).toEqual([])
  await publish({ id, action, root, backupDir: join(base, "backups"), token: review.token, now: NOW, build: async () => ({ ok: true, log: "" }) })
}

const MARKDOWN = "# Tide Clock\n\nwind it back an hour ^^\n"
async function upload() {
  const form = new FormData()
  form.append("files", new File([MARKDOWN], "tide-clock.md"))
  const { id } = await call("/api/import/markdown", form)
  const { session, work } = (await call(`/api/import/open?id=${id}`)) as { session: { rev: number }; work: Work }
  work.defaults = { eventName: "Harbor Demo 2023", solved: "2026-11-01" }
  work.setup = true
  for (const s of work.sections) Object.assign(s, { chosen: true, title: "Tide Clock", record: "archive", meta: { category: "crypto" } })
  await call("/api/import/save", { id, rev: session.rev, work })
  return { id, ...(await call(`/api/import/review?id=${id}`)) }
}

beforeAll(async () => {
  base = makeTemp("studio-journey-")
  root = join(base, "project")
  put(".gitignore", "/drafts/\ndata/activity/private/\n/.studio/\n")
  put("data/solved/tryhackme.json", { total: 124, categories: [["rooms", 124]], difficulty: [] })
  app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => NOW })
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
})
afterAll(() => {
  if (process.env.KEEP) {
    const { cpSync } = require("node:fs") as typeof import("node:fs")
    cpSync(join(root, "data"), join(process.env.KEEP, "data"), { recursive: true, filter: (at) => !at.replaceAll("\\", "/").includes("/private") })
    cpSync(join(root, "src"), join(process.env.KEEP, "src"), { recursive: true })
  }
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

test("an old challenge, from its markdown to the website and back", async () => {
  expect(counts("start")).toEqual([124, 124, 124, 0, 0])

  // imported, and the solve recorded in the same save
  const first = await upload()
  expect(first.review.ready).toBe(true)
  // one solve: the new archived event is not counted as one
  expect(await call("/api/import/create", { id: first.id, token: first.token, confirm: true })).toMatchObject({ solves: 1 })
  const [draft] = listWriteups(root)
  expect(draft).toMatchObject({ status: "draft", archive: true })
  expect(counts("imported with its solve")).toEqual([124, 125, 125, 0, 1])
  expect(publicText()).not.toMatch(/Tide Clock|Harbor/)

  // edited: nothing moves
  saveWriteup(root, draft.id, { hash: openWriteup(root, draft.id).hash, body: `${MARKDOWN}\nand then forward again\n` }, NOW)
  expect(counts("draft edited")).toEqual([124, 125, 125, 0, 1])

  // published: the article is public, its private event still adds nothing to the website's numbers
  await ship(draft.id, "publish")
  expect(counts("published")).toEqual([124, 125, 125, 0, 1])
  expect(publicText()).toContain("wind it back an hour")
  await ship(draft.id, "unpublish")
  expect(counts("unpublished")).toEqual([124, 125, 125, 0, 1])
  expect(publicText()).not.toMatch(/wind it back an hour/)
  await ship(draft.id, "publish")
  expect(counts("published again")).toEqual([124, 125, 125, 0, 1])

  // another challenge of the same event
  const practice = () => call("/api/practice")
  const save = async (op: unknown) => {
    const { base: at } = await practice()
    const planned = await call("/api/practice/plan", { op, base: at })
    return call("/api/practice/save", { op, base: at, token: planned.token, confirm: true })
  }
  const row = (name: string) => ({ row: { name, category: "forensics", day: "01/11/2026", time: "", difficulty: "", url: "", tags: "", notes: "asked the harbor master" } })
  await save({ type: "archive", platform: EVENT, rows: [row("Low Water")] })
  expect(counts("second challenge")).toEqual([124, 126, 126, 0, 2])
  expect(publicText()).not.toMatch(/Low Water|harbor master/)

  // neither can be recorded twice
  await expect(save({ type: "archive", platform: EVENT, rows: [row("Low Water")] })).resolves.toBeDefined()
  expect(counts("same solve again")).toEqual([124, 126, 126, 0, 2])
  const twice = await upload()
  expect(twice.review.ready).toBe(false)
  expect(JSON.stringify(twice.review.drafts[0])).toContain("already")

  // on the website: numbers and days, one line, no names
  await save({ type: "platform-edit", platform: EVENT, fields: { public: true } })
  expect(counts("counted on the website")).toEqual([126, 126, 126, 0, 2])
  const shown = JSON.parse(readFileSync(join(root, "data/practice.json"), "utf8"))
  expect(shown).toEqual([{ name: "ctf archive", icon: expect.any(String), total: 2, categories: expect.any(Array) }])
  expect(publicText()).not.toMatch(/Low Water|harbor master/)
  expect(readFileSync(join(root, "data/activity/practice.json"), "utf8")).not.toMatch(/Tide|Low|Harbor|harbor/)
})

const change = async (area: "practice" | "competitions", op: unknown) => {
  const { base: at } = await call(`/api/${area}`)
  const planned = await call(`/api/${area}/plan`, { op, base: at })
  return call(`/api/${area}/save`, { op, base: at, token: planned.token, confirm: true })
}
const waiting = (name: string) => ({ name, category: "misc", status: "want" })
const platformOf = async (name: string) => (await call("/api/practice")).backlog.find((t: any) => t.name === name).platform

test("an archived event typed with its year in the name is the same event", async () => {
  await change("practice", { type: "archive", event: { event: "Pier CTF", year: "2026" }, todo: [waiting("Rope")] })
  await change("practice", { type: "archive", event: { event: "Pier CTF 2026", year: "2026" }, todo: [waiting("Knot")] })
  await change("practice", { type: "archive", event: { event: "Pier CTF", year: "" }, todo: [waiting("Sail")] })
  expect(await platformOf("Knot")).toBe(await platformOf("Rope"))
  expect(await platformOf("Sail")).toBe(await platformOf("Rope"))
})

test("a solve of another year never lands in this year's archive", async () => {
  await change("competitions", { type: "create", fields: { name: "Pier CTF 2027" }, rows: [{ row: { ...emptyRow(), name: "Anchor", category: "misc", day: "01/11/2026" } }] })
  const solve = solveList(root).find((s) => s.name === "Anchor")!
  await change("practice", { type: "classify", uid: solve.uid, to: "archive" })
  const { platforms } = await call("/api/practice")
  expect(platforms.find((p: any) => p.items.some((i: any) => i.name === "Anchor")).name).toBe("Pier CTF 2027")
})

test("the page finds an archive the way the server does", () => {
  const platforms = [{ id: "a", name: "Pier CTF 2026", archive: { event: "Pier CTF", year: 2026 } }, { id: "b", name: "Quay 2025", archive: { event: "Quay 2025" } }]
  for (const [event, year, id] of [["Pier CTF", "2026", "a"], ["pier ctf 2026", "", "a"], ["Pier CTF 2026", "2026", "a"], ["Pier CTF", "", "a"], ["Quay", "2025", "b"], ["Pier CTF", "2027", undefined]] as const) {
    expect(archiveFor(platforms, event, year)?.id).toBe(id)
  }
})
