import { beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { collect, type Entry } from "../src/lib/activity"
import { parseDailyCounts } from "../src/lib/picoctf"

const [day] = parseDailyCounts({ data: { "2025-07-13": 8 } }, [])
const manual = (count: number, extra: Partial<Entry> = {}): Entry => ({
  id: `m${count}`, day: "2025-07-13", source: "picoctf", kind: "solve", count, ...extra,
})
const total = (entries: Entry[], writeups: Parameters<typeof collect>[1] = []) =>
  collect(entries, writeups, "2030-01-01").records
    .filter((r) => r.kind === "solve")
    .reduce((sum, r) => sum + r.count, 0)

describe("picoctf daily counts", () => {
  test("a day becomes one record holding only a date and a number", () => {
    expect(day).toEqual({
      id: "pico-2025-07-13", day: "2025-07-13", source: "picoctf",
      kind: "solve", count: 8, total: true, origin: "import",
    })
  })

  test("accepts bare or wrapped data, several at once, and ignores zero days", () => {
    const days = parseDailyCounts([{ "2025-07-13": 8 }, { data: { "2025-07-14": 0, "2025-07-10": 1 } }], [])
    expect(days.map((e) => [e.day, e.count])).toEqual([["2025-07-10", 1], ["2025-07-13", 8]])
    for (const bad of [null, { "13/07/2025": 1 }, { "2025-07-13": "8" }, { "2025-07-13": -1 }]) {
      expect(() => parseDailyCounts(bad, [])).toThrow()
    }
  })

  test("a later, smaller number never lowers a saved day", () => {
    expect(parseDailyCounts({ "2025-07-13": 2 }, [day])[0].count).toBe(8)
    expect(parseDailyCounts({ "2025-07-13": 11 }, [day])[0].count).toBe(11)
  })

  test("the day's total includes what is known from elsewhere", () => {
    expect(total([day, manual(3)])).toBe(8)
    expect(total([day, manual(10)])).toBe(10)
    expect(total([day, manual(1, { title: "x" })])).toBe(8)
    expect(total([day, manual(3), manual(1, { title: "x" })])).toBe(8)
    // a write-up solve on that day is one of the eight, not a ninth
    const writeup = {
      id: "picoctf/c", href: "/w", title: "c", category: "web", solved: "2025-07-13",
      group: { slug: "picoctf", name: "picoCTF", kind: "platform" },
    }
    expect(total([day], [writeup])).toBe(8)
  })

  test("manual counts marked additional are added on top", () => {
    expect(total([{ ...day, overlap: "additional" }, manual(3)])).toBe(11)
  })
})

let dir = ""
const file = (name: string) => join(dir, name)
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "activity-pico-"))
  mkdirSync(file("private/exports"), { recursive: true })
})

async function load(answers: string[], data?: object) {
  if (data) writeFileSync(file("private/exports/picoctf.json"), JSON.stringify(data))
  const child = Bun.spawn(["bun", "scripts/sync.ts", "picoctf"], {
    env: { ...process.env, ACTIVITY_DIR: dir },
    stdin: new Blob([answers.map((a) => `${a}\n`).join("")]),
    stdout: "pipe", stderr: "pipe",
  })
  const out = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text())
  await child.exited
  return out
}

describe("activity:import picoctf", () => {
  test("previews, saves, repeats safely and takes updates", async () => {
    const out = await load(["y"], { "2025-07-13": 8, "2025-07-10": 1 })
    expect(out).toContain("9 solves on 2 days")
    expect(out).toContain("8 solves")
    const saved = readFileSync(file("picoctf.json"), "utf8")
    expect(await load([])).toContain("already up to date")
    expect(readFileSync(file("picoctf.json"), "utf8")).toBe(saved)

    const next = await load(["y"], { "2025-07-13": 9 })
    expect(next).toContain("2025-07-13: 8 → 9")
    expect(JSON.parse(readFileSync(file("picoctf.json"), "utf8")).map((e: Entry) => e.count)).toEqual([1, 9])
  })

  test("without a file it explains and writes nothing", async () => {
    expect(await load([])).toContain("picoctf.json")
    expect(existsSync(file("picoctf.json"))).toBe(false)
  })
})
