import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createApp } from "../studio/server/app"
import { parseFeed, REST_MS } from "../studio/services/upcoming/ctftime"
import { fromIcs, toIcs } from "../studio/services/upcoming/ics"
import { changesOf, conflictsOf, daysOf, hoursOf, instantIn, lasting, weekendOf, onWeekend, remindersOf, type Saved, stateOf } from "../studio/services/upcoming/model"
import { publishingRules, UPCOMING } from "../studio/services/upcoming/service"

const NOW = new Date("2026-12-22T04:00:00Z")
const at = (text: string) => Date.parse(text)
const saved = (more: Partial<Saved> = {}): Saved => ({ id: "u1", uid: "rv1@rinverse", name: "Demo CTF", status: "watching", source: { kind: "manual", at: NOW.toISOString() }, ...more })

describe("time zones", () => {
  test("wib and wita are an hour apart, and a clock time keeps its zone", () => {
    expect(instantIn("2026-12-25", "08:00", "Asia/Jakarta")?.iso).toBe("2026-12-25T01:00:00Z")
    expect(instantIn("2026-12-25", "08:00", "Asia/Makassar")?.iso).toBe("2026-12-25T00:00:00Z")
  })

  test("a jumped-over hour does not exist, a repeated one takes the first", () => {
    expect(instantIn("2027-03-28", "02:30", "Europe/Berlin")).toBeNull()
    expect(instantIn("2026-10-25", "02:30", "Europe/Berlin")).toEqual({ iso: "2026-10-25T00:30:00Z", twice: true })
    expect(instantIn("2026-11-01", "01:30", "America/New_York")?.iso).toBe("2026-11-01T05:30:00Z")
    expect(instantIn("2027-03-14", "03:00", "America/New_York")?.iso).toBe("2027-03-14T07:00:00Z")
  })

  test("over midnight, a month and a year, seen from where you are", () => {
    const e = { name: "x", start: "2026-12-31T15:00:00Z", end: "2027-01-01T16:00:00Z" }
    expect(daysOf(e, "Asia/Makassar")).toEqual(["2026-12-31", "2027-01-01"])
    expect(daysOf(e, "Asia/Jakarta")).toEqual(["2026-12-31", "2027-01-01"])
    expect(daysOf(e, "UTC")).toEqual(["2026-12-31", "2027-01-01"])
    // ends exactly at midnight: the next day is not part of it
    expect(daysOf({ name: "x", start: "2026-12-25T00:00:00Z", end: "2026-12-25T16:00:00Z" }, "Asia/Makassar")).toEqual(["2026-12-25"])
    expect(hoursOf(e, "UTC")).toBe(25)
    expect(onWeekend({ name: "x", start: "2026-12-25T18:00:00Z", end: "2026-12-25T20:00:00Z" }, "Asia/Makassar")).toBe(true)
  })

  test("a day without a clock time stays a day everywhere", () => {
    const e = { name: "x", start: "2026-12-25", end: "2026-12-26" }
    for (const zone of ["Asia/Jakarta", "America/Los_Angeles", "Pacific/Kiritimati"]) expect(daysOf(e, zone)).toEqual(["2026-12-25", "2026-12-26"])
  })

  test("what the clock says about it, and nothing when the end is unknown", () => {
    const e = { name: "x", start: "2026-12-22T00:00:00Z", end: "2026-12-23T00:00:00Z" }
    expect(stateOf(e, at("2026-12-21T23:59:00Z"), "UTC")).toBe("upcoming")
    expect(stateOf(e, NOW.getTime(), "UTC")).toBe("live")
    expect(stateOf(e, at("2026-12-23T00:00:00Z"), "UTC")).toBe("ended")
    expect(stateOf({ name: "x", start: e.start }, NOW.getTime(), "UTC")).toBe("started")
    expect(stateOf({ name: "x" }, NOW.getTime(), "UTC")).toBe("unknown")
    expect(stateOf({ ...e, called: "cancelled" }, NOW.getTime(), "UTC")).toBe("cancelled")
  })
})

test("this weekend, next weekend, and how long something lasts", () => {
  expect(weekendOf("2026-12-22")).toEqual(["2026-12-26", "2026-12-27"])
  expect(weekendOf("2026-12-27")).toEqual(["2026-12-26", "2026-12-27"])
  expect(weekendOf("2026-12-26", 1)).toEqual(["2027-01-02", "2027-01-03"])
  expect([90_000_000, 3_600_000, 5_400_000, 0].map(lasting)).toEqual(["1 day 1 hour", "1 hour", "1 hour 30 minutes", "1 minute"])
})

