// one-way sync with google calendar, end to end. the address, the calendar, the store
// and the network are all made up, and the project is a temporary one
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createApp } from "../studio/server/app"
import { GOOGLE } from "../studio/services/calendar/google"
import { sessionWatch } from "../studio/services/calendar/items"
import { calendarOf } from "../studio/services/calendar/read"
import type { SecretStore } from "../studio/services/calendar/vault"
import { makeTemp, removeTemp } from "../studio/services/temp"
import { remindersOf, type Saved } from "../studio/services/upcoming/model"
import { UPCOMING } from "../studio/services/upcoming/service"

const KEY = "private-00000000000000000000000000000000"
const ADDRESS = `https://calendar.google.com/calendar/ical/dummy%40group.calendar.google.com/${KEY}/basic.ics`
const START = new Date("2026-12-24T02:00:00Z")

type Ev = { uid: string; title: string; at?: string; end?: string; more?: string[] }
const ics = (events: Ev[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:CTF", "X-WR-TIMEZONE:Asia/Makassar",
  ...events.flatMap((e) => ["BEGIN:VEVENT", `UID:${e.uid}`, `DTSTART${e.at?.length === 8 ? ";VALUE=DATE" : ""}:${e.at ?? "20261226T010000Z"}`, ...(e.end ? [`DTEND:${e.end}`] : []), `SUMMARY:${e.title}`, ...(e.more ?? []), "END:VEVENT"]),
  "END:VCALENDAR", ""].join("\r\n")

const LANTERN: Ev = { uid: "a@google.com", title: "Lantern CTF 2027", at: "20261226T010000Z", end: "20261227T010000Z", more: ["LOCATION:online"] }
const REG: Ev = { uid: "b@google.com", title: "[reg] lantern ctf 2027", at: "20261225T155900Z" }
const WU: Ev = { uid: "c@google.com", title: "[WU] Lantern CTF 2027", at: "20270103" }
const PRACTICE: Ev = { uid: "d@google.com", title: "[Practice] web night", at: "20261228T113000Z", end: "20261228T130000Z" }
const WRITE: Ev = { uid: "e@google.com", title: "[WRITE] heap notes", at: "20261229T020000Z", end: "20261229T030000Z" }
const ALL = [LANTERN, REG, WU, PRACTICE, WRITE]

let root: string
let backups: string
let clock: Date
let calendar: Ev[]
let network: () => Response | Promise<Response>
let asked: number
let kept: Map<string, string>
let store: SecretStore
let call: (path: string, body?: unknown) => Promise<{ status: number; body: any; text: string }>

async function start(secrets: SecretStore | undefined) {
  const app = createApp({ root, backupDir: backups, port: 4993, now: () => clock, secrets, feed: (async () => { asked++; return network() }) as unknown as typeof fetch })
  const headers: Record<string, string> = { host: "127.0.0.1:4993", origin: "http://127.0.0.1:4993", "content-type": "application/json" }
  const session = (await (await app.fetch(new Request("http://127.0.0.1:4993/api/session", { method: "POST", headers, body: JSON.stringify({ code: app.newCode() }) }))).json()) as { token: string; csrf: string }
  Object.assign(headers, { authorization: `Bearer ${session.token}`, "x-studio-csrf": session.csrf })
  call = async (path, body) => {
    const r = await app.fetch(new Request(`http://127.0.0.1:4993/api${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined }))
    const text = await r.text()
    return { status: r.status, body: JSON.parse(text), text }
  }
}

beforeEach(async () => {
  root = makeTemp("studio-gcal-")
  backups = makeTemp("studio-gcal-bk-")
  mkdirSync(join(root, "data/activity/private"), { recursive: true })
  writeFileSync(join(root, ".gitignore"), "data/activity/private/\n/drafts/\n/.studio/\n")
  clock = START
  calendar = ALL
  asked = 0
  network = () => new Response(ics(calendar))
  kept = new Map()
  store = { get: async (o) => kept.get(o.name) ?? null, set: async (o) => void kept.set(o.name, o.value), delete: async (o) => kept.delete(o.name) }
  await start(store)
})
afterEach(() => {
  removeTemp(root)
  rmSync(backups, { recursive: true, force: true })
})

const connect = async () => call("/google/connect", { address: ADDRESS })
/** a minute on, and asked for by hand */
const sync = async () => {
  clock = new Date(clock.getTime() + 61_000)
  return call("/google/sync", { manual: true })
}
const google = async () => (await call("/google")).body
const events = async () => (await call("/upcoming")).body.events as Saved[]
const one = async (name: string) => (await events()).find((e) => e.name === name)!
const change = async (op: unknown) => {
  const { base } = (await call("/upcoming")).body
  const plan = await call("/upcoming/plan", { op, base })
  return call("/upcoming/save", { op, base, token: plan.body.token, confirm: true })
}
const quick = async (op: unknown) => call("/upcoming/quick", { op, base: (await call("/upcoming")).body.base })
const everyFile = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? everyFile(join(dir, f.name)) : [readFileSync(join(dir, f.name), "latin1")]))

describe("connecting", () => {
  test("the address goes into the store and nowhere else", async () => {
    const done = await connect()
    expect(done.status).toBe(200)
    expect(done.body.calendar).toBe("CTF")
    expect([...kept.values()]).toEqual([ADDRESS])
    const said = [done.text, (await call("/google")).text, (await call("/upcoming")).text, (await call("/settings")).text, (await call("/settings/export")).text]
    for (const text of [...said, ...everyFile(root), ...everyFile(backups)]) expect(text).not.toContain(KEY)
  })

  test("a wrong address, or one google refuses, is not kept", async () => {
    expect((await call("/google/connect", { address: "https://evil.example/basic.ics" })).status).toBe(400)
    expect(asked).toBe(0)
    network = () => new Response("", { status: 404 })
    const refused = await connect()
    expect(refused.status).toBe(400)
    expect(refused.body.error).toContain("404")
    expect(refused.text).not.toContain(KEY)
    expect(kept.size).toBe(0)
  })

  test("without a secret store nothing is offered and nothing is asked", async () => {
    await start(undefined)
    expect(await google()).toMatchObject({ available: false, connected: false })
    expect((await connect()).status).toBe(400)
    expect((await sync()).status).toBe(400)
    expect(asked).toBe(0)
  })

  test("disconnect forgets the address and keeps what came. reconnect does not double it", async () => {
    await connect()
    await call("/google/disconnect", {})
    expect(kept.size).toBe(0)
    expect(await google()).toMatchObject({ connected: false })
    expect(await events()).toHaveLength(1)
    expect((await google()).sessions).toHaveLength(2)
    await connect()
    expect(await events()).toHaveLength(1)
    expect((await google()).sessions).toHaveLength(2)
  })

  test("what came can be removed after disconnecting. what you worked on stays", async () => {
    calendar = [...ALL, { uid: "f@google.com", title: "Mine Now", at: "20261230T000000Z" }]
    await connect()
    await quick({ type: "status", id: (await one("Mine Now")).id, status: "registered" })
    await call("/google/disconnect", {})
    await call("/google/act", { type: "clear" })
    expect((await events()).map((e) => e.name)).toEqual(["Mine Now"])
    expect((await google()).sessions).toEqual([])
  })
})

describe("what comes in", () => {
  test("prefixes decide what each event is, whatever their case", async () => {
    await connect()
    expect(await events()).toHaveLength(1)
    expect(await one("Lantern CTF 2027")).toMatchObject({
      start: "2026-12-26T01:00:00Z", end: "2026-12-27T01:00:00Z", location: "online", status: "watching",
      regDeadline: "2026-12-25T15:59:00Z", writeupDeadline: "2027-01-03", source: { kind: "google" },
      google: { event: "a@google.com", reg: "b@google.com", wu: "c@google.com" },
    })
    expect((await google()).sessions.map((s: any) => [s.kind, s.name])).toEqual([["practice", "web night"], ["write", "heap notes"]])
  })

  test("the same calendar again changes nothing, and two syncs at once add once", async () => {
    await connect()
    const before = readFileSync(join(root, UPCOMING), "utf8")
    await Promise.all([sync(), sync()])
    expect(readFileSync(join(root, UPCOMING), "utf8")).toBe(before)
    expect((await google()).sessions).toHaveLength(2)
  })

  test("a moved event moves, and keeps your status, notes and reminders", async () => {
    await connect()
    const mine = await one("Lantern CTF 2027")
    await quick({ type: "status", id: mine.id, status: "registered" })
    await quick({ type: "remind", id: mine.id, reminders: [{ what: "start", before: 60 }] })
    await change({ type: "edit", id: mine.id, fields: { name: "typed over", zone: "Asia/Makassar", start: { day: "2027-05-01", time: "" }, notes: "bring snacks" } })
    // google owns the name and the times
    expect(await one("Lantern CTF 2027")).toMatchObject({ notes: "bring snacks", start: "2026-12-26T01:00:00Z" })
    calendar = [{ ...LANTERN, title: "Lantern CTF 2027 finals", at: "20261226T030000Z" }, REG, WU]
    await sync()
    expect(await events()).toHaveLength(1)
    expect(await one("Lantern CTF 2027 finals")).toMatchObject({ id: mine.id, start: "2026-12-26T03:00:00Z", status: "registered", notes: "bring snacks", reminders: [{ what: "start", before: 60 }] })
  })

  test("a competition you added yourself is taken over, not doubled", async () => {
    await change({ type: "add", fields: { name: "lantern ctf 2027", zone: "Asia/Makassar", start: { day: "2026-12-26", time: "09:00" }, notes: "mine" } })
    await connect()
    expect(await events()).toHaveLength(1)
    expect(await one("Lantern CTF 2027")).toMatchObject({ notes: "mine", google: { event: "a@google.com" } })
  })

  test("a file you exported from studio into google comes back as the same one", async () => {
    await change({ type: "add", fields: { name: "Exported Cup", zone: "Asia/Makassar", start: { day: "2026-12-30", time: "09:00" } } })
    const mine = await one("Exported Cup")
    calendar = [{ uid: mine.uid, title: "Exported Cup renamed", at: "20261230T010000Z" }, { uid: `${mine.uid}-registration`, title: "registration closes: Exported Cup", at: "20261229" }]
    await connect()
    expect(await events()).toHaveLength(1)
    expect((await events())[0]).toMatchObject({ id: mine.id, name: "Exported Cup renamed", regDeadline: "2026-12-29" })
  })

  test("when it is not clear which one is meant, you are asked, and it is remembered", async () => {
    await change({ type: "add", fields: { name: "Lantern CTF 2027", zone: "Asia/Makassar", start: { day: "2027-01-20", time: "" } } })
    calendar = [LANTERN]
    await connect()
    expect(await events()).toHaveLength(1)
    const [ask] = (await google()).review
    expect(ask).toMatchObject({ key: "a@google.com", name: "Lantern CTF 2027", candidates: [{ name: "Lantern CTF 2027", start: "2027-01-20" }] })
    await call("/google/act", { type: "choose", key: ask.key, with: "new" })
    await sync()
    expect(await events()).toHaveLength(2)
    expect((await google()).review).toEqual([])
  })

  test("one of a weekly series is its own competition, and a cancelled one says so", async () => {
    calendar = [{ uid: "w@google.com", title: "Weekly CTF", at: "20261225T120000Z", more: ["RRULE:FREQ=WEEKLY;COUNT=3"] }]
    await connect()
    expect((await events()).map((e) => e.google!.event)).toEqual(["w@google.com/2026-12-25T12:00:00Z", "w@google.com/2027-01-01T12:00:00Z", "w@google.com/2027-01-08T12:00:00Z"])
    calendar = [calendar[0], { uid: "w@google.com", title: "Weekly CTF", at: "20270101T120000Z", more: ["RECURRENCE-ID:20270101T120000Z", "STATUS:CANCELLED"] }]
    await sync()
    expect((await events()).map((e) => e.called)).toEqual([undefined, "cancelled", undefined])
  })

  test("an event can be classified another way, and the choice stays", async () => {
    calendar = [{ uid: "g@google.com", title: "heap revision", at: "20261230T000000Z" }]
    await connect()
    await call("/google/act", { type: "kind", key: "g@google.com", kind: "practice" })
    await sync()
    expect(await events()).toEqual([])
    expect((await google()).sessions).toMatchObject([{ name: "heap revision", kind: "practice" }])
  })

  test("a note on a session stays through changes", async () => {
    await connect()
    await call("/google/act", { type: "note", key: "d@google.com", text: "xss first" })
    calendar = [LANTERN, { ...PRACTICE, at: "20261229T113000Z", end: "20261229T130000Z" }]
    await sync()
    expect((await google()).sessions.find((s: any) => s.key === "d@google.com")).toMatchObject({ note: "xss first", start: "2026-12-29T11:30:00Z" })
  })

  test("removing one from google in studio hides it. taking that back brings it back", async () => {
    await connect()
    const mine = await one("Lantern CTF 2027")
    const done = await change({ type: "delete", id: mine.id })
    await sync()
    expect(await events()).toEqual([])
    await call("/upcoming/undo", { version: done.body.undo.version, base: (await call("/upcoming")).body.base })
    await sync()
    expect((await events()).map((e) => e.id)).toEqual([mine.id])
  })

  test("nothing scheduled counts as activity, and nothing is written outside private files", async () => {
    calendar = [{ uid: "p@google.com", title: "Past CTF", at: "20261201T000000Z", end: "20261202T000000Z" }]
    await connect()
    expect(calendarOf(root, clock).rows).toEqual([])
    expect((await events())[0].status).toBe("watching")
    expect(readdirSync(join(root, "data"))).toEqual(["activity"])
    expect(readdirSync(join(root, "data/activity"))).toEqual(["private"])
  })
})

describe("reminders for practice and writing", () => {
  test("kept here, one per session, through a sync, and due like any other", async () => {
    await connect()
    const key = () => (google().then((g) => g.sessions.find((s: { kind: string }) => s.kind === "practice").key) as Promise<string>)
    const id = await key()
    expect((await call("/google/act", { type: "remind", key: id, before: 1440 })).status).toBe(200)
    await sync()
    const seen = await google()
    expect(seen.sessions.find((s: { key: string }) => s.key === id).reminder).toBe(1440)
    const at = Date.parse("2026-12-28T11:00:00Z")
    const { due } = remindersOf(sessionWatch(seen.sessions), seen.done, at, "Asia/Makassar")
    expect(due.map((r) => [r.id, r.name, r.what])).toEqual([[`google:${id}`, "web night", "start"]])

    expect((await call("/google/act", { type: "done", key: due[0].key, until: "dismissed" })).status).toBe(200)
    const after = await google()
    expect(remindersOf(sessionWatch(after.sessions), after.done, at, "Asia/Makassar").due).toEqual([])

    await call("/google/act", { type: "remind", key: id, before: null })
    expect(sessionWatch((await google()).sessions)).toEqual([])
    expect((await events()).every((e) => !e.reminders)).toBe(true)
  })

  test("only for a session, only the offered lengths", async () => {
    await connect()
    const comp = (await one("Lantern CTF 2027")).google!.event!
    const { key } = (await google()).sessions[0]
    for (const op of [{ type: "remind", key: comp, before: 60 }, { type: "remind", key: "nope", before: 60 }, { type: "remind", key, before: 7 }, { type: "done", key: "google:nope|start|60|x", until: "dismissed" }, { type: "done", key: `google:${key}|start|60|x`, until: "whenever" }]) {
      expect((await call("/google/act", op)).status).toBe(400)
    }
  })
})

describe("when something goes wrong", () => {
  test("a failed sync keeps everything and says why, without the address. the next one recovers", async () => {
    await connect()
    const { synced } = await google()
    network = () => { throw new Error(`getaddrinfo ENOTFOUND ${ADDRESS}`) }
    const failed = await sync()
    expect(failed.status).toBe(200)
    expect(failed.body.error).toContain("could not reach google")
    expect(failed.body.synced).toBe(synced)
    expect(failed.text).not.toContain(KEY)
    expect(await events()).toHaveLength(1)
    expect((await google()).sessions).toHaveLength(2)
    network = () => new Response(ics(calendar))
    const back = (await sync()).body
    expect(back.error).toBeUndefined()
    expect(back.synced > synced).toBe(true)
  })

  test("half a calendar, or a page that is not one, deletes and flags nothing", async () => {
    await connect()
    for (const body of [ics(ALL).slice(0, 200), "<html>sign in</html>"]) {
      network = () => new Response(body)
      expect((await sync()).body.error).toBeDefined()
      expect((await events())[0].missing).toBeUndefined()
      expect((await google()).sessions.some((s: any) => s.gone)).toBe(false)
    }
  })

  test("what left google is marked, never removed. you keep it or remove it", async () => {
    await connect()
    calendar = []
    await sync()
    expect(await one("Lantern CTF 2027")).toMatchObject({ missing: ["event", "reg", "wu"], regDeadline: "2026-12-25T15:59:00Z" })
    expect((await google()).sessions.every((s: any) => s.gone)).toBe(true)
    await call("/google/act", { type: "keep", id: (await one("Lantern CTF 2027")).id })
    await call("/google/act", { type: "remove", key: "d@google.com" })
    const kept1 = await one("Lantern CTF 2027")
    expect(kept1.google).toBeUndefined()
    expect(kept1.missing).toBeUndefined()
    expect(kept1.source.kind).toBe("manual")
    expect((await google()).sessions.map((s: any) => s.key)).toEqual(["e@google.com"])
  })

  test("what is only too old to be in the window is not called missing", async () => {
    calendar = [{ uid: "p@google.com", title: "Past CTF", at: "20261001T000000Z" }]
    await connect()
    clock = new Date("2027-02-01T00:00:00Z")
    await start(store)
    await sync()
    expect((await events())[0].missing).toBeUndefined()
  })

  test("a sync cut off between the two files is finished by the next one", async () => {
    await connect()
    const before = readFileSync(join(root, GOOGLE), "utf8")
    calendar = [...ALL, { uid: "n@google.com", title: "New CTF", at: "20261231T000000Z" }]
    await sync()
    // as if it stopped before the second file was written
    writeFileSync(join(root, GOOGLE), before)
    await sync()
    expect((await events()).map((e) => e.name).sort()).toEqual(["Lantern CTF 2027", "New CTF"])
    expect((await google()).sessions).toHaveLength(2)
  })

  test("a damaged cache is left alone, with your notes in it", async () => {
    await connect()
    writeFileSync(join(root, GOOGLE), "{ broken")
    expect((await google()).error).toContain("damaged")
    await sync()
    expect(readFileSync(join(root, GOOGLE), "utf8")).toBe("{ broken")
  })

  test("disconnecting while google is still answering leaves nothing new behind", async () => {
    await connect()
    let answer!: (r: Response) => void
    network = () => new Promise<Response>((done) => (answer = done))
    clock = new Date(clock.getTime() + 61_000)
    const running = call("/google/sync", { manual: true })
    while (!answer) await Bun.sleep(1)
    await call("/google/disconnect", {})
    answer(new Response(ics([...ALL, { uid: "n@google.com", title: "Late CTF", at: "20261231T000000Z" }])))
    await running
    expect((await events()).map((e) => e.name)).toEqual(["Lantern CTF 2027"])
  })

  test("a damaged list of competitions is left alone", async () => {
    await connect()
    writeFileSync(join(root, UPCOMING), "{ broken")
    expect((await sync()).body.error).toContain("damaged")
    expect(readFileSync(join(root, UPCOMING), "utf8")).toBe("{ broken")
  })

  test("opening studio twice in a minute asks google once. the button always asks", async () => {
    await connect()
    const before = asked
    await call("/google/sync", {})
    expect(asked).toBe(before)
    await call("/google/sync", { manual: true })
    expect(asked).toBe(before + 1)
    clock = new Date(clock.getTime() + 61_000)
    await call("/google/sync", {})
    expect(asked).toBe(before + 2)
    expect(existsSync(join(root, GOOGLE))).toBe(true)
  })
})

test("links lead to the event or its day, and never hold the key", async () => {
  await connect()
  const { links } = await google()
  expect(links["a@google.com"].day).toBe("https://calendar.google.com/calendar/r/day/2026/12/26")
  expect(atob(new URL(links["a@google.com"].event).searchParams.get("eid")!)).toBe("a dummy@group.calendar.google.com")
  expect(JSON.stringify(links)).not.toContain(KEY)
  await call("/google/disconnect", {})
  expect((await google()).links["a@google.com"]).toEqual({ day: "https://calendar.google.com/calendar/r/day/2026/12/26" })
})
