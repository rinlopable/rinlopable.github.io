import { expect, test } from "bun:test"
import { collect, type Entry } from "../src/lib/activity"
import { parseDailyCounts } from "../src/lib/picoctf"
import { calendarEntries, datesToCheck } from "../src/lib/solved"

const today = "2026-12-21"
const dated = (...days: string[]) => calendarEntries("picoctf", days.map((day) => ({ day })))
const onDay = (entries: Entry[], day: string) =>
  collect(entries, [], today)
    .records.filter((r) => r.day === day)
    .reduce((sum, r) => sum + r.count, 0)

test("importing the heatmap later does not count dated solves twice", () => {
  const solved = dated("2026-07-08", "2026-07-08")
  expect(onDay(solved, "2026-07-08")).toBe(2)
  expect(onDay([...solved, ...parseDailyCounts({ "2026-07-08": 3 }, [])], "2026-07-08")).toBe(3)
})

test("a number typed by hand on the same day is not added again", () => {
  const typed: Entry = { id: "m1", day: "2026-07-08", source: "picoctf", kind: "solve", count: 2 }
  expect(onDay([typed, ...dated("2026-07-08", "2026-07-08")], "2026-07-08")).toBe(2)
})

test("points out a date the heatmap does not back up", () => {
  const heatmap = parseDailyCounts({ "2026-07-07": 1 }, [])
  expect(datesToCheck(dated("2026-07-07", "2026-07-08"), heatmap)).toEqual([
    { day: "2026-07-08", dated: 1, shown: 0 },
  ])
  // newer than the file: nothing to compare with yet
  expect(datesToCheck(dated("2026-09-01"), heatmap)).toEqual([])
})
