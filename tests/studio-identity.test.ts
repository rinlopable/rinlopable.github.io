/*
  One competition shaped like a real one: four recorded solves, each linked by
  path in the private list, drafts without a uid, and an event whose order names
  all four. Whatever is published, the solves stay the same four.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { collect, eventSlug, parseEntries, type WriteupSource } from "../src/lib/activity"
import { competitions } from "../src/lib/competitions"
import { explain } from "../studio/services/failure"
import { listVersions, restoreVersion } from "../studio/services/history"
import { plan, publish, type Request as Ask } from "../studio/services/publish"
import { listWriteups, moveWriteup, openWriteup, saveWriteup } from "../studio/services/writeups"

const EVENT = "Dummy CTF 2026 – Qualifier"
const DIR = "dummy-ctf-2026-qualifier"
const SOLVES = [
  ["qqqqqqqqqqqq", "paper-boat", "crypto"],
  ["wwwwwwwwwwww", "Clear Glass", "crypto"],
  ["eeeeeeeeeeee", "tin-tin-tin", "crypto"],
  ["rrrrrrrrrrrr", "cage", "misc"],
] as const
const slug = (name: string) => name.toLowerCase().replaceAll(" ", "-")
const NOW = new Date("2026-12-22T03:00:00Z")
const LATER = new Date("2027-02-03T03:00:00Z")

let dir = ""
let root = ""
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const list = (event = EVENT) => [{ name: event, showNames: false, solves: SOLVES.map(([uid, name, category]) => ({ uid, name, category, day: "2026-10-25", writeup: `${DIR}/${slug(name)}` })) }]
const LIST = "data/activity/private/ctfd.json"

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "studio-identity-"))
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put(`drafts/${DIR}/event.yaml`, `name: ${EVENT}\nkind: competition\nstart: 2026-10-25\norder: [${SOLVES.map(([, name]) => slug(name)).join(", ")}]\n`)
  for (const [, name, category] of SOLVES) {
    put(`drafts/${DIR}/${slug(name)}/index.md`, `---\ntitle: ${name}\ncategory: ${category}\nsolved: 2026-10-25\nwritten: 2026-10-26\ndraft: true\n---\n\nabout this one\n`)
  }
  put(LIST, JSON.stringify(list()))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = async (ask: Ask, now = NOW) => {
  const { token } = plan(root, ask, now)
  const result = await publish({ ...ask, root, backupDir: join(dir, "backups"), now, token, build: async () => ({ ok: true, log: "" }) })
  expect(result.ok).toBe(true)
}
const id = (name: string) => `${DIR}/${slug(name)}`
const edit = (which: string, body: string, now = NOW) => saveWriteup(root, which, { hash: openWriteup(root, which).hash, body }, now)

/** counted the way /solved and the calendar count, from the files on disk */
function counted() {
  const live = listWriteups(root).filter((w) => w.status === "published")
  const events = JSON.parse(text("data/competitions.json"))
  const { rows, warnings } = competitions(events, live.map((w) => ({
    id: w.id, uid: w.uid, title: w.title, href: `/writeups/${w.id}`, category: w.category, slug: w.group.slug, event: w.group.name, day: w.solved,
  })))
  const sources: WriteupSource[] = live.map((w) => ({ id: w.id, href: `/writeups/${w.id}`, title: w.title, group: w.group, category: w.category, uid: w.uid, solved: w.solved, published: w.published }))
  const calendar = collect(parseEntries(JSON.parse(text("data/activity/ctf-solved.json"))), sources, "2030-01-01")
  const solved = calendar.records.filter((r) => r.kind === "solve")
  return {
    rows: rows.length,
    total: rows.reduce((n, r) => n + r.total, 0),
    linked: rows.flatMap((r) => r.solves).filter((s) => s.href).length,
    days: [...new Set(rows.flatMap((r) => r.solves).map((s) => s.day))],
    uids: rows.flatMap((r) => r.solves).map((s) => s.key).sort(),
    calendar: solved.reduce((n, r) => n + r.count, 0),
    warnings: [...warnings, ...calendar.warnings.filter((w) => !w.startsWith("possible duplicate"))],
  }
}
const four = (linked: number) => ({
  rows: 1, total: 4, linked, days: ["2026-10-25"], uids: SOLVES.map(([uid]) => `solve:${uid}`).sort(), calendar: 4, warnings: [],
})

