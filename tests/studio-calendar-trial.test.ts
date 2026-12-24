// the local test you run yourself against your own calendar. everything here is made up:
// the address, the feed, the store and the network
import { afterEach, expect, test } from "bun:test"
import { checkAddress, startTrial, trialReport } from "../studio/services/calendar/trial"
import type { SecretStore } from "../studio/services/calendar/vault"

const KEY = "private-0123456789abcdef0123456789abcdef"
const ADDRESS = `https://calendar.google.com/calendar/ical/abc123%40group.calendar.google.com/${KEY}/basic.ics`
const feed = (stamp = "20261224T000000Z", time = "200000") => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:rinverse · CTF", "X-WR-TIMEZONE:Asia/Makassar",
  "BEGIN:VEVENT", "UID:ev1@google.com", `DTSTAMP:${stamp}`, `DTSTART;TZID=Asia/Makassar:20261225T${time}`, "SUMMARY:RVTEST one", "ORGANIZER:mailto:me@example.com", "END:VEVENT",
  "BEGIN:VEVENT", "UID:ev2@google.com", `DTSTAMP:${stamp}`, "DTSTART:20261226T100000Z", "SUMMARY:dentist", "DESCRIPTION:private thing", "END:VEVENT",
  "BEGIN:VEVENT", "UID:ev3@google.com", "DTSTART;TZID=Asia/Makassar:20261228T193000", "RRULE:FREQ=WEEKLY;COUNT=2", "SUMMARY:[PRACTICE] RVTEST weekly", "END:VEVENT",
  "END:VCALENDAR", ""].join("\r\n")
const now = new Date("2026-12-24T02:00:00Z")

test("only the secret address of one google calendar is taken", () => {
  expect(checkAddress(`  ${ADDRESS}\n`)).toBe(ADDRESS)
  for (const bad of [ADDRESS.replace("https", "http"), ADDRESS.replace("calendar.google.com", "evil.example"), ADDRESS.replace(KEY, "public"), `${ADDRESS}?x=1`, ADDRESS.replace("//", "//a:b@"), "nonsense"]) {
    expect(() => checkAddress(bad)).toThrow()
    try { checkAddress(bad) } catch (e) { expect(String(e)).not.toContain(KEY) }
  }
})

test("the report shows your test events only, and nothing that opens the calendar", () => {
  const report = trialReport(feed(), ADDRESS, now)
  const text = JSON.stringify(report.shareable)
  expect(report.shareable.events.map((e) => e.title)).toEqual(["RVTEST one", "[PRACTICE] RVTEST weekly", "[PRACTICE] RVTEST weekly"])
  expect(report.shareable.others).toBe(1)
  for (const secret of [KEY, "abc123", "dentist", "private thing", "example.com", "ev1@", "rinverse · CTF"]) expect(text).not.toContain(secret)
  expect(report.shareable.lines.join("\n")).toContain("DTSTART;TZID=Asia/Makassar:20261225T200000")
})

test("a new stamp is not a change, a new time is", () => {
  const at = (stamp: string, time?: string) => trialReport(feed(stamp, time), ADDRESS, now).signature
  expect(at("20261224T010000Z")).toBe(at("20261224T000000Z"))
  expect(at("20261224T000000Z", "210000")).not.toBe(at("20261224T000000Z"))
})

test("links carry the calendar and the event, never the key", () => {
  const { links } = trialReport(feed(), ADDRESS, now)
  const one = links[0]
  expect(one.day).toBe("https://calendar.google.com/calendar/r/day/2026/12/25")
  expect(atob(new URL(one.event!).searchParams.get("eid")!)).toBe("ev1 abc123@group.calendar.google.com")
  // one of a series is named by its own time
  expect(atob(new URL(links[1].event!).searchParams.get("eid")!)).toBe("ev3_20261228T113000Z abc123@group.calendar.google.com")
  expect(JSON.stringify(links)).not.toContain(KEY)
})

let running: { stop(): void } | undefined
afterEach(() => running?.stop())

function start(fetcher: (url: string, init?: RequestInit) => Promise<Response> = async () => new Response(feed())) {
  const kept = new Map<string, string>()
  const store: SecretStore = {
    get: async (o) => kept.get(o.name) ?? null,
    set: async (o) => void kept.set(o.name, o.value),
    delete: async (o) => kept.delete(o.name),
  }
  const trial = startTrial({ store, fetcher: fetcher as typeof fetch, now: () => now })
  running = trial
  const url = new URL(trial.url)
  const call = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${url.origin}${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { "x-trial-key": url.hash.slice(3), origin: url.origin, ...headers } })
  return { url, call, kept }
}

test("it listens on this computer only, and asks for the key from the terminal", async () => {
  const { url, call } = start()
  expect(url.hostname).toBe("127.0.0.1")
  expect((await call("/api/state", undefined, { "x-trial-key": "wrong" })).status).toBe(403)
  expect((await call("/api/forget", {}, { origin: "https://evil.example" })).status).toBe(403)
  expect((await call("/api/state", undefined, { host: "evil.example" })).status).toBe(403)
  const page = await (await fetch(url.origin)).text()
  expect(page).not.toContain(url.hash.slice(3))
})

test("save, check, forget: the address never comes back", async () => {
  const { call, kept } = start()
  const seen: string[] = []
  const say = async (r: Response) => { seen.push(await r.text()); return JSON.parse(seen.at(-1)!) }
  expect(await say(await call("/api/state"))).toEqual({ saved: false })
  await say(await call("/api/save", { address: ADDRESS }))
  expect([...kept.values()]).toEqual([ADDRESS])
  expect((await say(await call("/api/check", {}))).report.shareable.events).toHaveLength(3)
  await say(await call("/api/forget", {}))
  expect(kept.size).toBe(0)
  expect(seen.join()).not.toContain(KEY)
})

test("a failing network does not repeat the address", async () => {
  const { call } = start(async (url) => { throw new Error(`could not reach ${url}`) })
  await call("/api/save", { address: ADDRESS })
  const text = await (await call("/api/check", {})).text()
  expect(text).not.toContain(KEY)
  expect(text).toContain("could not reach google")
})

test("redirects are not followed", async () => {
  let asked: RequestInit | undefined
  const { call } = start(async (_, init) => { asked = init; return new Response("", { status: 404 }) })
  await call("/api/save", { address: ADDRESS })
  expect(await (await call("/api/check", {})).text()).toContain("404")
  expect(asked!.redirect).toBe("error")
})
