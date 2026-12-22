/*
  A made-up year of activity with every case the calendar has to explain. The public
  files are made by the same functions that make the real ones. Nobody solved these.
*/
import type { Entry } from "../../src/lib/activity"
import { type CtfEvent, publicFiles } from "../../src/lib/ctfd"
import { calendarEntries, LEVELS, summarize } from "../../src/lib/solved"
import { ownDays } from "../../studio/services/practice/files"
import type { Item } from "../../studio/services/practice/service"

/** noon on 22 december 2026, in the site's time zone */
export const NOW = new Date("2026-12-22T04:00:00Z")

const hack = (name: string, day: string): Entry => ({ id: `ch-${name.toLowerCase().replaceAll(" ", "-")}`, day, source: "cryptohack", kind: "solve", count: 1, category: "crypto", title: name, uid: `cryptohack:general/${name.toLowerCase().replaceAll(" ", "-")}`, origin: "import" })
type Listed = { name: string; category: string; difficulty: string; day?: string; uid?: string }
const pico = (day: string, count: number): Entry => ({ id: `pico-${day}`, day, source: "picoctf", kind: "solve", count, total: true, origin: "import" })
export const hacks = [hack("New Year", "2026-01-01"), hack("Night Train", "2026-05-04"), hack("Low Tide", "2026-05-04"), hack("Old Year", "2025-12-31"), ...Array.from({ length: 9 }, (_, n) => hack(`Hack ${n}`, `2026-${["02-11", "02-12", "03-10", "04-20", "07-08", "08-15", "09-03", "10-14", "11-29"][n]}`))]
export const picos = [pico("2026-02-10", 6), pico("2026-03-10", 5), pico("2026-06-20", 2), pico("2026-09-03", 1), pico("2026-11-30", 3)]
export const manual: Entry[] = [
  { id: "maaaa", day: "2026-05-04", source: "cryptohack", kind: "solve", count: 3 },
  { id: "mbbbb", day: "2026-03-10", source: "picoctf", kind: "solve", count: 2 },
  { id: "mcccc", day: "2026-05-02", source: "ctf", kind: "event", count: 1, event: "Demo CTF 2026" },
  { id: "mdddd", day: "2026-06-01", source: "portswigger", kind: "solve", count: 1, title: "Lab Seven", category: "web" },
  { id: "meeee", day: "2026-05-04", source: "cryptohack", kind: "solve", count: 1, title: "Low Tide" },
  { id: "mffff", day: "2026-12-20", source: "rootme", kind: "solve", count: 2, category: "web" },
]
const picoList: Listed[] = [
  { name: "Hidden Pico A", category: "Cryptography", difficulty: "Easy", day: "2026-02-10" },
  { name: "Hidden Pico B", category: "Forensics", difficulty: "Medium", day: "2026-06-20" },
  { name: "Hidden Pico C", category: "Web Exploitation", difficulty: "Easy", day: "2026-09-03" },
  { name: "Hidden Pico D", category: "Web Exploitation", difficulty: "Easy", day: "2026-09-03" },
  ...Array.from({ length: 6 }, (_, n) => ({ name: `Undated Pico ${n}`, category: "General Skills", difficulty: "Easy" })),
]
const labs: Listed[] = [{ name: "Lab Seven", category: "SQL injection", difficulty: "Apprentice", day: "2026-06-02" }, { name: "Hidden Lab", category: "XSS", difficulty: "Expert", day: "2026-10-14" }, { name: "Undated Lab", category: "XSS", difficulty: "Expert" }]
const event: CtfEvent = { name: "Demo CTF 2026", showNames: false, start: "2026-05-02", end: "2026-05-03", solves: [
  { uid: "aaaaaaaaaaaa", name: "Paper Boat", category: "crypto", day: "2026-05-02", time: "14:05" },
  { uid: "bbbbbbbbbbbb", name: "Hidden Glass", category: "crypto", day: "2026-05-02" },
  { uid: "cccccccccccc", name: "Hidden Drum", category: "misc", day: "2026-05-03" },
  { uid: "dddddddddddd", name: "Hidden Cage", category: "rev" },
] }
const own = (name: string, items: Item[]) => ({ name, custom: true as const, method: "manual" as const, items })
const range: Item[] = [{ name: "Secret Door", category: "pwn", day: "2026-07-08" }, { name: "Secret Stair", category: "pwn", day: "2026-08-20" }]
const wargame: Item[] = [{ name: "Hidden Level", category: "misc", day: "2026-08-15" }]

const article = (title: string, category: string, more: string) => `---\ntitle: ${title}\ncategory: ${category}\n${more}---\n\na made-up article about ${title.toLowerCase()}.\n`

export function calendarProject(put: (path: string, content: unknown) => void) {
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("data/activity/cryptohack.json", hacks)
  put("data/activity/picoctf.json", picos)
  put("data/activity/manual.json", [...manual].sort((a, b) => a.day.localeCompare(b.day)))
  for (const [p, list] of [["picoctf", picoList], ["portswigger", labs]] as const) {
    put(`data/activity/private/${p}-solved.json`, list)
    put(`data/activity/${p}-solved.json`, calendarEntries(p, list))
    put(`data/solved/${p}.json`, summarize(list, LEVELS[p]))
  }
  put("data/activity/private/practice.json", { platforms: { "secret-range": own("Secret Range", range), "open-wargame": { ...own("Open Wargame", wargame), public: true } }, about: {}, backlog: [] })
  put("data/practice.json", [{ name: "Open Wargame", icon: "misc", total: 1, categories: [["misc", 1]] }])
  put("data/activity/practice.json", ownDays("open-wargame", wargame, new Set()))

  // one article knows its solve and has another day, one does not know its solve
  const articles = [{ id: "demo-ctf-2026/paper-boat", title: "Paper Boat", uid: "solve:aaaaaaaaaaaa", category: "crypto" }, { id: "demo-ctf-2026/drum-notes", title: "Drum Notes", category: "misc" }]
  const { competitions, calendar } = publicFiles([event], articles)
  put("data/activity/private/ctfd.json", [event])
  put("data/competitions.json", competitions)
  put("data/activity/ctf-solved.json", calendar)
  put("src/content/writeups/demo-ctf-2026/event.yaml", "name: Demo CTF 2026\nkind: competition\n")
  put("src/content/writeups/demo-ctf-2026/paper-boat/index.md", article("Paper Boat", "crypto", "uid: solve:aaaaaaaaaaaa\nsolved: 2026-05-01\ndate: 2026-05-10\ndraft: false\n"))
  put("src/content/writeups/demo-ctf-2026/drum-notes/index.md", article("Drum Notes", "misc", "solved: 2026-05-03\ndate: 2026-05-10\ndraft: false\n"))
  put("drafts/loose-notes/event.yaml", "name: Loose Notes\nkind: independent\n")
  put("drafts/loose-notes/quiet-draft/index.md", article("Quiet Draft", "forensics", "solved: 2026-08-16\ndraft: true\n"))
}
