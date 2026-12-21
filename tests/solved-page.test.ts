import { expect, test } from "bun:test"
import type { Entry } from "../src/lib/activity"
import { cryptohackGroups, pwncollegeGroups, shortDay, sumOf } from "../src/lib/solved-page"

const solve = (id: string, day: string, extra: Partial<Entry>): Entry => ({
  id, day, source: "cryptohack", kind: "solve", count: 1, ...extra,
})

test("groups by category, in date then natural name order, each challenge once", () => {
  const first = solve("1", "2026-01-02", { title: "level 10", uid: "cryptohack:general/a" })
  const groups = cryptohackGroups(
    [
      first,
      first,
      solve("2", "2026-01-02", { title: "level 2", uid: "cryptohack:general/b" }),
      solve("3", "2026-01-01", { title: "intro", uid: "cryptohack:symmetric-ciphers/c" }),
      solve("4", "2026-01-03", { uid: "cryptohack:general/d" }),
    ],
    new Map([["cryptohack:general/b", "/writeups/b"]]),
  )
  expect(groups.map((g) => [g.label, g.count])).toEqual([["symmetric ciphers", 1], ["general", 3]])
  // the unnamed one is counted, not listed
  expect(groups[1].solves.map((s) => [s.name, s.href])).toEqual([["level 2", "/writeups/b"], ["level 10", undefined]])
  expect(sumOf(groups)).toBe(4)
})

test("modules come from the title, and are never linked", () => {
  const groups = pwncollegeGroups([
    solve("1", "2026-01-01", { title: "Dealing with Data: Encoding: Base64" }),
    solve("2", "2026-01-01", { title: "no module here" }),
  ])
  expect(groups.map((g) => g.label).sort()).toEqual(["dealing with data", "other"])
  expect(groups.find((g) => g.label !== "other")!.solves[0]).toEqual({ name: "Encoding: Base64", day: "2026-01-01", href: undefined })
})

test("short dates", () => {
  expect(shortDay("2025-07-13")).toBe("13 jul 25")
})