/** every public file, as one text */
const everythingPublic = () => {
  const walk = (folder: string): string[] => !existsSync(join(root, folder)) ? [] : readdirSync(join(root, folder), { withFileTypes: true }).flatMap((f) => {
    const path = `${folder}/${f.name}`
    return path === "data/activity/private" ? [] : f.isDirectory() ? walk(path) : [`${path}\n${text(path)}`]
  })
  return [...walk("src"), ...walk("data")].join("\n").toLowerCase()
}

describe("the same four solves", () => {
  test("publishing one, then all, adds links and never solves", async () => {
    for (const [i, [uid, name]] of SOLVES.entries()) {
      const { review } = plan(root, { id: id(name), action: "publish" }, NOW)
      expect(review.solve!.name).toBe(name)
      expect(review.choices).toEqual([])
      expect(review.checks.filter((c) => c.level === "error" || c.message.includes("double"))).toEqual([])
      await run({ id: id(name), action: "publish" })
      expect(text(`src/content/writeups/${id(name)}/index.md`)).toContain(`uid: solve:${uid}`)
      expect(counted()).toEqual(four(i + 1))
      const open = everythingPublic()
      for (const [, hidden] of SOLVES.slice(i + 1)) {
        expect(open).not.toContain(slug(hidden))
        expect(open).not.toContain(hidden.toLowerCase())
      }
    }
  })

  test("update, rename, unpublish, republish and restore keep who it is and when", async () => {
    const [uid, name] = SOLVES[0]
    const first = listVersions(root, id(name))
    expect(first).toEqual([])
    edit(id(name), "an early draft\n", new Date("2026-12-20T03:00:00Z"))
    await run({ id: id(name), action: "publish" })

    edit(id(name), "better\n", LATER)
    await run({ id: id(name), action: "update" }, LATER)
    expect(counted()).toEqual(four(1))

    await run({ id: id(name), action: "update", slug: "new-name" }, LATER)
    const next = `${DIR}/new-name`
    expect(counted()).toEqual(four(1))
    expect(JSON.parse(text(LIST))[0].solves[0]).toMatchObject({ uid, writeup: next, day: "2026-10-25" })

    await run({ id: next, action: "unpublish" }, LATER)
    expect(counted()).toEqual(four(0))
    expect(everythingPublic()).not.toContain("new-name")

    // the oldest version knows neither its uid nor its publication date
    const oldest = listVersions(root, next).at(-1)!
    restoreVersion(root, next, { version: oldest.version, hash: openWriteup(root, next).hash }, LATER)
    expect(openWriteup(root, next).body.trim()).toBe("about this one")
    await run({ id: next, action: "publish" }, LATER)
    const file = text(`src/content/writeups/${next}/index.md`)
    expect(file).toContain(`uid: solve:${uid}`)
    expect(file).toContain("date: 2026-12-22")
    expect(file).toContain("solved: 2026-10-25")
    expect(counted()).toEqual(four(1))
  })
})

describe("names are not identity", () => {
  test("the competition can be renamed and the links hold", async () => {
    await run({ id: id("paper-boat"), action: "publish" })
    put(LIST, JSON.stringify(list("Dummy CTF Quals (renamed)")))
    expect(eventSlug("Dummy CTF Quals (renamed)")).not.toBe(DIR)
    const { review } = plan(root, { id: id("cage"), action: "publish" }, NOW)
    expect(review.checks.filter((c) => c.level === "error" || c.message.includes("double"))).toEqual([])
    await run({ id: id("cage"), action: "publish" })
    expect(counted()).toEqual(four(2))
  })

  test("a draft moved to another folder keeps its solve", async () => {
    const next = moveWriteup(root, id("cage"), { event: "somewhere-else", hash: openWriteup(root, id("cage")).hash })
    await run({ id: next, action: "publish" })
    expect(counted()).toEqual(four(1))
  })

  test("an address used again does not inherit the old solve", () => {
    moveWriteup(root, id("cage"), { slug: "cage-old", hash: openWriteup(root, id("cage")).hash })
    put(`drafts/${id("cage")}/index.md`, "---\ntitle: another\ncategory: misc\ndraft: true\n---\n\nx\n")
    expect(openWriteup(root, id("cage")).solve).toBeUndefined()
    expect(plan(root, { id: id("cage"), action: "publish" }, NOW).review.solve).toBeUndefined()
    expect(plan(root, { id: `${DIR}/cage-old`, action: "publish" }, NOW).review.solve!.name).toBe("cage")
  })
})

