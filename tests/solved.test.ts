import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import activity from "../data/activity/picoctf.json"
import { labelOf, LEVELS, platformStats, summarize, type Stats, unsortedNote } from "../src/lib/solved"

const item = { id: 1, name: "secret name", category: "Cryptography", difficulty: "Easy" }
const levels = LEVELS.picoctf

describe("the public solve counts", () => {
  test("carry no names, ids or other private fields", () => {
    const out = summarize([{ ...item, username: "x", flag: "f" }], levels)
    expect(out).toEqual({ total: 1, categories: [["Cryptography", 1]], difficulty: [["Easy", 1]] })
  })

  test("count a challenge once", () => {
    const again = { ...item, id: 2, name: "Secret Name" }
    expect(summarize([item, item, again, { ...item, name: "other" }], levels).total).toBe(2)
  })

  test("a platform's own number is never added to the list it already includes", () => {
    const list = [item, { ...item, name: "b", difficulty: undefined }]
    expect(platformStats(list, levels)).toEqual({ total: 2, categories: [["Cryptography", 2]], difficulty: [["Easy", 1], ["Unrated", 1]] })
    expect(platformStats(list, levels, 68)).toEqual({ total: 68, categories: [["Cryptography", 2], ["Not listed", 66]], difficulty: [["Easy", 1], ["Unrated", 1], ["Not listed", 66]] })
    expect(platformStats([...list, { ...item, name: "c", extra: true }], levels, 68).total).toBe(69)
    // a list that outgrew an old number is right
    expect(platformStats(list, levels, 1).total).toBe(2)
  })

  test("say in plain words what has no difficulty, no topic, or no detail at all", () => {
    expect(["Unrated", "Not listed", "Other", "SQL injection"].map(labelOf)).toEqual(["without a difficulty", "not sorted yet", "other topics", "sql injection"])
    expect(unsortedNote({ categories: [["Web", 2], ["Not listed", 7]] })).toContain("not sorted yet")
    expect(unsortedNote({ categories: [["Web", 2]] })).toBeUndefined()
  })

  test("refuse entries they cannot vouch for", () => {
    expect(() => summarize([{ ...item, difficulty: "?" }], levels)).toThrow()
    expect(() => summarize([{ ...item, name: "" }], levels)).toThrow()
    expect(() => summarize({}, levels)).toThrow()
  })

  test("the committed files hold counts that add up, and nothing else", () => {
    const folder = new URL("../data/solved/", import.meta.url)
    for (const file of readdirSync(folder)) {
      const stats = JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Stats
      expect(Object.keys(stats).sort()).toEqual(["categories", "difficulty", "total"])
      for (const part of [stats.categories, stats.difficulty]) {
        expect(part.reduce((sum, [, n]) => sum + n, 0)).toBe(stats.total)
      }
    }
  })
})

test("the committed counts match the private lists, where those exist", () => {
  for (const platform of Object.keys(LEVELS) as (keyof typeof LEVELS)[]) {
    const list = new URL(`../data/activity/private/${platform}-solved.json`, import.meta.url)
    if (!existsSync(list) || !JSON.parse(readFileSync(list, "utf8")).length) continue
    const committed = new URL(`../data/solved/${platform}.json`, import.meta.url)
    const own = new URL("../data/activity/private/practice.json", import.meta.url)
    const total = existsSync(own) ? JSON.parse(readFileSync(own, "utf8")).platforms?.[platform]?.total : undefined
    expect(JSON.parse(readFileSync(committed, "utf8"))).toEqual(
      platformStats(JSON.parse(readFileSync(list, "utf8")), LEVELS[platform], total),
    )
  }
})

test("the calendar data carries daily counts and no challenge names", () => {
  expect(activity.every((entry) => !("title" in entry))).toBe(true)
})