describe("conflicts and reminders", () => {
  const a = saved({ id: "a", start: "2026-12-26T00:00:00Z", end: "2026-12-27T00:00:00Z" })
  const b = saved({ id: "b", start: "2026-12-26T23:00:00Z", end: "2026-12-28T00:00:00Z" })

  test("overlaps are found, touching ends and skipped ones are not", () => {
    expect(conflictsOf([a, b], NOW.getTime(), "UTC")).toEqual([{ a: "a", b: "b", maybe: false, ms: 3_600_000 }])
    expect(conflictsOf([a, { ...b, start: a.end! }], NOW.getTime(), "UTC")).toEqual([])
    expect(conflictsOf([a, { ...b, status: "skipped" }], NOW.getTime(), "UTC")).toEqual([])
    expect(conflictsOf([a, { ...b, start: "2026-12-26", end: undefined }], NOW.getTime(), "UTC")[0].maybe).toBe(true)
  })

  test("only the latest due reminder speaks, once, and a moved date speaks again", () => {
    const e = saved({ start: "2026-12-23T00:00:00Z", reminders: [{ what: "start", before: 4320 }, { what: "start", before: 1440 }, { what: "start", before: 60 }, { what: "start", before: 1440 }] })
    const first = remindersOf([e], {}, NOW.getTime(), "UTC")
    expect(first.due.map((r) => r.before)).toEqual([1440])
    expect(first.later.map((r) => r.before)).toEqual([60])
    const key = first.due[0].key
    expect(remindersOf([e], { [key]: "dismissed" }, NOW.getTime(), "UTC").due).toEqual([])
    expect(remindersOf([e], { [key]: "2026-12-22T05:00:00Z" }, NOW.getTime(), "UTC").due).toEqual([])
    expect(remindersOf([e], { [key]: "2026-12-22T03:00:00Z" }, NOW.getTime(), "UTC").due).toHaveLength(1)
    expect(remindersOf([{ ...e, start: "2026-12-23T01:00:00Z" }], { [key]: "dismissed" }, NOW.getTime(), "UTC").due).toHaveLength(1)
  })

  test("what you missed is said, for a while. registration is quiet once you are in", () => {
    const e = saved({ start: "2026-12-21T00:00:00Z", regDeadline: "2026-12-23", reminders: [{ what: "start", before: 60 }, { what: "registration", before: 4320 }] })
    const due = remindersOf([e], {}, NOW.getTime(), "UTC").due
    expect(due.map((r) => [r.what, r.missed])).toEqual([["start", true], ["registration", false]])
    expect(remindersOf([{ ...e, status: "registered" }], {}, NOW.getTime(), "UTC").due.map((r) => r.what)).toEqual(["start"])
    expect(remindersOf([e], {}, at("2027-03-01T00:00:00Z"), "UTC").due).toEqual([])
  })
})

const event = saved({
  uid: "3540@ctftime.org", name: "Carbon, the; CTF \\ one — with a very long name that has to be folded over more than one line of the file", organizer: "Demo Team",
  start: "2026-12-25T08:00:00Z", end: "2026-12-27T22:59:00Z", regDeadline: "2026-12-24", writeupDeadline: "2027-01-03T16:00:00Z",
  website: "https://ctf.example/", location: "Spain", format: "Jeopardy", ctftimeId: 3540, ctftimeUrl: "https://ctftime.org/event/3540/",
  notes: "PRIVATE-NOTE", status: "registered", competition: "PRIVATE-LINK", eligibility: "PRIVATE-NOT-EXPORTED",
})

