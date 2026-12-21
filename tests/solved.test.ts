import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import activity from "../data/activity/picoctf.json"
import { sanitize } from "../src/lib/solved"

const item = { id: 1, name: "a", category: "Cryptography", difficulty: "Easy" }

describe("the public solved list", () => {
  test("keeps the approved fields only", () => {
    const [out] = sanitize([{ ...item, username: "x", event: "e", flag: "f", solved: "2025-07-06" }])
    expect(out).toEqual({ title: "a", category: "Cryptography", difficulty: "Easy" })
  })

  test("counts a challenge once, and running it again changes nothing", () => {
    const once = sanitize([item, item, { ...item, id: 2, name: "b" }])
    expect(once.map((c) => c.title)).toEqual(["a", "b"])
    expect(sanitize(once)).toEqual(once)
  })

  test("refuses entries it cannot vouch for", () => {
    expect(() => sanitize([{ ...item, difficulty: "?" }])).toThrow()
    expect(() => sanitize([{ ...item, name: "" }])).toThrow()
    expect(() => sanitize({})).toThrow()
  })

  // the file is gitignored for now, so a fresh clone does not have it
  const file = new URL("../data/solved/picoctf.json", import.meta.url)
  test.skipIf(!existsSync(file))("the generated file is already clean", () => {
    const list = JSON.parse(readFileSync(file, "utf8"))
    expect(sanitize(list)).toEqual(list)
  })
})

test("the calendar data carries daily counts and no challenge names", () => {
  expect(activity.every((entry) => !("title" in entry))).toBe(true)
})
