import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { apply } from "../studio/services/upcoming/service"
import { toIcs } from "../studio/services/upcoming/ics"
import { conflictsOf } from "../studio/services/upcoming/model"
import { makeTemp } from "../studio/services/temp"

// the two files of the manual google calendar check, run through studio's own reading
const file = (name: string) => readFileSync(join(import.meta.dir, "fixtures/ics", name), "utf8")
const now = new Date("2026-12-23T00:00:00Z")

describe("the calendar files of the manual check", () => {
  const root = makeTemp("rin-temp-ics-")
  const import_ = (data: Parameters<typeof apply>[1], name: string) => apply(root, data, { type: "ics", text: file(name) }, now)
  const first = import_({ events: [], done: {} }, "manual-test-1.ics")
  const find = (data: typeof first.next, name: string) => data.events.find((e) => e.name === name)!

  test("local times in Makassar become the same moment", () => {
    expect(find(first.next, "TEST Lagoon CTF").start).toBe("2027-01-16T01:00:00Z")
    expect(find(first.next, "TEST Midnight Cup").start).toBe("2027-01-23T16:00:00Z")
    expect(find(first.next, "TEST All Day Jam").start).toBe("2027-01-30")
    expect(find(first.next, "TEST All Day Jam").end).toBe("2027-01-30")
  })

  test("the same file twice adds nothing", () => {
    const again = import_(first.next, "manual-test-1.ics")
    expect(again.next.events).toHaveLength(4)
    expect(again.preview.items.map((i) => i.kind)).toEqual(["same", "same", "same", "same"])
  })

  test("a moved and a cancelled event change the saved ones", () => {
    const changed = import_(first.next, "manual-test-2-changed.ics")
    expect(changed.next.events).toHaveLength(4)
    expect(find(changed.next, "TEST Lagoon CTF").start).toBe("2027-01-23T01:00:00Z")
    expect(find(changed.next, "TEST Reef Quals").called).toBe("cancelled")
  })

  test("overlaps follow the dates, and a cancelled event stops counting", () => {
    const pairs = (data: typeof first.next) => conflictsOf(data.events, now.getTime(), "Asia/Makassar")
      .map((c) => [c.a, c.b].map((id) => data.events.find((e) => e.id === id)!.name).join(" + "))
    expect(pairs(first.next)).toEqual(["TEST Lagoon CTF + TEST Reef Quals"])
    expect(pairs(import_(first.next, "manual-test-2-changed.ics").next)).toEqual(["TEST Lagoon CTF + TEST Midnight Cup"])
  })

  test("what goes out comes back as the same moments", () => {
    const out = toIcs(first.next.events, { deadlines: true, now }).text
    const back = apply(root, first.next, { type: "ics", text: out }, now)
    expect(back.next.events).toHaveLength(4)
    expect(back.preview.items.every((i) => i.kind === "same")).toBe(true)
  })
})
