/*
  A made-up year and a half for the statistics page: all five radar categories,
  a few outside them, solves without a day, two competitions, published and draft
  write-ups. Nothing here is anyone's real record.
*/
import type { Entry } from "../../src/lib/activity"

type Put = (path: string, content: unknown) => void

const tally = (list: (string | number)[]) => [...list.reduce((map, key) => map.set(key, (map.get(key) ?? 0) + 1), new Map<string | number, number>())].sort((a, b) => b[1] - a[1])

export function statisticsProject(put: Put) {
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")

  const hacks: Entry[] = ["2025-09-14", "2025-11-02", "2026-03-07", "2026-07-20", "2026-07-21", "2026-07-22", "2026-10-03", "2026-11-18", "2026-12-05", "2026-12-20", "2026-12-21"]
    .map((day, n) => ({ id: `cryptohack-${n}`, day, source: "cryptohack", kind: "solve", count: 1, category: "crypto", title: `Round ${n + 1}`, uid: `cryptohack:${n < 6 ? "introduction" : "general"}/round-${n + 1}`, origin: "import" }))
  put("data/activity/cryptohack.json", hacks)

  const pico = [
    ["Cryptography", "Easy", "2026-02-11"], ["Cryptography", "Medium", "2026-10-08"], ["Forensics", "Easy", "2026-10-09"], ["Forensics", "Medium", "2026-12-12"],
    ["Reverse Engineering", "Easy", "2026-11-14"], ["Reverse Engineering", "Hard", ""], ["Binary Exploitation", "Easy", "2026-11-15"], ["General Skills", "Easy", "2026-12-18"],
    ["General Skills", "Easy", ""], ["Web Exploitation", "Easy", "2026-09-30"], ["General Skills", "Easy", ""], ["Forensics", "Easy", ""],
  ].map(([category, difficulty, day], n) => ({ name: `Practice ${n + 1}`, category, difficulty, ...(day && { day }) }))
  put("data/activity/private/picoctf-solved.json", pico)
  put("data/solved/picoctf.json", { total: pico.length, categories: tally(pico.map((p) => p.category)), difficulty: tally(pico.map((p) => p.difficulty)) })
  put("data/activity/picoctf-solved.json", pico.flatMap((p, n) => (p.day ? [{ id: `picoctf-solved-${p.day}-${n}`, day: p.day, source: "picoctf", kind: "solve", count: 1, origin: "import" }] : [])))

  const labs = Array.from({ length: 5 }, (_, n) => ({ name: `Lab ${n + 1}`, category: "SQL injection", difficulty: n < 3 ? "Apprentice" : "Practitioner" }))
  put("data/activity/private/portswigger-solved.json", labs)
  put("data/solved/portswigger.json", { total: 5, categories: [["SQL injection", 5]], difficulty: tally(labs.map((l) => l.difficulty)) })

  const demo = [["aaaaaaaaaaaa", "Paper Boat", "crypto", 100], ["bbbbbbbbbbbb", "Clear Glass", "forensics", 200], ["cccccccccccc", "Tin Drum", "pwn", 300], ["dddddddddddd", "Cage", "misc", 50]]
    .map(([uid, name, category, points]) => ({ uid, name, category, points, day: "2026-05-02" }))
  const lantern = [["eeeeeeeeeeee", "Wick", "crypto"], ["ffffffffffff", "Shade", "rev"], ["gggggggggggg", "Glow", "forensics"], ["hhhhhhhhhhhh", "Moth", "pwn"], ["iiiiiiiiiiii", "Flame", "web"], ["jjjjjjjjjjjj", "Soot", "misc"]]
    .map(([uid, name, category], n) => ({ uid, name, category, day: n < 4 ? "2026-12-12" : "2026-12-13" }))
  const events = [
    { name: "Demo CTF 2026", showNames: false, start: "2026-05-02", end: "2026-05-03", team: "a made-up team", rank: 4, teams: 80, score: 2400, solves: demo },
    { name: "Lantern CTF 2026", showNames: false, start: "2026-12-12", end: "2026-12-13", solves: lantern },
  ]
  put("data/activity/private/ctfd.json", events)
  put("data/competitions.json", events.map((e) => ({ name: e.name, total: e.solves.length, categories: tally(e.solves.map((s) => s.category)), solves: e.solves.map(({ uid, category, day }) => ({ uid, category, day })) })))
  put("data/activity/ctf-solved.json", events.flatMap((e) => e.solves.map((s) => ({ id: `ctf-${s.uid}`, uid: `solve:${s.uid}`, day: s.day, source: "ctf", kind: "solve", count: 1, event: e.name, category: s.category, origin: "import" }))))

  put("data/activity/manual.json", [{ id: "hand-1", day: "2026-12-19", source: "rootme", kind: "solve", count: 2 }])

  const article = (title: string, category: string, more: string) => `---\ntitle: ${title}\ndescription: made up\ncategory: ${category}\n${more}\n---\n\nnothing secret here.\n`
  put("src/content/writeups/demo-ctf-2026/event.yaml", "name: Demo CTF 2026\nkind: competition\n")
  put("src/content/writeups/demo-ctf-2026/paper-boat/index.md", article("Paper Boat", "crypto", "solved: 2026-05-02\ndate: 2026-05-09\nuid: solve:aaaaaaaaaaaa\ndraft: false"))
  put("src/content/writeups/demo-ctf-2026/clear-glass/index.md", article("Clear Glass", "forensics", "solved: 2026-05-02\ndate: 2026-06-01\nuid: solve:bbbbbbbbbbbb\ndraft: false"))
  put("drafts/demo-ctf-2026/tin-drum/index.md", article("Tin Drum", "pwn", "solved: 2026-05-02\nwritten: 2026-05-04\nuid: solve:cccccccccccc\ndraft: true"))
  put("drafts/notes/loose-thought/index.md", article("A Loose Thought", "misc", "draft: true"))
}