describe("calendar files", () => {
  test("there and back again, without anything of yours", () => {
    const { text, entries } = toIcs([event], { deadlines: true, now: NOW })
    expect(entries).toBe(3)
    for (const secret of ["PRIVATE", "registered", event.id + "\r"]) expect(text).not.toContain(secret)
    for (const line of text.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    const [back] = fromIcs(text, "UTC").events
    expect(back.uid).toBe(event.uid)
    for (const key of ["name", "organizer", "start", "end", "regDeadline", "writeupDeadline", "website", "location", "format", "ctftimeId"] as const) expect(back.fields[key]).toBe(event[key] as never)
    expect(changesOf(event, back.fields).filter((c) => c.field !== "ctftimeUrl")).toEqual([])
  })

  test("day entries end the morning after, and come back as the same days", () => {
    const { text } = toIcs([saved({ start: "2026-12-31", end: "2027-01-01" })], { deadlines: false, now: NOW })
    expect(text).toContain("DTSTART;VALUE=DATE:20261231")
    expect(text).toContain("DTEND;VALUE=DATE:20270102")
    expect(fromIcs(text, "UTC").events[0].fields).toMatchObject({ start: "2026-12-31", end: "2027-01-01" })
  })

  test("zones, cancellations, repeats and unsafe links", () => {
    const file = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a@x", "SUMMARY:Zoned (Jeopardy)", "DTSTART;TZID=Asia/Jakarta:20261225T080000", "DURATION:PT24H", "URL:javascript:alert(1)", "STATUS:CANCELLED", "BEGIN:VALARM", "SUMMARY:not this", "END:VALARM", "END:VEVENT",
      "BEGIN:VEVENT", "UID:b@x", "SUMMARY:Floating", "DTSTART;TZID=W. Europe Standard Time:20261225T080000", "END:VEVENT",
      "BEGIN:VEVENT", "UID:c@x", "SUMMARY:Weekly", "DTSTART:20261225T080000Z", "RRULE:FREQ=WEEKLY", "END:VEVENT", "END:VCALENDAR"].join("\r\n")
    const { events, warnings } = fromIcs(file, "Asia/Makassar")
    expect(events.map((e) => e.fields)).toEqual([
      { name: "Zoned", format: "Jeopardy", start: "2026-12-25T01:00:00Z", end: "2026-12-26T01:00:00Z", called: "cancelled" },
      { name: "Floating", start: "2026-12-25T00:00:00Z" },
    ])
    expect(warnings.join(" ")).toContain("repeating")
    expect(warnings.join(" ")).toContain("no zone")
    expect(() => fromIcs("<html>", "UTC")).toThrow("not a calendar file")
  })
})