describe("when it is not clear, it asks", () => {
  const unlink = (names: string[], event = EVENT) =>
    put(LIST, JSON.stringify(list(event).map((e) => ({ ...e, solves: e.solves.map(({ writeup, ...s }) => (names.includes(s.name) ? s : { ...s, writeup })) }))))
  const errors = (ask: Ask) => plan(root, ask, NOW).review.checks.filter((c) => c.level === "error").map((c) => c.message)

  test("even one matching name is offered, not taken", async () => {
    unlink(["paper-boat", "tin-tin-tin"])
    const ask: Ask = { id: id("paper-boat"), action: "publish" }
    expect(plan(root, ask, NOW).review.choices.map((c) => c.name)).toEqual(["paper-boat", "tin-tin-tin"])
    expect(errors(ask)).toEqual([expect.stringContaining("choose which recorded solve")])
    expect(plan(root, ask, NOW).review.checks.some((c) => c.message.includes("double"))).toBe(false)
    await expect(run(ask)).rejects.toThrow("choose which")
    expect(() => plan(root, { ...ask, solve: "rrrrrrrrrrrr" }, NOW)).toThrow("not free")
    await run({ ...ask, solve: "qqqqqqqqqqqq" })
    expect(counted()).toEqual(four(1))
  })

  test("a folder that matches no competition is offered every free solve", async () => {
    unlink(["cage"], "Completely Different Name")
    const ask: Ask = { id: id("cage"), action: "publish" }
    expect(plan(root, ask, NOW).review.choices.map((c) => c.name)).toEqual(["cage"])
    await run({ ...ask, solve: "rrrrrrrrrrrr" })
    expect(counted()).toEqual(four(1))
  })

  test('"none of these" goes on, says what it means, and still counts nothing twice', async () => {
    unlink(["cage"])
    const ask: Ask = { id: id("cage"), action: "publish", solve: "none" }
    expect(errors(ask)).toEqual([])
    expect(plan(root, ask, NOW).review.checks.some((c) => c.message.includes("double count"))).toBe(true)
    await run(ask)
    expect(counted().total).toBe(4)
    expect(counted().calendar).toBe(4)
  })
})

describe("a failed build, explained", () => {
  const folder = "C:\\Users\\someone\\site"
  test("names the likely cause", () => {
    const say = (log: string) => explain(log, folder).cause
    expect(say("[ImageNotFound] Could not find requested image `./assets/x.png`. Does it exist?")).toBe("an image could not be found: ./assets/x.png")
    expect(say("src/lib/a.ts:12:3 - error ts(2322): Type 'x' is not assignable.\n")).toContain("src/lib/a.ts, line 12")
    expect(say("ok\nError: something odd\n  at x")).toBe("the build stopped with: something odd")
    expect(say("\nstudio stopped the build after 5 minutes")).toContain("longer than 5 minutes")
    expect(say("10:41:48 [ERROR] [build] Caught error rendering /broken: Error: odd\nodd\n")).toBe("the page /broken could not be made: odd")
    expect(say("just noise")).toBeUndefined()
  })
  test("shortens folders and hides values", () => {
    const { log } = explain("at file:///C:/Users/someone/site/dist/x.mjs\nC:\\Users\\someone\\site\\src\\a.md\ntoken=abcdefghijkl123", folder)
    expect(log).toBe("at ./dist/x.mjs\n./src/a.md\ntoken = ••••••")
  })
})
