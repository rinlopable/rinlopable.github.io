/*
  One dataset, counted by hand, then read by everything that says a number.

  solve                                   recorded in          write-ups       counts
  ──────────────────────────────────────  ───────────────────  ──────────────  ──────
  paper boat     practice, picoctf        picoctf list         1, linked       1
  tin drum       practice, picoctf        picoctf list         none            1
  lantern        practice, picoctf        picoctf list         1, in the       1 practice,
                                                               dummy ctf        0 competition
                                                               folder
  old vault      ctf archive              archived event       1, linked       1 practice
  cage           competition, dummy ctf   competition list     2, both linked  1
  kite           competition, dummy ctf   competition list     none            1
  stray          competition, other ctf   nowhere              1               1

  practice 4 (paper boat, tin drum, lantern, old vault)
  competition 3 (cage, kite, stray)
  total 7, two competitions taken part in (dummy ctf, other ctf)
  write-ups published 7: the six above and one "notes" article, which is no solve
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { collect, parseEntries, type WriteupSource } from "../src/lib/activity"
import { ANSWERS, PAGE_HELP } from "../studio/app/help-text.js"
import { createApp } from "../studio/server/app"
import { createSafeFs } from "../studio/server/safe-fs"
import { calendarOf } from "../studio/services/calendar/read"
import { yearSummary } from "../studio/services/calendar/view"
import { emptyRow as ctfRow } from "../studio/services/competitions/rows"
import { competitionsOf, type Op as CtfOp, planChange, saveChange } from "../studio/services/competitions/service"
import { loadDashboard, statistics } from "../studio/services/dashboard"
import { loadHome } from "../studio/services/home"
import { emptyRow } from "../studio/services/practice/rows"
import { type Op, planPractice, practiceOf, savePractice } from "../studio/services/practice/service"
import { plan, publish, type Request as Ask } from "../studio/services/publish"
import { collectStatistics } from "../studio/services/statistics/collect"
import { report } from "../studio/services/statistics/engine"
import { makeTemp, removeTemp } from "../studio/services/temp"
import { listWriteups, openWriteup, saveWriteup } from "../studio/services/writeups"

const NOW = new Date("2026-12-22T03:00:00Z")
const SLOW = 60_000

let dir = ""
let root = ""
const backups = () => join(dir, "backups")
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")

function practice(op: Op) {
  const { base } = practiceOf(root, NOW)
  const { token, preview } = planPractice(root, op, base, NOW)
  expect(preview.errors).toEqual([])
  savePractice({ root, backupDir: backups(), op, base, token, now: NOW })
}
function compete(op: CtfOp) {
  const { base } = competitionsOf(root, NOW)
  const { token, preview } = planChange(root, op, base, NOW)
  expect(preview.errors).toEqual([])
  saveChange({ root, backupDir: backups(), op, base, token, now: NOW })
}
async function apply(ask: Ask) {
  const { token, review } = plan(root, ask, NOW)
  expect(review.checks.filter((c) => c.level === "error")).toEqual([])
  const result = await publish({ ...ask, root, backupDir: backups(), now: NOW, token, build: async () => ({ ok: true, log: "" }) })
  expect(result.ok).toBe(true)
}

const draft = (id: string, category: string, more = "") =>
  put(`drafts/${id}/index.md`, `---\ntitle: ${id.split("/")[1].replaceAll("-", " ")}\ncategory: ${category}\nsolved: 2026-12-10\n${more}draft: true\n---\n\nmade up.\n`)
const folder = (slug: string, name: string, kind: string) => put(`drafts/${slug}/event.yaml`, `name: ${name}\nkind: ${kind}\n`)
const day = (name: string, category: string) => ({ ...emptyRow(), name, category, day: "10/12/2026" })

const refOf = (platform: string, name: string) =>
  (practiceOf(root, NOW).platforms.find((p) => p.id === platform)!.items.find((i) => i.name === name) as { ref: string }).ref
const solveUid = (name: string) => competitionsOf(root, NOW).events.flatMap((e) => e.solves).find((s) => s.name === name)!.uid!

async function build() {
  practice({ type: "add", platform: "picoctf", rows: ["paper boat", "tin drum", "lantern"].map((name) => ({ row: day(name, "Cryptography") })) })
  compete({ type: "create", fields: { name: "Dummy CTF", folder: "dummy-ctf" }, rows: ["cage", "kite"].map((name) => ({ row: { ...ctfRow(), name, category: "crypto", day: "10/12/2026" } })) })
  folder("picoctf", "picoCTF", "platform")
  folder("dummy-ctf", "Dummy CTF", "competition")
  folder("other-ctf", "Other CTF", "competition")
  folder("diary", "Diary", "independent")

  draft("picoctf/paper-boat", "crypto")
  practice({ type: "link", platform: "picoctf", ref: refOf("picoctf", "paper boat"), writeup: "picoctf/paper-boat" })
  draft("dummy-ctf/lantern", "crypto")
  practice({ type: "link", platform: "picoctf", ref: refOf("picoctf", "lantern"), writeup: "dummy-ctf/lantern" })
  practice({ type: "archive", event: { event: "Old CTF", public: true }, rows: [{ row: day("old vault", "Cryptography") }], then: { draft: true } })
  draft("dummy-ctf/cage", "crypto", `uid: solve:${solveUid("cage")}\n`)
  draft("other-ctf/stray", "web")
  draft("diary/a-note", "notes")

  const archived = listWriteups(root).find((w) => w.title === "old vault")!.id
  saveWriteup(root, archived, { hash: openWriteup(root, archived).hash, body: "made up.\n" }, NOW)
  for (const id of ["picoctf/paper-boat", "dummy-ctf/lantern", archived, "dummy-ctf/cage", "diary/a-note"]) await apply({ id, action: "publish" })
  await apply({ id: "other-ctf/stray", action: "publish", solve: "none" })
  // a second article about the same solve. studio will not publish one, a hand-written file can
  put("src/content/writeups/dummy-ctf/cage-again/index.md", `---\ntitle: cage, another way\ncategory: crypto\nsolved: 2026-12-10\ndate: 2026-12-22\nuid: solve:${solveUid("cage")}\n---\n\nmade up.\n`)
  return archived
}

/** every place that says a number, asked at once */
function numbers() {
  const home = loadHome({ root, backupDir: backups(), now: NOW, imports: () => [] }).numbers!
  const site = statistics(createSafeFs(root), NOW)
  const { data } = collectStatistics(root, NOW)
  const all = report(data, { range: "all" })
  const events = competitionsOf(root, NOW).events
  const rows = calendarOf(root, NOW).rows
  const calendar = yearSummary(rows, 2026)
  // the website's calendar is built from the public files and published articles alone
  const live = listWriteups(root).filter((w) => w.status === "published")
  const sources: WriteupSource[] = live.map((w) => ({ id: w.id, href: `/writeups/${w.id}`, title: w.title, group: w.group, category: w.category, uid: w.uid, archive: w.archive, solved: w.solved, published: w.published }))
  const entries = createSafeFs(root).list("activity").flatMap((path) => parseEntries(JSON.parse(text(path))))
  const publicSolves = collect(entries, sources, "2026-12-22").records.filter((r) => r.kind === "solve").reduce((n, r) => n + r.count, 0)
  // a count can come out right by losing one and doubling another, so the names are compared too
  const bare = (names: (string | undefined)[]) => names.map((n) => n?.replace(", another way", "")).sort()
  return {
    calendarNames: bare(rows.filter((r) => r.kind === "solve").map((r) => r.name)),
    calendarSplit: Object.fromEntries(["practice", "competition"].map((g) => [g, rows.filter((r) => r.kind === "solve" && r.group === g).length])),
    competitionNames: bare(data.solves.filter((s) => s.group === "competition").map((s) => s.name)),
    home: { total: home.total, practice: home.practice, competition: home.competition, played: home.played },
    website: site.totals,
    statistics: { total: all.figures.total, practice: all.figures.practice, competition: all.figures.competition, played: all.figures.competitions },
    practicePage: practiceOf(root, NOW).platforms.reduce((n, p) => n + p.total, 0),
    competitionsPage: events.reduce((n, e) => n + e.solves.length, 0),
    calendar: { solves: calendar.solves, played: calendar.played },
    publicCalendar: publicSolves,
  }
}

