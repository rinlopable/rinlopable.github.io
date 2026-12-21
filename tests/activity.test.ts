import { describe, expect, test } from "bun:test"
import {
  activeDays,
  byDay,
  collect,
  dayIn,
  daysOfYear,
  isDay,
  levelOf,
  parseDay,
  parseEntries,
  type Entry,
  type WriteupSource,
} from "../src/lib/activity"

const TODAY = "2028-12-31"

const entry = (extra: Partial<Entry> = {}): Entry => ({
  id: extra.id ?? crypto.randomUUID(),
  day: "2026-11-14",
  source: "picoctf",
  kind: "solve",
  count: 1,
  ...extra,
})

const writeup = (extra: Partial<WriteupSource> = {}): WriteupSource => ({
  id: "some-ctf/tiny",
  href: "/writeups/some-ctf/tiny",
  title: "tiny",
  group: { slug: "some-ctf", name: "some ctf", kind: "competition" },
  category: "crypto",
  ...extra,
})

const total = (records: { count: number }[]) =>
  records.reduce((sum, r) => sum + r.count, 0)

const run = (entries: Entry[], writeups: WriteupSource[] = [], today = TODAY) =>
  collect(entries, writeups, today)

describe("levels", () => {
  test("thresholds", () => {
    expect([0, 1, 2, 3, 4, 5, 40].map(levelOf)).toEqual([0, 1, 2, 3, 3, 4, 4])
  })
})

describe("counting", () => {
  test("empty calendar", () => {
    const { records } = run([])
    expect(records).toEqual([])
    expect(activeDays(records)).toEqual([])
  })

  test("one aggregate record counts as its count", () => {
    const { records } = run([entry({ count: 5 })])
    expect(byDay(records).get("2026-11-14")?.total).toBe(5)
  })

  test("several types on one day add up", () => {
    const { records } = run([
      entry({ count: 2 }),
      entry({ source: "tryhackme", kind: "room" }),
      entry({ source: "ctf", kind: "event" }),
    ])
    expect(byDay(records).get("2026-11-14")?.total).toBe(4)
  })

  test("the same record twice counts once", () => {
    const same = entry({ id: "x", count: 3 })
    expect(total(run([same, { ...same }]).records)).toBe(3)
  })

  test("same uid merges and keeps the earliest day", () => {
    const { records, warnings } = run([
      entry({ uid: "htb:lame", source: "htb", day: "2026-01-02" }),
      entry({ uid: "htb:lame", source: "htb", day: "2026-01-05" }),
    ])
    expect(records.map((r) => r.day)).toEqual(["2026-01-02"])
    expect(warnings.length).toBe(1)
  })

  test("same title without an id is flagged, not merged", () => {
    const { records, warnings } = run([
      entry({ title: "Cookies" }),
      entry({ title: "cookies" }),
    ])
    expect(total(records)).toBe(2)
    expect(warnings.join()).toContain("cookies")
  })
})

