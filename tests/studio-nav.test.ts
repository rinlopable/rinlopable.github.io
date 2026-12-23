// The sidebar: every page is listed once, and every address lights up the right one.
import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { ANSWERS, PAGE_HELP, TOPICS } from "../studio/app/help-text.js"
import { foldedFrom, GROUPS, pageOf, PHONE } from "../studio/app/nav.js"
import { FIXED, search } from "../studio/app/search.js"
import { createSafeFs } from "../studio/server/safe-fs"
import { loadArt } from "../studio/services/art"

const ITEMS = GROUPS.flatMap(([, items]) => items)

describe("studio navigation", () => {
  test("the groups and their pages", () => {
    expect(GROUPS.map(([group, items]) => [group, items.map(([name]) => name)])).toEqual([
      ["workspace", ["home", "write-ups", "import", "media"]],
      ["ctf", ["competitions", "practice", "upcoming", "activity", "statistics"]],
      ["website", ["projects", "site editor", "publishing"]],
      ["system", ["settings", "backups", "help"]],
    ])
    for (const name of PHONE) expect(ITEMS.map(([n]) => n)).toContain(name)
  })

  test("each entry leads to the page it names", () => {
    for (const [name, , to] of ITEMS) expect([to, pageOf(to)]).toEqual([to, name])
  })

  test("every address that worked before still belongs somewhere", () => {
    const routes: Record<string, string[]> = {
      home: ["#/", "#/nothing-like-this"],
      "write-ups": ["#/writeups", "#/new", "#/edit/a%2Fb", "#/history/a", "#/review/a", "#/unpublish/a"],
      import: ["#/import", "#/import/abc123"],
      media: ["#/media", "#/media/x.png"],
      competitions: ["#/competitions", "#/competitions/new", "#/competitions/add", "#/competition/demo", "#/competition/demo/add", "#/competition/demo/ctfd"],
      practice: ["#/practice", "#/practice/new", "#/practice/add", "#/practice/backlog", "#/practice/sync", "#/practice/sync/cryptohack", "#/platform/picoctf", "#/platform/picoctf/add"],
      upcoming: ["#/calendar/upcoming", "#/calendar/upcoming/discover", "#/calendar/upcoming/schedule", "#/calendar/upcoming/e/1"],
      activity: ["#/calendar", "#/calendar/look", "#/calendar/undated", "#/calendar/2026-05-04"],
      statistics: ["#/statistics", "#/statistics/practice"],
      projects: ["#/site/projects", "#/site/project/tiny-tool"],
      "site editor": ["#/site", "#/site/home", "#/site/review", "#/site/preview"],
      publishing: ["#/publishing"],
      settings: ["#/settings", "#/settings/backup", "#/settings/privacy"],
      backups: ["#/backups"],
      help: ["#/help", "#/help/2"],
    }
    for (const [page, list] of Object.entries(routes)) for (const route of list) expect([route, pageOf(route)]).toEqual([route, page])
  })

  test("every entry has its pixel icon", () => {
    const { icons } = loadArt(createSafeFs(join(import.meta.dir, "..")))
    for (const [name, icon] of ITEMS) expect([name, icons[icon]?.startsWith("<svg")]).toEqual([name, true])
  })

  test("every page says how to change and how to take back, and every guide has a place", () => {
    for (const [name] of ITEMS) {
      const page = PAGE_HELP[name]
      for (const part of ["what", "start", "edit", "undo", "counts", "public"] as const) expect(`${name} ${part}: ${page[part] ?? ""}`).not.toEndWith(": ")
    }
    const topics = TOPICS.map(([id]) => id)
    for (const guide of ANSWERS) {
      expect(topics).toContain(guide.topic)
      for (const [, route] of [guide.next]) expect(route).toStartWith("#/")
    }
  })

  test("a guide is found in indonesian or english", () => {
    const first = (words: string) => search(words, FIXED).find(([group]) => group === "help")?.[1][0]?.title
    expect(first("cara publish")).toBe("how do I publish a write-up?")
    expect(first("tambah soal latihan")).toBe("how do I record a practice solve?")
    expect(first("terkunci")).toBe("studio says it is locked, or the link does not work")
    expect(first("rumus")).toBe("how do I add a picture or an equation?")
    expect(first("unpublish")).toBe("how do I update or unpublish an article?")
    expect(first("cara backup")).toBe("how do I back up, undo or restore?")
  })

  test("folded groups are read back, and nonsense is ignored", () => {
    expect([...foldedFrom('["website","ctf","gone"]')]).toEqual(["ctf", "website"])
    for (const kept of [null, "", "{", "3", '{"ctf":true}', '"ctf"']) expect([...foldedFrom(kept)]).toEqual([])
  })
})