const HAND = {
  calendarNames: ["cage", "kite", "lantern", "old vault", "paper boat", "stray", "tin drum"],
  competitionNames: ["cage", "kite", "stray"],
  calendarSplit: { practice: 4, competition: 3 },
  home: { total: 7, practice: 4, competition: 3, played: 2 },
  website: { all: 7, practice: 4, competitions: 3 },
  statistics: { total: 7, practice: 4, competition: 3, played: 2 },
  practicePage: 4,
  /** only what is in the competition list: stray is known from its article */
  competitionsPage: 2,
  calendar: { solves: 7, played: 0 },
  publicCalendar: 7,
}

beforeEach(() => {
  dir = makeTemp("studio-counts-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
})
afterEach(() => removeTemp(dir))

describe("counted by hand", () => {
  test("every page says the same seven", async () => {
    await build()
    expect(numbers()).toEqual(HAND)
  }, SLOW)

  test("update, unpublish and publish again change no solve number", async () => {
    const archived = await build()
    // studio will not touch an article while a second one carries its id. the hand-written one goes
    rmSync(join(root, "src/content/writeups/dummy-ctf/cage-again"), { recursive: true })
    for (const id of ["picoctf/paper-boat", "dummy-ctf/lantern", archived, "dummy-ctf/cage", "other-ctf/stray"]) {
      saveWriteup(root, id, { hash: openWriteup(root, id).hash, body: "made up, and better.\n" }, NOW)
      await apply({ id, action: "update" })
      expect(numbers()).toEqual(HAND)
    }
    for (const id of ["picoctf/paper-boat", "dummy-ctf/lantern", archived]) {
      await apply({ id, action: "unpublish" })
      expect(numbers()).toEqual(HAND)
      await apply({ id, action: "publish" })
      expect(numbers()).toEqual(HAND)
    }
    // stray is known only from its article: it leaves with it and comes back once
    await apply({ id: "other-ctf/stray", action: "unpublish" })
    expect(numbers().website).toEqual({ all: 6, practice: 4, competitions: 2 })
    await apply({ id: "other-ctf/stray", action: "publish", solve: "none" })
    expect(numbers()).toEqual(HAND)
  }, SLOW)

  test("what google has planned is never counted, past or coming", async () => {
    await build()
    const kept = new Map<string, string>()
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:CTF", "X-WR-TIMEZONE:Asia/Makassar",
      ...[["a", "Planned CTF", "20261201T010000Z"], ["b", "[PRACTICE] paper boat", "20261210T010000Z"], ["c", "[WRITE] cage", "20261227T010000Z"], ["d", "Coming CTF", "20261228T010000Z"]]
        .flatMap(([uid, title, at]) => ["BEGIN:VEVENT", `UID:${uid}@google.com`, `DTSTART:${at}`, `SUMMARY:${title}`, "END:VEVENT"]),
      "END:VCALENDAR", ""].join("\r\n")
    const app = createApp({ root, backupDir: backups(), port: 4993, now: () => NOW, feed: (async () => new Response(ics)) as unknown as typeof fetch,
      secrets: { get: async (o) => kept.get(o.name) ?? null, set: async (o) => void kept.set(o.name, o.value), delete: async (o) => kept.delete(o.name) } })
    const headers: Record<string, string> = { host: "127.0.0.1:4993", origin: "http://127.0.0.1:4993", "content-type": "application/json" }
    const post = (path: string, body: unknown) => app.fetch(new Request(`http://127.0.0.1:4993/api${path}`, { method: "POST", headers, body: JSON.stringify(body) }))
    const session = (await (await post("/session", { code: app.newCode() })).json()) as { token: string; csrf: string }
    Object.assign(headers, { authorization: `Bearer ${session.token}`, "x-studio-csrf": session.csrf })
    const connected = await post("/google/connect", { address: `https://calendar.google.com/calendar/ical/dummy%40group.calendar.google.com/private-${"0".repeat(32)}/basic.ics` })
    expect(connected.status).toBe(200)
    expect(numbers()).toEqual(HAND)
    // seven solves solved on the 10th, seven articles published on the 22nd, and nothing google said
    expect(loadDashboard({ root, backupDir: backups(), now: NOW }).activity).toEqual({ "2026-12-10": 7, "2026-12-22": 7 })
  }, SLOW)
})

