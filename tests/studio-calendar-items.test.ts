/* The pure part of the shared calendar: what is on which day, in which order and which column. */
import { describe, expect, test } from "bun:test"
import {
  agendaDays, completedItems, countdown, dedupe, daysOfItem, fit, isMarathon, type Item, monthWeek, onDay, ongoing, scheduledItems,
  siteItems, step, summary, timedBlocks, weekOf,
} from "../studio/services/calendar/items"
import { yearSummary } from "../studio/services/calendar/view"
import type { Saved } from "../studio/services/upcoming/model"

const WITA = "Asia/Makassar"
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00+08:00`)
const NOW = at("2026-12-24", "10:00")
const comp = (more: Partial<Saved>): Saved => ({ id: "u1", uid: "u1@rinverse", name: "Lantern CTF", status: "watching", source: { kind: "manual", at: "2026-12-01T00:00:00Z" }, ...more })
const timed = (id: string, from: number, to: number, more: Partial<Item> = {}): Item => ({ id, type: "comp", title: id, allDay: false, start: from, end: to, done: false, source: "studio", ...more })
const whole = (id: string, day: string, endDay = day, more: Partial<Item> = {}): Item => ({ id, type: "comp", title: id, allDay: true, day, endDay, done: false, source: "studio", ...more })
const ids = (list: { id: string }[]) => list.map((i) => i.id)

describe("what goes on the calendar", () => {
  test("a competition brings its deadlines, each as its own kind, and a session keeps google's title", () => {
    const items = scheduledItems(
      [comp({ start: "2026-12-26T01:00:00Z", end: "2026-12-27T01:00:00Z", regDeadline: "2026-12-25", writeupDeadline: "2026-12-30", google: { event: "k1" } })],
      [{ key: "k2", uid: "k2", name: "web night", title: "[PRACTICE] web night", kind: "practice", start: "2026-12-28T11:30:00Z", end: "2026-12-28T13:00:00Z", allDay: false, location: "" }],
      { k1: { title: "Lantern CTF (quals)" } },
    )
    expect(items.map((i) => [i.type, i.title, i.done, i.original])).toEqual([
      ["comp", "Lantern CTF", false, "Lantern CTF (quals)"], ["reg", "Lantern CTF", false, undefined], ["wu", "Lantern CTF", false, undefined], ["practice", "web night", false, "[PRACTICE] web night"],
    ])
    expect(new Set(ids(items)).size).toBe(4)
    expect(items[1]).toMatchObject({ allDay: true, day: "2026-12-25", event: "u1" })
    expect(items[3]).toMatchObject({ key: "k2", source: "google" })
  })

  test("a skipped one is left out, and registration stops mattering once you are in", () => {
    const e = { start: "2026-12-26", regDeadline: "2026-12-25" }
    expect(scheduledItems([comp({ ...e, status: "skipped" })], [], {})).toEqual([])
    expect(scheduledItems([comp({ ...e, status: "registered" })], [], {}).map((i) => i.type)).toEqual(["comp"])
  })

  test("completed rows stay on the day they are counted, with a time only in the zone it was written in", () => {
    const row = { id: "r1", day: "2026-12-20", platform: "ctf", label: "Demo", group: "competition", kind: "solve", said: 1, count: 1, public: true, name: "Paper Boat", time: "23:30", from: "x", why: [] } as never
    expect(completedItems([row], WITA)[0]).toMatchObject({ type: "solve", done: true, allDay: false, start: at("2026-12-20", "23:30") })
    const far = completedItems([row], "America/New_York")[0]
    expect(far).toMatchObject({ allDay: true, day: "2026-12-20", time: "23:30" })
    const kinds = completedItems([{ ...(row as object), id: "a", kind: "event", event: "Demo CTF", name: undefined }, { ...(row as object), id: "b", public: false }, { ...(row as object), id: "c", kind: "published" }] as never, WITA)
    expect(kinds.map((i) => [i.type, i.title])).toEqual([["part", "Demo CTF"], ["private", "Paper Boat"], ["published", "Paper Boat"]])
  })

  test("the public preview holds only what visitors get", () => {
    expect(siteItems({ "2026-12-20": { lines: [{ verb: "solved", text: "Paper Boat", platform: "picoCTF" }] } }).map((i) => [i.title, i.day, i.done])).toEqual([["solved Paper Boat", "2026-12-20", true]])
  })

  test("a competition you linked to a record shows once when both are on screen", () => {
    const planned = scheduledItems([comp({ start: "2026-12-05", end: "2026-12-06", status: "participated", competition: "demo-ctf-2026" })], [], {})
    const done: Item[] = [whole("row:1", "2026-12-05", "2026-12-05", { type: "part", title: "Demo CTF 2026", done: true }), whole("row:2", "2026-12-05", "2026-12-05", { type: "solve", done: true }), whole("row:3", "2026-11-01", "2026-11-01", { type: "part", title: "Demo CTF 2026", done: true })]
    const both = dedupe([...planned, ...done], [{ id: "demo-ctf-2026", name: "Demo CTF 2026" }])
    expect(ids(both)).toEqual(["comp:u1", "row:2", "row:3"])
    expect(both[0].played).toBe(true)
  })
})

describe("days, time zones and midnight", () => {
  test("over midnight is on two days; ending at midnight is not; the zone moves it", () => {
    const night = timed("n", at("2026-12-23", "22:00"), at("2026-12-24", "04:00"))
    expect(daysOfItem(night, WITA)).toEqual(["2026-12-23", "2026-12-24"])
    expect(daysOfItem(timed("m", at("2026-12-23", "20:00"), at("2026-12-24", "00:00")), WITA)).toEqual(["2026-12-23", "2026-12-23"])
    expect(daysOfItem(night, "America/New_York")).toEqual(["2026-12-23", "2026-12-23"])
    expect(ids(onDay([night], "2026-12-24", WITA))).toEqual(["n"])
    expect(daysOfItem(whole("w", "2026-12-23"), "America/New_York")).toEqual(["2026-12-23", "2026-12-23"])
  })

  test("running now, and how long is left or until it starts", () => {
    const running = timed("r", at("2026-12-23", "22:00"), at("2026-12-24", "14:00"))
    expect(ongoing(running, NOW, WITA)).toBe(true)
    expect(countdown(running, NOW, WITA)).toBe("ends in 4 h")
    expect(countdown(timed("s", at("2026-12-26", "10:00"), at("2026-12-27", "10:00")), NOW, WITA)).toBe("in 2 days")
    expect(countdown(whole("a", "2026-12-20", "2026-12-24"), NOW, WITA)).toBe("ends today")
    expect(countdown(timed("p", at("2026-12-24", "12:00"), at("2026-12-24", "13:00"), { type: "practice" }), NOW, WITA)).toBe("")
    expect(countdown({ ...running, cancelled: true }, NOW, WITA)).toBe("")
  })

  test("a cancelled or postponed one counts down to nothing and is never on now", () => {
    for (const called of ["cancelled", "postponed"] as const) {
      const items = scheduledItems([comp({ start: "2026-12-23T02:00:00Z", end: "2026-12-30T02:00:00Z", regDeadline: "2026-12-25", writeupDeadline: "2026-12-31", called })], [], {})
      expect(items.map((i) => countdown(i, NOW, WITA))).toEqual(["", "", ""])
      expect(items.some((i) => ongoing(i, NOW, WITA))).toBe(false)
    }
  })

  test("weeks start where you say, and stepping keeps the day", () => {
    expect(weekOf("2026-12-24", 1)[0]).toBe("2026-12-21")
    expect(weekOf("2026-12-24", 0)[0]).toBe("2026-12-20")
    expect(step("month", "2027-01-31", 1)).toBe("2027-02-28")
    expect(step("year", "2028-02-29", 1)).toBe("2029-02-28")
    expect(step("week", "2026-12-28", 1)).toBe("2027-01-04")
    expect(step("day", "2026-12-31", 1)).toBe("2027-01-01")
    expect(step("agenda", "2026-12-24", -1)).toBe("2026-12-17")
  })
})

describe("the agenda", () => {
  const list = [
    timed("evening", at("2026-12-24", "20:00"), at("2026-12-24", "21:00")),
    timed("ongoing", at("2026-12-22", "09:00"), at("2026-12-25", "09:00")),
    timed("midnight", at("2026-12-24", "00:00"), at("2026-12-24", "01:00")),
    whole("allday", "2026-12-24"),
    timed("older-ongoing", at("2026-12-21", "09:00"), at("2026-12-24", "09:00")),
    timed("tomorrow", at("2026-12-25", "08:00"), at("2026-12-25", "09:00")),
    timed("gone", at("2026-12-20", "08:00"), at("2026-12-20", "09:00")),
  ]

  test("by when things really start, with what is already on first and once", () => {
    const { days, earlier } = agendaDays(list, { from: "2026-12-24", zone: WITA })
    expect(days.map(([d, found]) => [d, ids(found)])).toEqual([["2026-12-24", ["older-ongoing", "ongoing", "allday", "midnight", "evening"]], ["2026-12-25", ["tomorrow"]]])
    expect(earlier.map(([d]) => d)).toEqual(["2026-12-20"])
  })

  test("what is done reads newest first", () => {
    const done = [timed("a", at("2026-12-01", "08:00"), at("2026-12-01", "08:00")), timed("b", at("2026-12-20", "08:00"), at("2026-12-20", "08:00")), timed("c", at("2026-12-20", "11:00"), at("2026-12-20", "11:00"))]
    expect(agendaDays(done, { from: "2026-12-24", zone: WITA, backwards: true }).days.map(([d, found]) => [d, ids(found)])).toEqual([["2026-12-20", ["b", "c"]], ["2026-12-01", ["a"]]])
  })
})

describe("month cells and hour columns", () => {
  const week = weekOf("2026-12-24", 1)

  test("deadlines take the first lanes, and what does not fit is counted per day", () => {
    const list = [timed("a", at("2026-12-24", "08:00"), at("2026-12-24", "09:00")), timed("b", at("2026-12-24", "10:00"), at("2026-12-24", "11:00")), timed("late-deadline", at("2026-12-24", "23:00"), at("2026-12-24", "23:00"), { type: "reg" }), whole("long", "2026-12-23", "2026-12-25")]
    const { bars, hidden } = monthWeek(list, week, 2, WITA)
    expect(bars[0].item.id).toBe("late-deadline")
    expect(hidden[3]).toBe(2)
    // the three day bar is cut up, so the free days around the full one still show it
    expect(bars.filter((b) => b.item.id === "long").map((b) => b.from)).toContain(2)
  })

  test("longer than a week marks only where it starts and ends", () => {
    const advent = whole("advent", "2026-12-01", "2026-12-24")
    expect(isMarathon(advent)).toBe(true)
    expect(isMarathon(whole("seven", "2026-12-01", "2026-12-07"))).toBe(false)
    expect(monthWeek([advent], week, 3, WITA).bars.map((b) => [b.edge, b.from, b.to])).toEqual([["ends", 3, 3]])
    expect(monthWeek([advent], weekOf("2026-12-10", 1), 3, WITA).bars).toEqual([])
  })

  test("what overlaps sits side by side", () => {
    const list = [timed("a", at("2026-12-24", "14:00"), at("2026-12-24", "16:00")), timed("b", at("2026-12-24", "14:30"), at("2026-12-24", "15:00")), timed("c", at("2026-12-24", "17:00"), at("2026-12-24", "17:00")), timed("night", at("2026-12-23", "22:00"), at("2026-12-24", "04:00"))]
    expect(timedBlocks(list, "2026-12-24", WITA).map((b) => [b.item.id, b.from, b.to, b.column, b.columns, b.before])).toEqual([
      ["night", 0, 240, 0, 1, true], ["a", 840, 960, 0, 2, false], ["b", 870, 900, 1, 2, false], ["c", 1020, 1048, 0, 1, false],
    ])
  })

  test("a week keeps every length, and only what has no column left is grouped, over its own hours", () => {
    const hours = (from: string, to: string) => [at("2026-12-24", from), at("2026-12-24", to)] as const
    const list = [
      timed("long", ...hours("09:00", "17:00")), timed("b", ...hours("10:00", "11:00")), timed("c", ...hours("10:30", "12:00")),
      timed("d", ...hours("11:00", "11:30")), timed("e", ...hours("14:00", "15:00")), timed("f", ...hours("14:15", "14:45")),
      timed("alone", ...hours("20:00", "21:00")),
    ]
    const roomy = fit(timedBlocks(list, "2026-12-24", WITA), 3)
    expect(roomy.more).toEqual([])
    expect(roomy.blocks.map((b) => [b.item.id, b.to - b.from, b.columns])).toEqual([["long", 480, 3], ["b", 60, 3], ["c", 90, 3], ["d", 30, 3], ["e", 60, 3], ["f", 30, 3], ["alone", 60, 1]])

    const tight = fit(timedBlocks(list, "2026-12-24", WITA), 2)
    expect(tight.blocks.map((b) => [b.item.id, b.from, b.to, b.column, b.columns])).toEqual([["long", 540, 1020, 0, 2], ["alone", 1200, 1260, 0, 1]])
    expect(tight.more.map((m) => [m.from, m.to, m.column, m.columns, ids(m.hidden.map((b) => b.item))])).toEqual([
      [600, 720, 1, 2, ["b", "c", "d"]], [840, 900, 1, 2, ["e", "f"]],
    ])
  })

  test("a day said in a few words", () => {
    expect(summary([timed("a", 0, 1, { type: "reg" }), timed("b", 0, 1, { type: "wu" }), timed("c", 0, 1), timed("d", 0, 1, { type: "practice" }), timed("e", 0, 1, { type: "solve", done: true }), timed("x", 0, 1, { cancelled: true })])).toBe("2 deadlines · 1 competition · 1 session · 1 done")
    expect(summary([])).toBe("")
  })
})

describe("the year in numbers", () => {
  const row = (day: string, kind: string, count = 1) => ({ day, kind, count, group: "practice", public: true }) as never

  test("counts active days, solves, competitions played and published write-ups of that year only", () => {
    const rows = [row("2026-01-02", "solve", 3), row("2026-01-02", "event"), row("2026-03-01", "room"), row("2026-03-02", "published"), row("2026-04-01", "draft", 0), row("2025-12-31", "solve")]
    expect(yearSummary(rows, 2026)).toEqual({ all: 6, active: 3, solves: 4, played: 1, published: 1 })
    expect(yearSummary(rows, 2024)).toEqual({ all: 0, active: 0, solves: 0, played: 0, published: 0 })
  })
})
