import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { calendarOf } from "../studio/services/calendar/read"
import { makeTemp } from "../studio/services/temp"

// looking for a solve written twice once compared every record with every other: 20,000 took 17 seconds
test("a calendar of thousands of records is read quickly", () => {
  const root = makeTemp("rin-temp-scale-")
  const day = (n: number) => new Date(Date.UTC(2020, 0, 1) + (n % 2000) * 86400000).toISOString().slice(0, 10)
  const records = Array.from({ length: 20_000 }, (_, n) => ({ id: `m-${n}`, day: day(n), source: "ctf", kind: "solve", count: 1, origin: "manual", title: `Made up ${n}` }))
  const file = join(root, "data/activity/manual.json")
  mkdirSync(dirname(file), { recursive: true })
  mkdirSync(join(root, "src/content/writeups"), { recursive: true })
  writeFileSync(file, JSON.stringify(records))
  const start = performance.now()
  calendarOf(root, new Date("2026-12-23T00:00:00Z"))
  expect(performance.now() - start).toBeLessThan(5000)
}, 60_000)
