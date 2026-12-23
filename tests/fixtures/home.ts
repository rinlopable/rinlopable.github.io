/*
  A made-up workspace as full as a real one gets: drafts, published write-ups,
  several platforms, competitions, the ctf archive, a watchlist, a picture that
  is missing and an import that was never finished. None of it is anyone's.
*/
import { mkdirSync, utimesSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createImports } from "../../studio/services/import/sessions"
import { emptyRow } from "../../studio/services/practice/rows"
import { baseOf, type Op, planPractice, savePractice } from "../../studio/services/practice/service"
import { statisticsProject } from "./statistics"

export const HOME_NOW = new Date("2026-12-23T04:00:00Z")

const writer = (root: string) => (path: string, content: unknown) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content))
}

/** nothing at all: what the very first opening looks like */
export function emptyHome(root: string) {
  writer(root)(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
}

const DRAFTS: [string, string, string, number, string?][] = [
  // folder, title, category, hours since it was edited
  ["lantern-ctf-2026/moth-light", "Moth Light", "pwn", 2],
  ["lantern-ctf-2026/soot-and-ash", "Soot and Ash", "misc", 26],
  ["harbor-demo-2023/tide-clock", "Tide Clock", "crypto", 50],
  ["harbor-demo-2023/low-water", "Low Water", "forensics", 75],
  ["demo-ctf-2026/cage", "Cage", "misc", 190],
  ["notes/padding-oracle-notes", "Notes on Padding Oracles", "notes", 300],
]

export function homeProject(root: string, backupDir: string, { many = 0 } = {}) {
  const put = writer(root)
  statisticsProject(put)
  put("data/solved/tryhackme.json", { total: 96, categories: [["rooms", 96]], difficulty: [] })

  put("drafts/lantern-ctf-2026/event.yaml", "name: Lantern CTF 2026\nkind: competition\n")
  put("drafts/harbor-demo-2023/event.yaml", "name: Harbor Demo 2023\nkind: platform\n")
  put("drafts/notes/event.yaml", "name: notes\nkind: independent\n")
  const extra = Array.from({ length: many }, (_, n) => [`notes/scrap-${n + 1}`, `Scrap Note ${n + 1}: a rather long title that keeps on going`, "misc", 400 + n * 5] as (typeof DRAFTS)[number])
  for (const [id, title, category, hours] of [...DRAFTS, ...extra]) {
    const path = `drafts/${id}/index.md`
    const picture = id.endsWith("soot-and-ash") ? "\n![the strange dump](./assets/dump.png)\n" : ""
    put(path, `---\ntitle: ${title}\ndescription: made up\ncategory: ${category}\ndraft: true\n---\n\nmade up words.\n${picture}`)
    const at = new Date(HOME_NOW.getTime() - hours * 3_600_000)
    utimesSync(join(root, path), at, at)
  }

  // two events of the ctf archive: one counted on the website, one private
  const save = (op: Op) => {
    const planned = planPractice(root, op, baseOf(root), HOME_NOW)
    savePractice({ root, backupDir, now: HOME_NOW, op, base: baseOf(root), token: planned.token })
  }
  const solve = (name: string, category: string, day: string) => ({ row: { ...emptyRow(), name, category, day } })
  save({ type: "archive", event: { event: "Harbor Demo", year: "2023" }, rows: [solve("Tide Clock", "crypto", "18/12/2026"), solve("Low Water", "forensics", "19/12/2026"), solve("Spring Tide", "rev", "")] })
  save({ type: "archive", event: { event: "Paper Kite Finals", year: "2025" }, rows: [solve("Box Kite", "web", "21/11/2026"), solve("Red Tail", "crypto", "22/11/2026"), solve("Long String", "misc", "22/12/2026"), solve("High Wind", "pwn", "23/12/2026")] })
  save({ type: "platform-edit", platform: "archive-paper-kite-finals-2025", fields: { public: true } } as Op)

  put("data/activity/private/upcoming.json", {
    done: {},
    events: [
      ["winter", "Winter Byte Jam", "2026-12-29T00:00:00Z", "2026-12-30T00:00:00Z", { status: "registered" }],
      ["paper", "Paper Lock CTF", "2026-12-26T01:00:00Z", "2026-12-27T13:00:00Z", { regDeadline: "2026-12-24T16:00:00Z" }],
      ["cold", "Cold Start Finals", "2027-01-09T02:00:00Z", "2027-01-11T02:00:00Z", {}],
      ["kettle", "Old Kettle CTF", "2026-12-12T02:00:00Z", "2026-12-13T02:00:00Z", { status: "participated", writeupDeadline: "2026-12-28" }],
    ].map(([id, name, start, end, more]) => ({ id, uid: `${id}@rinverse`, name, status: "watching", zone: "Asia/Jakarta", source: { kind: "manual", at: "2026-12-01T00:00:00Z" }, start, end, ...(more as object) })),
  })

  // the files the statistics fixture wrote are older than the ones above
  for (const [path, days] of [["drafts/demo-ctf-2026/tin-drum", 20], ["drafts/notes/loose-thought", 45], ["src/content/writeups/demo-ctf-2026/paper-boat", 30], ["src/content/writeups/demo-ctf-2026/clear-glass", 60]] as const) {
    const at = new Date(HOME_NOW.getTime() - days * 86_400_000)
    utimesSync(join(root, path, "index.md"), at, at)
  }

  createImports(root, () => HOME_NOW).markdown([{ name: "kettle-notes.md", bytes: new TextEncoder().encode("# Kettle\n\nboil it twice.\n") }])
}
