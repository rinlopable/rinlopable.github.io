import { beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// every run works on a throwaway file, never on data/activity/manual.json
const file = join(mkdtempSync(join(tmpdir(), "activity-")), "manual.json")
const read = () => JSON.parse(readFileSync(file, "utf8"))

async function cli(args: string[], answers: string[]) {
  const proc = Bun.spawn(["bun", "scripts/activity.ts", ...args], {
    env: { ...process.env, ACTIVITY_FILE: file },
    stdin: new TextEncoder().encode(answers.map((a) => `${a}\n`).join("")),
    stdout: "pipe",
    stderr: "pipe",
  })
  const out = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text())
  return { out, code: await proc.exited }
}

beforeEach(() => writeFileSync(file, "[]\n"))

describe("activity commands", () => {
  test("three unnamed picoctf solves in a few keys", async () => {
    // platform, type, date, count, names, details, another, save
    await cli(["add"], ["1", "", "", "3", "", "", "", ""])
    expect(read()).toMatchObject([{ source: "picoctf", kind: "solve", count: 3 }])
  })

  test("shortcut arguments and a past date", async () => {
    // names, details, another, save
    await cli(["add", "picoctf", "3", "2026-01-05"], ["", "", "", ""])
    expect(read()).toMatchObject([{ day: "2026-01-05", count: 3 }])
  })

  test("batch with names splits into named entries and the rest", async () => {
    await cli(["add"], [
      "cryptohack", "", "2026-02-01", "3", "a, b", "", "y",
      "rootme", "", "2026-02-02", "1", "", "", "", "y",
    ])
    expect(read().map((e: { title?: string; count: number }) => [e.title, e.count])).toEqual([
      ["a", 1], ["b", 1], [undefined, 1], [undefined, 1],
    ])
  })

  test("saying no, or stopping halfway, changes nothing", async () => {
    await cli(["add"], ["1", "", "", "3", "", "", "", "n"])
    const half = await cli(["add"], ["1", ""])
    expect(half.out).toContain("cancelled")
    expect(read()).toEqual([])
  })

  test("bad input is asked again, duplicates are pointed out", async () => {
    await cli(["add", "picoctf", "2", "2026-01-05"], ["", "", "", ""])
    const again = await cli(["add"], [
      "99", "1", "", "2030-01-01", "2026-01-05", "0", "2", "", "", "", "",
    ])
    expect(again.out).toContain("not a past or present date")
    expect(again.out).toContain("possible duplicate")
    expect(read().length).toBe(2)
  })

  test("a flag is never stored", async () => {
    const run = await cli(["add"], ["1", "", "", "1", "picoCTF{nope}", "", "", ""])
    expect(run.out).toContain("flag")
    expect(read()).toEqual([])
  })

  test("list, edit and remove", async () => {
    await cli(["add", "htb", "1", "2026-01-05"], ["", "", "", ""])
    const [{ id }] = read()
    expect((await cli(["list"], [])).out).toContain(id)
    // platform, type, date, count, category, event, save
    await cli(["edit", id], ["", "", "2026-01-06", "2", "", "", ""])
    expect(read()).toMatchObject([{ id, day: "2026-01-06", count: 2 }])
    await cli(["remove", id], ["y"])
    expect(read()).toEqual([])
  })

  test("a broken file is reported, not overwritten", async () => {
    writeFileSync(file, "{ nope")
    const run = await cli(["add"], ["1", "", "", "1", "", "", "", ""])
    expect(run.code).toBe(1)
    expect(readFileSync(file, "utf8")).toBe("{ nope")
    expect(existsSync(`${file}.tmp`)).toBe(false)
  })
})
