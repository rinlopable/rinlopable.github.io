// Create, search and help: the words people type find the right thing, and every link leads somewhere.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { ANSWERS, CREATE, PAGE_HELP, PAGE_WORDS } from "../studio/app/help-text.js"
import { GROUPS, pageOf } from "../studio/app/nav.js"
import { FIXED, search } from "../studio/app/search.js"
import { createSafeFs } from "../studio/server/safe-fs"
import { loadArt } from "../studio/services/art"
import { searchIndex } from "../studio/services/search"
import { makeTemp, removeTemp } from "../studio/services/temp"

const PAGES = GROUPS.flatMap(([, items]) => items.map(([name]) => name))
const titles = (query: string) => search(query, FIXED).flatMap(([, items]) => items.map((i) => i.title))

describe("search words", () => {
  const wanted: [string, string][] = [
    ["lomba", "I participated in a competition"],
    ["lomba", "competitions"],
    ["latihan", "practice"],
    ["tambah soal", "I solved a practice challenge"],
    ["past ctf", "I solved an old CTF challenge"],
    ["upload gambar", "I want to add media"],
    ["backup", "backups"],
    ["backup", "back up now"],
    ["publish", "how do I publish a write-up?"],
    ["not showing on website", "why is my write-up not on the website?"],
    ["kalender", "activity"],
    ["pengaturan", "settings"],
    ["sett", "settings"],
    ["how do i add a picture", "how do I add a picture or an equation?"],
  ]
  test.each(wanted)("“%s” finds %s", (query, title) => {
    expect(titles(query).slice(0, 8)).toContain(title)
  })

  test("nothing matches nonsense, and an empty search is empty", () => {
    expect(search("qqqzzz", FIXED)).toEqual([])
    expect(search("   ", FIXED)).toEqual([])
  })

  test("a record needs every word, and results come in groups", () => {
    const records = [{ group: "challenges", title: "Baby RSA", words: "cryptohack crypto" }, { group: "challenges", title: "Baby Web", words: "picoctf web" }]
    expect(search("baby rsa", records)).toEqual([["challenges", [records[0]]]])
    expect(search("baby", [...FIXED, ...records]).map(([group]) => group)).toContain("challenges")
  })
})

describe("what studio says leads somewhere", () => {
  test("every page has help and search words", () => {
    for (const name of PAGES) expect([name, Boolean(PAGE_HELP[name]), Boolean(PAGE_WORDS[name])]).toEqual([name, true, true])
  })

  test("every link goes to a real page", () => {
    const links = [...Object.values(PAGE_HELP).flatMap((h) => h.next.map(([, to]) => to)), ...ANSWERS.map((a) => a.next[1]), ...FIXED.flatMap((x) => (x.to ? [x.to] : []))]
    for (const to of links) expect([to, to === "#/" || pageOf(to) !== "home"]).toEqual([to, true])
  })

  test("eight things to create, each with an icon", () => {
    const { icons } = loadArt(createSafeFs(join(import.meta.dir, "..")))
    expect(CREATE).toHaveLength(8)
    for (const c of CREATE) expect([c.id, Boolean(icons[c.icon]), c.about.length < 80]).toEqual([c.id, true, true])
    for (const id of ["gear", "box", "brush", "page", "ask"]) expect(icons[id]).toStartWith("<svg")
  })
})

describe("your own records", () => {
  const root = makeTemp("studio-search-")
  afterAll(() => void removeTemp(root))
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  put("drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("drafts/demo-ctf/paper-boat/index.md", "---\ntitle: Paper Boat\ncategory: crypto\ndraft: true\n---\n\nsecret words in the body\n")
  put("data/activity/private/upcoming.json", JSON.stringify({ done: {}, events: [{ id: "u1", name: "Paper Lock CTF", status: "watching" }] }))

  test("names and where they lead, never the text", () => {
    const { items } = searchIndex(root, new Date("2026-12-23T04:00:00Z"))
    expect(items.find((i) => i.title === "Paper Boat")).toMatchObject({ group: "write-ups", to: "#/edit/demo-ctf/paper-boat" })
    expect(items.find((i) => i.title === "Paper Lock CTF")).toMatchObject({ group: "upcoming", to: "#/calendar/upcoming/e/u1" })
    expect(JSON.stringify(items)).not.toContain("secret words")
    for (const i of items) expect(pageOf(i.to)).not.toBe("home")
  })

  test("a broken file hides its own records only", () => {
    put("data/competitions.json", "{ not json")
    const { items } = searchIndex(root, new Date("2026-12-23T04:00:00Z"))
    expect(items.map((i) => i.title)).toContain("Paper Boat")
  })
})