const item = (id: number, start = "20261225T080000") => `<item><title>Feed CTF ${id} &amp; friends</title><link>https://ctftime.org/event/${id}</link><description>&lt;b&gt;x&lt;/b&gt;</description><guid>https://ctftime.org/event/${id}</guid><start_date>${start}</start_date><finish_date>20261227T225900</finish_date><url>https://ctf${id}.example/</url><ctftime_url>/event/${id}</ctftime_url><format_text>Jeopardy</format_text><restrictions>Open</restrictions><location></location><onsite>False</onsite><organizers>[{"id": 1, "name": "Demo Team"}]</organizers></item>`
const feed = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.join("")}</channel></rss>`

test("the feed gives what it says and nothing more", () => {
  expect(parseFeed(feed(item(7)))).toEqual([{ uid: "7@ctftime.org", fields: {
    name: "Feed CTF 7 & friends", ctftimeId: 7, ctftimeUrl: "https://ctftime.org/event/7/", format: "Jeopardy", eligibility: "Open", website: "https://ctf7.example/",
    start: "2026-12-25T08:00:00Z", end: "2026-12-27T22:59:00Z", mode: "online", organizer: "Demo Team",
  } }])
  expect(() => parseFeed("<html>busy</html>")).toThrow("not the feed")
})

describe("in studio", () => {
  let root: string
  let clock: Date
  let asked: string[]
  let answer: () => Response | Promise<Response>
  let call: (path: string, body?: unknown) => Promise<{ status: number; body: any }>

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "studio-up-"))
    mkdirSync(join(root, "data/activity/private"), { recursive: true })
    writeFileSync(join(root, ".gitignore"), "data/activity/private/\n/drafts/\n/.studio/\n")
    clock = NOW
    asked = []
    answer = () => new Response(feed(item(7), item(8, "20261230T080000")))
    const app = createApp({ root, backupDir: join(root, "..", "none"), port: 4994, now: () => clock, net: { get: async (url) => { asked.push(url); return answer() }, bases: { ctftime: "https://feed.example" } } })
    const headers: Record<string, string> = { host: "127.0.0.1:4994", origin: "http://127.0.0.1:4994" }
    const code = app.newCode()
    const session = (await (await app.fetch(new Request("http://127.0.0.1:4994/api/session", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ code }) }))).json()) as { token: string; csrf: string }
    Object.assign(headers, { authorization: `Bearer ${session.token}`, "x-studio-csrf": session.csrf, "content-type": "application/json" })
    call = async (path, body) => {
      const r = await app.fetch(new Request(`http://127.0.0.1:4994/api/upcoming${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined }))
      return { status: r.status, body: (await r.json()) as any }
    }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const view = async () => (await call("")).body
  const change = async (op: unknown) => {
    const { base } = await view()
    const plan = await call("/plan", { op, base })
    if (plan.status !== 200) return plan
    return call("/save", { op, base, token: plan.body.token, confirm: true })
  }
  const fields = (more = {}) => ({ name: "Demo CTF", zone: "Asia/Jakarta", start: { day: "2026-12-26", time: "09:00" }, end: { day: "2026-12-27", time: "09:00" }, ...more })
  const events = async () => (await view()).events as Saved[]

  test("looking writes nothing. add, edit, delete and undo", async () => {
    expect(await view()).toMatchObject({ events: [], base: "" })
    expect(existsSync(join(root, UPCOMING))).toBe(false)
    expect((await change({ type: "add", fields: fields({ regDeadline: { day: "2026-12-24", time: "" } }) })).status).toBe(200)
    const [one] = await events()
    expect(one).toMatchObject({ start: "2026-12-26T02:00:00Z", regDeadline: "2026-12-24", status: "watching", zone: "Asia/Jakarta" })
    const edited = await change({ type: "edit", id: one.id, fields: fields({ name: "Demo CTF finals" }) })
    expect((await events())[0]).toMatchObject({ name: "Demo CTF finals", uid: one.uid })
    expect((await events())[0].regDeadline).toBeUndefined()
    await call("/undo", { version: edited.body.undo.version, base: (await view()).base })
    expect((await events())[0]).toMatchObject({ name: "Demo CTF", regDeadline: "2026-12-24" })
    await change({ type: "delete", id: one.id })
    expect(await events()).toEqual([])
  })

  test("nonsense is refused and nothing is written", async () => {
    for (const bad of [{ website: "javascript:alert(1)" }, { end: { day: "2026-12-25", time: "" } }, { start: { day: "2026-02-30", time: "" } }, { zone: "Mars/Base" }, { name: "" }, { token: "x" }]) {
      expect((await change({ type: "add", fields: fields(bad) })).status).toBe(400)
    }
    expect(existsSync(join(root, UPCOMING))).toBe(false)
  })

  test("two tabs: the second is told", async () => {
    const { base } = await view()
    await change({ type: "add", fields: fields() })
    expect((await call("/plan", { op: { type: "add", fields: fields() }, base })).status).toBe(409)
  })

  test("a damaged file is left alone", async () => {
    writeFileSync(join(root, UPCOMING), "{ broken")
    expect((await view()).problem).toContain("damaged")
    expect((await change({ type: "add", fields: fields() })).status).toBe(400)
    expect(readFileSync(join(root, UPCOMING), "utf8")).toBe("{ broken")
  })

  test("status, reminders and dismissing are one call, other things are not", async () => {
    await change({ type: "add", fields: fields() })
    const [one] = await events()
    const quick = async (op: unknown) => call("/quick", { op, base: (await view()).base })
    await quick({ type: "status", id: one.id, status: "registered" })
    await quick({ type: "remind", id: one.id, reminders: [{ what: "start", before: 60 }, { what: "start", before: 60 }] })
    await quick({ type: "done", key: `${one.id}|start|60|x`, until: "dismissed" })
    expect((await events())[0]).toMatchObject({ status: "registered", reminders: [{ what: "start", before: 60 }] })
    expect((await quick({ type: "delete", id: one.id })).status).toBe(400)
  })

  test("ctftime: only when asked, not too often, cached when it cannot be reached", async () => {
    await view()
    expect(asked).toEqual([])
    expect((await call("/refresh", {})).body.ctftime.events).toHaveLength(2)
    expect(asked).toEqual(["https://feed.example/event/list/upcoming/rss/"])
    expect((await call("/refresh", {})).status).toBe(400)
    clock = new Date(NOW.getTime() + REST_MS)
    answer = () => { throw new Error("offline") }
    expect((await call("/refresh", {})).body.ctftime).toMatchObject({ error: "it could not be reached", fetched: NOW.toISOString(), events: expect.any(Array) })
    expect((await view()).ctftime.events).toHaveLength(2)
    clock = new Date(NOW.getTime() + 2 * REST_MS)
    answer = () => new Response("", { status: 302, headers: { location: "https://elsewhere.example/" } })
    await call("/refresh", {})
    expect(asked.some((u) => u.includes("elsewhere"))).toBe(false)
  })

  test("saving from ctftime, and news that never overwrites what is yours", async () => {
    await call("/refresh", {})
    await call("/quick", { op: { type: "discover", ctftimeId: 7 }, base: "" })
    let [one] = await events()
    expect(one).toMatchObject({ uid: "7@ctftime.org", source: { kind: "ctftime" } })
    await change({ type: "edit", id: one.id, fields: { name: one.name, zone: "UTC", start: { day: "2026-12-25", time: "10:00" }, end: { day: "2026-12-27", time: "22:59" }, notes: "my note" } })
    clock = new Date(NOW.getTime() + REST_MS)
    answer = () => new Response(feed(item(7, "20261226T080000")))
    await call("/refresh", {})
    ;[one] = await events()
    const cached = (await view()).ctftime.events[0]
    expect(changesOf(one, cached.fields).find((c) => c.field === "start")).toMatchObject({ before: "2026-12-25T10:00:00Z", after: "2026-12-26T08:00:00Z", yours: true })
    await change({ type: "source", id: one.id, take: [] })
    ;[one] = await events()
    expect(one).toMatchObject({ start: "2026-12-25T10:00:00Z", notes: "my note" })
    expect(changesOf(one, cached.fields).filter((c) => c.field === "start")).toEqual([])
    // gone from the feed is not gone from your list
    clock = new Date(NOW.getTime() + 2 * REST_MS)
    answer = () => new Response(feed())
    await call("/refresh", {})
    expect(await events()).toHaveLength(1)
  })

  test("importing twice adds once, and a moved date is shown first", async () => {
    const file = toIcs([event], { deadlines: true, now: NOW }).text
    await change({ type: "ics", text: file })
    await change({ type: "ics", text: file })
    expect(await events()).toHaveLength(1)
    const moved = toIcs([{ ...event, start: "2026-12-26T08:00:00Z", called: "cancelled" }], { deadlines: false, now: NOW }).text
    const { base } = await view()
    const plan = (await call("/plan", { op: { type: "ics", text: moved }, base })).body.preview
    expect(plan.items[0]).toMatchObject({ kind: "changed", take: true })
    expect(plan.items[0].lines.map((l: any) => l.field).sort()).toEqual(["called", "start"])
    await change({ type: "ics", text: moved, take: { [event.uid]: ["called"] } })
    expect((await events())[0]).toMatchObject({ start: event.start, called: "cancelled" })
  })

  test("export leaves out what is private, and linking needs a real record", async () => {
    await change({ type: "add", fields: fields({ notes: "PRIVATE-NOTE" }) })
    const [one] = await events()
    const out = (await call("/export", { ids: [one.id], deadlines: true })).body
    expect(out.text).toContain("SUMMARY:Demo CTF")
    expect(out.text).not.toContain("PRIVATE")
    expect((await change({ type: "link", id: one.id, competition: "nothing" })).status).toBe(400)
  })
})