describe("write-ups", () => {
  test("solve and publication on different days", () => {
    const { records } = run([], [writeup({ solved: "2026-03-01", published: "2026-03-09" })])
    expect(records.map((r) => [r.kind, r.day])).toEqual([
      ["solve", "2026-03-01"],
      ["published", "2026-03-09"],
    ])
  })

  test("solve and publication on the same day stay two activities", () => {
    const { records } = run([], [writeup({ solved: "2026-03-01", published: "2026-03-01" })])
    expect(byDay(records).get("2026-03-01")?.total).toBe(2)
  })

  test("missing dates invent nothing", () => {
    expect(run([], [writeup()]).records).toEqual([])
    expect(run([], [writeup({ published: "2026-03-09" })]).records.map((r) => r.kind)).toEqual([
      "published",
    ])
  })

  test("a linked manual solve is not a second solve", () => {
    const { records } = run(
      [entry({ source: "ctf", day: "2026-03-01", writeup: "some-ctf/tiny" })],
      [writeup({ solved: "2026-03-01" })],
    )
    expect(total(records)).toBe(1)
    expect(records[0].href).toBe("/writeups/some-ctf/tiny")
  })

  test("a linked solve gains the link when the write-up has no solve date", () => {
    const { records } = run(
      [entry({ source: "ctf", writeup: "some-ctf/tiny" })],
      [writeup({ published: "2026-12-01" })],
    )
    expect(records.filter((r) => r.kind === "solve")[0].href).toBe("/writeups/some-ctf/tiny")
    expect(total(records)).toBe(2)
  })

  test("an aggregate absorbs dated solves from the same source and day", () => {
    const { records, warnings } = run(
      [entry({ source: "ctf", count: 3 })],
      [writeup({ solved: "2026-11-14" })],
    )
    expect(total(records)).toBe(3)
    expect(warnings.length).toBe(1)
  })

  test("an aggregate absorbs later imported solves, never going below them", () => {
    const imported = ["a", "b", "c", "d"].map((n) =>
      entry({ id: n, source: "cryptohack", origin: "import", title: n }),
    )
    expect(total(run([entry({ source: "cryptohack", count: 3 }), ...imported]).records)).toBe(4)
    expect(total(run([entry({ source: "cryptohack", count: 6 }), ...imported]).records)).toBe(6)
  })

  test("source comes from the uid, then the group", () => {
    const source = (extra: Partial<WriteupSource>) =>
      run([], [writeup({ solved: "2026-01-01", ...extra })]).records[0].source
    expect(source({ uid: "cryptohack:rsa/x" })).toBe("cryptohack")
    expect(source({ group: { slug: "picoctf", name: "picoctf", kind: "platform" } })).toBe("picoctf")
    expect(source({})).toBe("ctf")
  })
})

describe("dates", () => {
  test("Makassar is the day boundary", () => {
    expect(dayIn(new Date("2026-12-31T16:30:00Z"))).toBe("2027-01-01")
    expect(dayIn(new Date("2026-12-31T15:59:00Z"))).toBe("2026-12-31")
  })

  test("a date-only value does not shift", () => {
    expect(dayIn(new Date("2026-03-01"))).toBe("2026-03-01")
    expect(run([entry({ day: "2026-01-01" })]).records[0].day).toBe("2026-01-01")
  })

  test("leap years and year boundaries", () => {
    expect(daysOfYear(2028).length).toBe(366)
    expect(daysOfYear(2027).length).toBe(365)
    expect(daysOfYear(2028)[59]).toBe("2028-02-29")
    expect(isDay("2027-02-29")).toBe(false)
    const { records } = run([entry({ day: "2026-12-31" }), entry({ day: "2027-01-01" })])
    expect(activeDays(records, 2026)).toEqual(["2026-12-31"])
    expect(activeDays(records, 2027)).toEqual(["2027-01-01"])
  })

  test("future days are left out", () => {
    expect(run([entry({ day: "2027-01-02" })], [], "2027-01-01").records).toEqual([])
  })

  test("friendly input", () => {
    expect(parseDay("", "2028-03-01")).toBe("2028-03-01")
    expect(parseDay("yesterday", "2028-03-01")).toBe("2028-02-29")
    expect(parseDay("-3", "2027-01-02")).toBe("2026-12-30")
    expect(parseDay("2026-05-04", "2027-01-01")).toBe("2026-05-04")
    expect(parseDay("2027-01-02", "2027-01-01")).toBeUndefined()
    expect(parseDay("04/05/2026", "2027-01-01")).toBeUndefined()
  })
})

describe("the public file", () => {
  test("rejects private or broken data", () => {
    const bad = (extra: object) => () => parseEntries([{ ...entry(), ...extra }])
    expect(bad({})).not.toThrow()
    expect(bad({ token: "abc" })).toThrow("token")
    expect(bad({ title: "picoCTF{not_a_real_flag}" })).toThrow("flag")
    expect(bad({ uid: "pwn:2026-01-01T10:22:33Z" })).toThrow("uid")
    expect(bad({ day: "2026-13-01" })).toThrow("day")
    expect(bad({ count: 0 })).toThrow("count")
    expect(bad({ source: "nope" })).toThrow("source")
  })
})
