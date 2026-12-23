// What the search knows before it reads your records, and how it ranks. No page here.
import { ANSWERS, CREATE, PAGE_WORDS } from "./help-text.js"
import { GROUPS } from "./nav.js"

/** `id` is what is remembered as recent: never the name of a record */
export const FIXED = [
  ...CREATE.map((c) => ({ id: `create:${c.id}`, group: "actions", title: c.title, detail: c.about, words: c.words })),
  { id: "page:archive", group: "pages", title: "ctf archive", detail: "practice", to: "#/practice/archive", words: "old past event upsolve arsip lama ctf archive" },
  { id: "do:backup", group: "actions", title: "back up now", detail: "copy your work outside the project", words: "backup cadangan simpan copy" },
  { id: "do:theme", group: "actions", title: "switch dark or light", detail: "theme", words: "theme dark light mode tema gelap terang" },
  { id: "do:lock", group: "actions", title: "lock studio", detail: "nothing stays on screen", words: "lock kunci logout keluar" },
  { id: "do:welcome", group: "actions", title: "show the welcome", detail: "what you can do here", words: "onboarding welcome start tutorial getting started mulai pemula cara pakai new here" },
  ...GROUPS.flatMap(([group, items]) => items.map(([name, , to]) => ({ id: `page:${name}`, group: "pages", title: name, detail: group, to, words: `go open buka ${PAGE_WORDS[name]}` }))),
  ...[["appearance", "#/settings"], ["connections", "#/settings/connections"], ["editor and media", "#/settings/editor"], ["privacy", "#/settings/privacy"], ["backup settings", "#/settings/backup"], ["about studio", "#/settings/about"]]
    .map(([name, to]) => ({ id: `page:${to}`, group: "pages", title: name, detail: "settings", to, words: `settings pengaturan ${name}` })),
  ...ANSWERS.map((a, i) => ({ id: `help:${i}`, group: "help", title: a.q, detail: "help", to: `#/help/${i}`, words: a.words })),
]

export const norm = (text) => String(text ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

const FILLER = new Set("i a an the to on in of is it my me do how can want why not for and add new aku mau cara ke di yang saya bisa".split(" "))

/** best first, in groups. pages and actions forgive half the words, your records want all of them */
export function search(query, items, perGroup = 6) {
  let words = norm(query).split(" ").filter(Boolean)
  const strong = words.filter((w) => !FILLER.has(w))
  if (strong.length) words = strong
  if (!words.length) return []
  const fixed = new Set(["actions", "pages", "help"])
  const whole = norm(query)
  const ranked = items.flatMap((item) => {
    const title = norm(item.title).split(" ")
    const rest = norm(`${item.words ?? ""} ${item.detail ?? ""}`).split(" ")
    let found = 0
    let score = 0
    for (const word of words) {
      const hit = title.some((t) => t.startsWith(word)) ? 3 : rest.some((r) => r.startsWith(word)) ? 1 : 0
      if (hit) found++
      score += hit
    }
    const needed = fixed.has(item.group) ? Math.ceil(words.length / 2) : words.length
    if (found < needed) return []
    // the whole sentence, typed as it is written somewhere, wins
    const exact = norm(item.title) === whole ? 30 : ` ${norm(item.words)} `.includes(` ${whole} `) && whole.includes(" ") ? 12 : 0
    return [{ item, score: found * 10 + score + exact }]
  }).sort((a, b) => b.score - a.score)

  const groups = new Map()
  for (const { item } of ranked) {
    if (!groups.has(item.group)) groups.set(item.group, [])
    if (groups.get(item.group).length < perGroup) groups.get(item.group).push(item)
  }
  return [...groups]
}
