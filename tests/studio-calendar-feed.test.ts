// reading a calendar feed. every calendar here is made up
import { expect, test } from "bun:test"
import { readFeed, type Occurrence } from "../studio/services/calendar/feed"
import { toIcs } from "../studio/services/upcoming/ics"

const calendar = (...events: string[][]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-TIMEZONE:Asia/Makassar", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n")
const range = { from: "2026-01-01T00:00:00Z", to: "2028-01-01T00:00:00Z", zone: "Asia/Makassar" }
const read = (...events: string[][]) => readFeed(calendar(...events), range)
const one = (...lines: string[]) => read(["UID:a@test", "SUMMARY:x", ...lines]).events
const starts = (events: Occurrence[]) => events.map((e) => e.start)
const at = (iso: string, zone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(new Date(iso))
const weekly = ["DTSTART;TZID=Asia/Makassar:20261207T193000", "DTEND;TZID=Asia/Makassar:20261207T210000"]

test("one time, seen from Makassar, Jakarta and UTC", () => {
  const [e] = one("DTSTART;TZID=Asia/Makassar:20261225T200000", "DTEND;TZID=Asia/Makassar:20261227T200000")
  expect([e.start, e.end]).toEqual(["2026-12-25T12:00:00Z", "2026-12-27T12:00:00Z"])
  expect(at(e.start, "Asia/Makassar")).toBe("2026-12-25 20:00")
  expect(at(e.start, "Asia/Jakarta")).toBe("2026-12-25 19:00")
  expect(at(e.start, "UTC")).toBe("2026-12-25 12:00")
})

test("the same instant however the zone is written", () => {
  for (const line of ["DTSTART:20261225T120000Z", "DTSTART;TZID=Asia/Jakarta:20261225T190000", "DTSTART;TZID=UTC:20261225T120000", "DTSTART:20261225T200000"]) {
    expect(one(line)[0].start).toBe("2026-12-25T12:00:00Z")
  }
})

test("a zone nobody knows is said, not guessed silently", () => {
  const found = read(["UID:a@test", "SUMMARY:x", "DTSTART;TZID=Mars/Olympus:20261225T200000"])
  expect(found.problems.join()).toContain("Mars/Olympus")
  expect(found.events[0].start).toBe("2026-12-25T12:00:00Z")
})

test("all day and several days: the end names the morning after", () => {
  const [day] = one("DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261225")
  expect([day.allDay, day.start, day.end]).toEqual([true, "2026-12-24", "2026-12-24"])
  const [long] = one("DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20261225")
  expect([long.start, long.end]).toEqual(["2026-12-01", "2026-12-24"])
})

test("over midnight and by duration", () => {
  const [e] = one("DTSTART;TZID=Asia/Makassar:20261223T220000", "DURATION:PT6H")
  expect(at(e.end!, "Asia/Makassar")).toBe("2026-12-24 04:00")
})

test("every monday and thursday, five times", () => {
  const found = one(...weekly, "RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=5")
  expect(found.map((e) => at(e.start, "Asia/Makassar").slice(5, 10))).toEqual(["12-07", "12-10", "12-14", "12-17", "12-21"])
  expect(new Set(found.map((e) => e.key)).size).toBe(5)
  expect(found.every((e) => e.recurring)).toBe(true)
})

test("until is included, and every second week skips one", () => {
  expect(starts(one(...weekly, "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270104T113000Z"))).toEqual(["2026-12-07T11:30:00Z", "2026-12-21T11:30:00Z", "2027-01-04T11:30:00Z"])
  expect(one("DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;UNTIL=20261203")).toHaveLength(3)
})

test("monthly by date, by last friday, and yearly", () => {
  const days = (rule: string, start = "20260130") => one(`DTSTART;VALUE=DATE:${start}`, `RRULE:${rule}`).map((e) => e.start)
  // a month without a 30th has none
  expect(days("FREQ=MONTHLY;COUNT=3")).toEqual(["2026-01-30", "2026-03-30", "2026-04-30"])
  expect(days("FREQ=MONTHLY;BYDAY=-1FR;COUNT=3")).toEqual(["2026-01-30", "2026-02-27", "2026-03-27"])
  expect(days("FREQ=MONTHLY;BYDAY=2SA;COUNT=2", "20260110")).toEqual(["2026-01-10", "2026-02-14"])
  expect(days("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=2")).toEqual(["2026-01-30", "2026-02-27"])
  expect(days("FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=2", "20260131")).toEqual(["2026-01-31", "2026-02-28"])
  expect(days("FREQ=YEARLY;COUNT=2", "20260510")).toEqual(["2026-05-10", "2027-05-10"])
})

test("a deleted time is gone, a cancelled one says so, a moved one moves", () => {
  const series = ["UID:s@test", "SUMMARY:evening", ...weekly, "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE;TZID=Asia/Makassar:20261214T193000"]
  const cancelled = ["UID:s@test", "SUMMARY:evening", "RECURRENCE-ID;TZID=Asia/Makassar:20261221T193000", "DTSTART;TZID=Asia/Makassar:20261221T193000", "STATUS:CANCELLED"]
  // the exception may be written in UTC
  const moved = ["UID:s@test", "SUMMARY:evening, earlier", "RECURRENCE-ID:20261228T113000Z", "DTSTART;TZID=Asia/Makassar:20261228T160000", "DTEND;TZID=Asia/Makassar:20261228T173000"]
  const { events } = read(series, cancelled, moved)
  expect(events.map((e) => [at(e.start, "Asia/Makassar").slice(5), e.status, e.moved])).toEqual([
    ["12-07 19:30", "confirmed", false], ["12-21 19:30", "cancelled", false], ["12-28 16:00", "confirmed", true],
  ])
  expect(events[2].title).toBe("evening, earlier")
})

test("an added time counts too", () => {
  expect(one(...weekly, "RRULE:FREQ=WEEKLY;COUNT=2", "RDATE;TZID=Asia/Makassar:20261209T193000")).toHaveLength(3)
})

test("clocks that jump: the wall time holds, and the missing hour moves on", () => {
  const ny = (rule: string, time: string) => one(`DTSTART;TZID=America/New_York:${time}`, rule).map((e) => [e.start, at(e.start, "America/New_York").slice(11)])
  expect(ny("RRULE:FREQ=WEEKLY;COUNT=2", "20260307T090000")).toEqual([["2026-03-07T14:00:00Z", "09:00"], ["2026-03-14T13:00:00Z", "09:00"]])
  // 02:30 on the 8th of march never happens there
  expect(ny("RRULE:FREQ=DAILY;COUNT=3", "20260307T023000")[1]).toEqual(["2026-03-08T07:30:00Z", "03:30"])
  // 01:30 on the 1st of november happens twice: the first is taken
  expect(ny("RRULE:FREQ=DAILY;COUNT=1", "20261101T013000")[0][0]).toBe("2026-11-01T05:30:00Z")
})

test("only what falls in the asked range, however long ago the series began", () => {
  const found = readFeed(calendar(["UID:a@test", "SUMMARY:x", "DTSTART:20200101T000000Z", "RRULE:FREQ=DAILY"]), { ...range, from: "2026-12-01T00:00:00Z", to: "2026-12-04T00:00:00Z" })
  expect(starts(found.events)).toEqual(["2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", "2026-12-03T00:00:00Z"])
})

test("a rule studio cannot follow is named, not invented", () => {
  const found = read(["UID:a@test", "SUMMARY:x", "DTSTART:20261201T000000Z", "RRULE:FREQ=HOURLY"])
  expect(found.events).toHaveLength(1)
  expect(found.problems.join()).toContain("HOURLY")
})

test("duplicates: the newer copy wins, and reading twice gives the same keys", () => {
  const old = ["UID:a@test", "SEQUENCE:1", "SUMMARY:old", "DTSTART:20261201T000000Z"]
  const fresh = ["UID:a@test", "SEQUENCE:2", "SUMMARY:new", "DTSTART:20261202T000000Z"]
  for (const found of [read(old, fresh), read(fresh, old)]) expect(found.events.map((e) => e.title)).toEqual(["new"])
  expect(read(fresh).events[0].key).toBe(read(fresh).events[0].key)
})

test("what studio exported comes back under the same ids", () => {
  const { text } = toIcs([{ id: "u1", uid: "rv1@rinverse", name: "Lantern CTF 2026", start: "2026-12-25T12:00:00Z", regDeadline: "2026-12-25T10:00:00Z", status: "watching", source: { kind: "manual", at: "2026-12-01T00:00:00Z" } } as never], { deadlines: true, now: new Date("2026-12-01T00:00:00Z") })
  expect(readFeed(text, range).events.map((e) => e.uid).sort()).toEqual(["rv1@rinverse", "rv1@rinverse-registration"])
})

test("title prefixes say the kind and stay in the title", () => {
  const kinds = ["BroncoCTF 2027", "[REG] BroncoCTF 2027", "[WU] BroncoCTF 2027", "[PRACTICE] BroncoCTF 2026", "[write] heap notes", "[TODO] x"]
  const { events } = read(...kinds.map((title, i) => [`UID:${i}@test`, `SUMMARY:${title}`, `DTSTART:2026120${i + 1}T000000Z`]))
  expect(events.map((e) => [e.kind, e.name])).toEqual([["comp", "BroncoCTF 2027"], ["reg", "BroncoCTF 2027"], ["wu", "BroncoCTF 2027"], ["practice", "BroncoCTF 2026"], ["write", "heap notes"], ["comp", "[TODO] x"]])
  expect(events[1].title).toBe("[REG] BroncoCTF 2027")
})

test("escaped and folded text, and no people", () => {
  const [e] = one("DTSTART:20261201T000000Z", "DESCRIPTION:one\\, two\\nthree an", " d more", "LOCATION:online\\; jeopardy", "ORGANIZER:mailto:someone@example.com", "ATTENDEE:mailto:other@example.com")
  expect(e.description).toBe("one, two\nthree and more")
  expect(e.location).toBe("online; jeopardy")
  expect(JSON.stringify(e)).not.toContain("@example.com")
})

test("a page that is not a calendar, or half of one, is refused whole", () => {
  expect(() => readFeed("<html>sign in</html>", range)).toThrow("not a calendar")
  expect(() => readFeed(calendar(["UID:a@test", "SUMMARY:x", "DTSTART:20261201T000000Z"]).slice(0, -20), range)).toThrow("cut off")
})