describe("what studio says about the difference", () => {
  const answer = ANSWERS.find((a) => a.q === "why does a total look different?")!.steps.join(" ")
  const places = { home: PAGE_HELP.home.counts, statistics: PAGE_HELP.statistics.counts, "help center": answer }
  for (const [place, words] of Object.entries(places)) {
    test(`${place} explains both directions`, () => {
      expect(words).toContain("a solve without a day is in the totals but not on the calendar")
      expect(words).toContain("can be on the calendar without being in the totals")
      expect(words).toContain("log by hand")
      expect(words).toContain("outside a competition")
    })
  }
})

describe("what is not the same number, and why", () => {
  test("an article with a solved date and no record, outside a competition: on the calendar, in no total", async () => {
    folder("diary", "Diary", "independent")
    draft("diary/alone", "web")
    await apply({ id: "diary/alone", action: "publish" })
    const found = numbers()
    expect([found.calendar.solves, found.publicCalendar]).toEqual([1, 1])
    expect([found.home.total, found.website.all, found.statistics.total]).toEqual([0, 0, 0])
  }, SLOW)

  test("an article already published in a competition folder cannot be quietly linked to practice", async () => {
    practice({ type: "add", platform: "picoctf", rows: [{ row: day("moth", "Cryptography") }] })
    folder("dummy-ctf", "Dummy CTF", "competition")
    draft("dummy-ctf/moth", "crypto")
    await apply({ id: "dummy-ctf/moth", action: "publish" })
    const { base } = practiceOf(root, NOW)
    const link: Op = { type: "link", platform: "picoctf", ref: refOf("picoctf", "moth"), writeup: "dummy-ctf/moth" }
    expect(() => planPractice(root, link, base, NOW)).toThrow("unpublish it first")
    // the way it says, and it is one solve
    await apply({ id: "dummy-ctf/moth", action: "unpublish" })
    practice(link)
    await apply({ id: "dummy-ctf/moth", action: "publish" })
    expect(numbers().website).toEqual({ all: 1, practice: 1, competitions: 0 })
  }, SLOW)

  test("an article nobody linked, about a solve typed in with the same name: both count, and it is asked about", async () => {
    put("data/activity/manual.json", JSON.stringify([{ id: "m1", day: "2026-12-10", source: "other", kind: "solve", count: 1, title: "alone" }]))
    folder("diary", "Diary", "independent")
    draft("diary/alone", "web")
    await apply({ id: "diary/alone", action: "publish" })
    expect(numbers().calendar.solves).toBe(2)
    expect(calendarOf(root, NOW).looks.filter((l) => /^(twins|twice):/.test(l.key))).toHaveLength(1)
  }, SLOW)
})
