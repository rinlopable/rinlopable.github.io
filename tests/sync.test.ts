import { describe, expect, test } from "bun:test"
import { collect, type Entry } from "../src/lib/activity"
import { decide, mergeImported, overlapsOf, parseCryptoHack, sameNameAs } from "../src/lib/sync"

const reply = (solved: object[], username = "someone") => ({ username, solved_challenges: solved })
const solve = (name: string, date = "22 Jul 2021", category = "RSA") => ({ name, date, category, points: 1, solves: 1 })

const aggregate: Entry = { id: "m1", day: "2021-07-22", source: "cryptohack", kind: "solve", count: 3 }
const imported = () => parseCryptoHack(reply([solve("One"), solve("Two")]), "someone", true)
const total = (entries: Entry[]) =>
  collect(entries, [], "2030-01-01").records.reduce((sum, r) => sum + r.count, 0)

describe("cryptohack replies", () => {
  test("keeps only what the calendar needs", () => {
    expect(imported()[0]).toEqual({
      id: expect.stringMatching(/^ch-[0-9a-f]{12}$/),
      day: "2021-07-22",
      source: "cryptohack",
      kind: "solve",
      count: 1,
      category: "crypto",
      title: "One",
      uid: "cryptohack:rsa/one",
      origin: "import",
    })
  })

  test("names can be left out", () => {
    const [hidden] = parseCryptoHack(reply([solve("One")]), "someone", false)
    expect(JSON.stringify(hidden).toLowerCase()).not.toContain("one\"")
    expect(hidden.title).toBeUndefined()
    expect(hidden.uid).toBeUndefined()
    expect(hidden.id).toBe(imported()[0].id)
  })

  test("errors sent with status 200, and odd shapes, are refused", () => {
    const parse = (data: unknown) => () => parseCryptoHack(data, "someone", true)
    expect(parse({ code: 1001, message: "User does not exist" })).toThrow("does not exist")
    expect(parse(reply([solve("One")], "somebody-else"))).toThrow("another user")
    expect(parse({ username: "someone" })).toThrow("unexpected")
    expect(parse(reply([solve("One", "2021-07-22")]))).toThrow("date")
    expect(parse(reply([solve("One", "31 Feb 2021")]))).toThrow("date")
  })

  test("usernames never reach the records", () => {
    expect(JSON.stringify(imported())).not.toContain("someone")
  })
})

describe("merging", () => {
  test("running it again changes nothing", () => {
    const first = mergeImported([], imported())
    const second = mergeImported(first.entries, imported())
    expect(second.added).toEqual([])
    expect(second.entries).toEqual(first.entries)
  })

  test("history missing from a new reply is kept", () => {
    const first = mergeImported([], imported())
    const next = mergeImported(first.entries, imported().slice(0, 1))
    expect(next.entries.length).toBe(2)
    expect(next.missing.length).toBe(1)
  })

  test("a saved date and decision survive", () => {
    const saved = [{ ...imported()[0], day: "2021-07-01", overlap: "additional" as const }]
    const [kept] = mergeImported(saved, imported()).entries
    expect([kept.day, kept.overlap]).toEqual(["2021-07-01", "additional"])
  })
})

describe("overlapping an unnamed count", () => {
  test("undecided ones are listed and not added on top", () => {
    const [group] = overlapsOf([aggregate], imported())
    expect([group.day, group.unnamed, group.records.length]).toEqual(["2021-07-22", 3, 2])
    expect(total([aggregate, ...imported()])).toBe(3)
    expect(collect([aggregate, ...imported()], [], "2030-01-01").warnings.join()).toContain("review")
  })

  test("included: not added, not asked again, no warning", () => {
    const entries = decide(imported(), imported().map((e) => e.id), "included")
    expect(total([aggregate, ...entries])).toBe(3)
    expect(overlapsOf([aggregate], entries)).toEqual([])
    expect(collect([aggregate, ...entries], [], "2030-01-01").warnings).toEqual([])
  })

  test("additional: counted on top", () => {
    const entries = decide(imported(), imported().map((e) => e.id), "additional")
    expect(total([aggregate, ...entries])).toBe(5)
    expect(overlapsOf([aggregate], entries)).toEqual([])
  })

  test("nothing is ever dropped from the list", () => {
    const { records } = collect([aggregate, ...imported()], [], "2030-01-01")
    expect(records.filter((r) => r.title).map((r) => r.title)).toEqual(["One", "Two"])
  })

  test("a named manual entry with the same title is only pointed out", () => {
    const named: Entry = { ...aggregate, count: 1, title: "one" }
    expect(sameNameAs([named], imported()).length).toBe(1)
    expect(total([named, ...imported()])).toBe(3)
  })
})