test("publishing is warned by the hour, the embargo and your own note", () => {
  const root = mkdtempSync(join(tmpdir(), "studio-rules-"))
  try {
    mkdirSync(join(root, "data/activity/private"), { recursive: true })
    const save = (...events: Saved[]) => writeFileSync(join(root, UPCOMING), JSON.stringify({ events, done: {} }))
    save(saved({ name: "Demo CTF", end: "2026-12-22T10:00:00Z", embargo: "2026-12-30", publishNote: "no flags" }))
    const open = publishingRules(root, "demo-ctf", undefined, NOW)
    expect(open.endKnown).toBe(true)
    expect(open.warnings).toHaveLength(3)
    expect(open.warnings.join(" ")).toContain("2026-12-22 18:00")
    expect(publishingRules(root, "demo-ctf", undefined, new Date("2027-01-01T00:00:00Z")).warnings).toEqual([expect.stringContaining("no flags")])
    // a link to the record counts before the name does
    save(saved({ name: "Other words", competition: "demo-record", end: "2026-12-22T10:00:00Z" }))
    expect(publishingRules(root, "demo-ctf", "demo-record", NOW).warnings).toHaveLength(1)
    expect(publishingRules(root, "demo-ctf", undefined, NOW)).toEqual({ warnings: [], endKnown: false })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
