import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import activity from "../data/activity/picoctf.json"
import { LEVELS, summarize, type Stats } from "../src/lib/solved"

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
    expect(JSON.parse(readFileSync(committed, "utf8"))).toEqual(
      summarize(JSON.parse(readFileSync(list, "utf8")), LEVELS[platform]),
    )
  }
})

test("the calendar data carries daily counts and no challenge names", () => {
  expect(activity.every((entry) => !("title" in entry))).toBe(true)
})
