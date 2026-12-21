/* The committed public files, checked against each other. Passes with no private folder. */
import { expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { collect, dayIn, parseEntries, type Entry } from "../src/lib/activity"
import { cryptohackGroups, pwncollegeGroups, sumOf } from "../src/lib/solved-page"

const read = <T>(path: string, fallback: T): T => {
  const url = new URL(`../data/${path}`, import.meta.url)
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : fallback
}
const entries = (name: string) => parseEntries(read(`activity/${name}.json`, []))
const all = readdirSync(new URL("../data/activity/", import.meta.url))
  .filter((f) => f.endsWith(".json"))
  .flatMap((f) => entries(f.slice(0, -5)))
const sum = (list: Entry[]) => list.reduce((total, e) => total + e.count, 0)

test("every record has its own id", () => {
  expect(new Set(all.map((e) => e.id)).size).toBe(all.length)
})

test("synced platforms: /solved lists what the calendar counts", () => {
  const records = collect(all, [], dayIn(new Date())).records
  for (const [name, groups] of [["cryptohack", cryptohackGroups], ["pwncollege", pwncollegeGroups]] as const) {
    const onCalendar = records.filter((r) => r.source === name && r.origin === "import")
    expect(sumOf(groups(entries(name)))).toBe(sum(onCalendar))
  }
})

test("dated solves never outnumber the counted ones", () => {
  for (const p of ["picoctf", "portswigger", "tryhackme", "htb"]) {
    expect(sum(entries(`${p}-solved`))).toBeLessThanOrEqual(read(`solved/${p}.json`, { total: 0 }).total)
  }
  const events = read<{ name: string; total: number }[]>("competitions.json", [])
  const dated = entries("ctf-solved")
  expect(dated.filter((e) => !events.some((x) => x.name === e.event))).toEqual([])
  for (const event of events) {
    expect(sum(dated.filter((e) => e.event === event.name))).toBeLessThanOrEqual(event.total)
  }
})
