import { beforeEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync,readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

let dir = ""
const json = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "solved-cli-"))
  mkdirSync(join(dir, "private"))
  writeFileSync(
    join(dir, "private/picoctf-solved.json"),
    JSON.stringify([{ id: 1, name: "Old One", category: "Cryptography", difficulty: "Easy" }]),
  )
})

async function cli(args: string[], input: string[]) {
  const proc = Bun.spawn(["bun", "scripts/solved.ts", ...args], {
    env: { ...process.env, ACTIVITY_DIR: dir, SOLVED_DIR: join(dir, "public") },
    stdin: new Blob([input.join("\n") + "\n"]),
    stdout: "pipe",
  })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  return out
}

test("adding updates the private list and the public counts, without names", async () => {
  await cli(["add", "picoctf"], ["Made Up, With, Commas", "Forensics", "y", "m", "", "", "y"])
  expect(json("private/picoctf-solved.json")).toHaveLength(2)
  expect(json("public/picoctf.json")).toEqual({
    total: 2,
    categories: [["Cryptography", 1], ["Forensics", 1]],
    difficulty: [["Easy", 1], ["Medium", 1]],
  })
  expect(readFileSync(join(dir, "public/picoctf.json"), "utf8")).not.toContain("Made Up")
})

test("the same name is not counted twice", async () => {
  await cli(["add", "picoctf"], ["old one", "n", ""])
  expect(json("private/picoctf-solved.json")).toHaveLength(1)
})

test("saying no changes nothing", async () => {
  const out = await cli(["add", "picoctf"], ["New", "1", "easy", "", "", "n"])
  expect(out).toContain("cancelled")
  expect(json("private/picoctf-solved.json")).toHaveLength(1)
})

const calendar = () => json("picoctf-solved.json")
const record = (day: string, nth = 1) => ({
  id: `picoctf-solved-${day}-${nth}`,
  day,
  source: "picoctf",
  kind: "solve",
  count: 1,
  origin: "import",
})

test("several in one go: dated ones reach the calendar without names, unknown ones do not", async () => {
  await cli(["add", "picoctf"], ["Secret", "1", "easy", "2026-07-08", "Other", "", "", "u", "", "y"])
  expect(calendar()).toEqual([record("2026-07-08")])
  const list = json("private/picoctf-solved.json")
  expect(list).toHaveLength(3)
  // the one that was already there stays undated
  expect(list[0].day).toBeUndefined()
})

test("enter means today", async () => {
  await cli(["add", "picoctf"], ["New", "1", "easy", "", "", "y"])
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date())
  expect(calendar()).toEqual([record(today)])
})

test("editing moves the calendar record and removing takes it away", async () => {
  await cli(["add", "picoctf"], ["New", "1", "easy", "2026-07-08", "", "y"])
  await cli(["edit", "picoctf"], ["new", "", "", "", "2026-07-09", "y"])
  expect(calendar()).toEqual([record("2026-07-09")])
  await cli(["remove", "picoctf"], ["New", "y"])
  expect(calendar()).toEqual([])
  expect(json("public/picoctf.json").total).toBe(1)
})

test("tryhackme and hack the box work the same way, down to removing the only one", async () => {
  await cli(["add", "tryhackme"], ["Secret Room", "web", "y", "easy", "2026-07-08", "", "y"])
  expect(json("tryhackme-solved.json")[0]).toMatchObject({ source: "tryhackme", kind: "room" })
  await cli(["add", "htb"], ["Secret Box", "machine", "y", "v", "u", "", "y"])
  expect(json("public/htb.json").difficulty).toEqual([["Very Easy", 1]])
  expect(json("htb-solved.json")).toEqual([])
  await cli(["remove", "tryhackme"], ["Secret Room", "y"])
  expect(json("tryhackme-solved.json")).toEqual([])
  expect(existsSync(join(dir, "public/tryhackme.json"))).toBe(false)
})

test("edit, remove and rebuild leave newer published counts alone", async () => {
  mkdirSync(join(dir, "public"))
  const published = { total: 68, categories: [], difficulty: [] }
  writeFileSync(join(dir, "public/picoctf.json"), JSON.stringify(published))
  await cli(["edit", "picoctf"], ["Old One", "", "", "", "", "y"])
  await cli(["remove", "picoctf"], ["Old One", "y"])
  await cli([], [])
  expect(json("public/picoctf.json")).toEqual(published)
})

test("a list shorter than the published counts is not built upon", async () => {
  mkdirSync(join(dir, "public"))
  const published = { total: 68, categories: [], difficulty: [] }
  writeFileSync(join(dir, "public/picoctf.json"), JSON.stringify(published))
  await cli(["add", "picoctf"], ["New", "1", "easy", "", "", "y"])
  expect(json("public/picoctf.json")).toEqual(published)
  expect(json("private/picoctf-solved.json")).toHaveLength(1)
})
