// Made-up write-ups in temp folders only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Conflict } from "../studio/server/store"
import { listBackups } from "../studio/services/backup"
import { patchFrontmatter } from "../studio/services/frontmatter"
import {
  addImage, createWriteup, duplicateWriteup, listTrash, listWriteups, moveWriteup, openWriteup,
  readAsset, removeImage, removeWriteup, restoreTrash, saveWriteup, solveList,
} from "../studio/services/writeups"

let root = ""
let dir = ""
let base = ""
const now = new Date("2026-06-15T04:00:00Z")
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

const put = (path: string, content: string | Uint8Array) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const get = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null)

const DRAFT = "drafts/demo-ctf/one/index.md"
const HEAD = [
  "# my comment",
  "title: One",
  "category: web",
  "uid: solve:abcdef",
  "custom:",
  "  - kept",
  "  - exactly: \"like this\"",
  "draft: true",
]
const TEXT = `---\r\n${HEAD.join("\r\n")}\r\n---\r\n\r\n## Intro\r\n\r\ntext  \r\n![a](./assets/a.png)\r\n`
const LIVE = "src/content/writeups/demo-ctf/live.md"

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "studio-writeups-"))
  root = join(base, "project")
  dir = join(base, "backups")
  put(".gitignore", "/drafts/\ndata/activity/private/\n")
  put("src/content/writeups/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put(DRAFT, TEXT)
  put("drafts/demo-ctf/one/assets/a.png", PNG)
  put(LIVE, "---\ntitle: Live\ncategory: misc\ndate: 2026-01-01\n---\n\npublished text\n")
  put("data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", showNames: false, solves: [
    { uid: "abcdef", name: "One", category: "web" },
    { uid: "ghijkl", name: "Live", category: "misc", writeup: "demo-ctf/live" },
  ] }]))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const open = (id: string) => openWriteup(root, id)
const save = (id: string, change: { hash: string; body?: string; meta?: Record<string, unknown> }) =>
  saveWriteup(root, id, change, now)

describe("frontmatter", () => {
  test("changes only the lines of the fields you changed", () => {
    const head = HEAD.join("\n")
    const next = patchFrontmatter(head, { title: "Two: the \"sequel\"", points: 100, solved: "2026-05-01", tags: ["a", "b"] })
    expect(next.split("\n").filter((line) => !head.split("\n").includes(line))).toEqual([
      'title: "Two: the \\"sequel\\""', "points: 100", "solved: 2026-05-01", "tags: [a, b]",
    ])
    expect(patchFrontmatter(head, {})).toBe(head)
    expect(patchFrontmatter(head, { custom: undefined })).not.toContain("kept")
    // text that YAML would read as something else stays text
    for (const title of ["true", "123", "2026-01-01", "- x", "a #b", "[x]", "null"]) {
      expect(Bun.YAML.parse(patchFrontmatter("title: x", { title }))).toEqual({ title })
    }
  })
})

describe("open and save", () => {
  test("opening changes nothing: not the bytes, not the time", () => {
    const old = new Date("2020-01-01T00:00:00Z")
    utimesSync(join(root, DRAFT), old, old)
    const doc = open("demo-ctf/one")
    expect(doc.body).toBe("## Intro\n\ntext  \n![a](./assets/a.png)\n")
    expect(doc.meta).toMatchObject({ title: "One", category: "web" })
    expect(doc.solve).toBe("abcdef")
    expect(get(DRAFT)).toBe(TEXT)
    expect(statSync(join(root, DRAFT)).mtime).toEqual(old)
    expect(existsSync(join(root, ".studio"))).toBe(false)
  })

  test("saving keeps everything you did not edit, line endings included", () => {
    const doc = open("demo-ctf/one")
    save("demo-ctf/one", { hash: doc.hash, body: doc.body + "more\n" })
    expect(get(DRAFT)).toBe(TEXT + "more\r\n")
    const again = open("demo-ctf/one")
    save("demo-ctf/one", { hash: again.hash, meta: { difficulty: "easy" } })
    expect(get(DRAFT)).toBe((TEXT + "more\r\n").replace("draft: true\r\n", "draft: true\r\ndifficulty: easy\r\n"))
    // nothing was invented
    expect(get(DRAFT)).not.toMatch(/date:|solved:|written:/)
  })

  test("a change made elsewhere is a conflict, never an overwrite", () => {
    const doc = open("demo-ctf/one")
    put(DRAFT, TEXT + "from vs code\r\n")
    expect(() => save("demo-ctf/one", { hash: doc.hash, body: "mine\n" })).toThrow(Conflict)
    expect(get(DRAFT)).toContain("from vs code")
  })

  test("keeps the version it replaces", () => {
    save("demo-ctf/one", { hash: open("demo-ctf/one").hash, body: "new\n" })
    const history = join(root, ".studio/history", DRAFT)
    expect(readFileSync(join(history, require("node:fs").readdirSync(history)[0]), "utf8")).toBe(TEXT)
  })

  test("refuses metadata the website would reject", () => {
    const { hash } = open("demo-ctf/one")
    for (const meta of [
      { title: "" }, { category: "cooking" }, { solved: "yesterday" }, { solved: "2026-02-30" },
      { tags: ["Has Space"] }, { points: -1 }, { date: "2026-01-01" }, { draft: false }, { uid: "x" },
    ]) expect(() => save("demo-ctf/one", { hash, meta })).toThrow()
    expect(get(DRAFT)).toBe(TEXT)
  })

  test("a published article is edited in a working copy, never in place", () => {
    const before = get(LIVE)
    const doc = open("demo-ctf/live")
    expect(doc).toMatchObject({ status: "published", working: false, solve: "ghijkl" })
    const saved = save("demo-ctf/live", { hash: doc.hash, body: "reworked\n" })
    expect(get(LIVE)).toBe(before)
    expect(get("drafts/_working/demo-ctf/live/index.md")).toContain("reworked")
    expect(open("demo-ctf/live")).toMatchObject({ status: "published", working: true, body: "reworked\n", hash: saved.hash, outdated: false })
    put(LIVE, before + "fixed a typo in the published file\n")
    expect(open("demo-ctf/live").outdated).toBe(true)
  })
})

describe("managing", () => {
  test("lists both, and never the working copies as articles", () => {
    save("demo-ctf/live", { hash: open("demo-ctf/live").hash, body: "x\n" })
    expect(listWriteups(root).map((w) => [w.id, w.status, w.working, w.group.name]).sort()).toEqual([
      ["demo-ctf/live", "published", true, "Demo CTF"],
      ["demo-ctf/one", "draft", false, "Demo CTF"],
    ])
    expect(solveList(root).map((s) => [s.uid, s.writeup])).toEqual([["abcdef", "demo-ctf/one"], ["ghijkl", "demo-ctf/live"]])
  })

  test("creates a draft with only what you said", () => {
    const id = createWriteup(root, { title: "A New: Thing", event: "demo-ctf", category: "crypto" })
    expect(id).toBe("demo-ctf/a-new-thing")
    expect(get(`drafts/${id}/index.md`)).toBe('---\ntitle: "A New: Thing"\ncategory: crypto\ndraft: true\n---\n\n')
    expect(() => createWriteup(root, { title: "A New Thing", event: "demo-ctf", category: "web" })).toThrow("already")
    // also taken by a published one
    expect(() => createWriteup(root, { title: "Live", event: "demo-ctf", category: "web" })).toThrow("already")
    const other = createWriteup(root, { title: "First", eventName: "Fresh Event 2026", category: "web" })
    expect(other).toBe("fresh-event-2026/first")
    expect(get("drafts/fresh-event-2026/event.yaml")).toContain("name: Fresh Event 2026")
    for (const bad of [{ title: "x", event: "../up", category: "web" }, { title: "", event: "demo-ctf", category: "web" }]) {
      expect(() => createWriteup(root, bad)).toThrow()
    }
  })

  test("duplicates as a new draft, without the identity or publish date", () => {
    const id = duplicateWriteup(root, "demo-ctf/live")
    expect(id).toBe("demo-ctf/live-copy")
    expect(get(`drafts/${id}/index.md`)).toBe("---\ntitle: Live (copy)\ncategory: misc\ndraft: true\n---\n\npublished text\n")
    const two = duplicateWriteup(root, "demo-ctf/one")
    expect(get(`drafts/${two}/index.md`)).not.toContain("uid:")
    expect(existsSync(join(root, `drafts/${two}/assets/a.png`))).toBe(true)
  })

  test("renames a draft, keeping its solve link", () => {
    put("data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", showNames: false, solves: [{ uid: "zzz", name: "One", category: "web", writeup: "demo-ctf/plain" }] }]))
    put("drafts/demo-ctf/plain.md", "---\ntitle: Plain\ncategory: web\ndraft: true\n---\nbody\n")
    const id = moveWriteup(root, "demo-ctf/plain", { slug: "renamed", hash: open("demo-ctf/plain").hash })
    expect(id).toBe("demo-ctf/renamed")
    expect(get("drafts/demo-ctf/plain.md")).toBeNull()
    expect(get("drafts/demo-ctf/renamed.md")).toContain("uid: solve:zzz")
    expect(() => moveWriteup(root, "demo-ctf/live", { slug: "x", hash: open("demo-ctf/live").hash })).toThrow("published")
    expect(() => moveWriteup(root, id, { slug: "one", hash: open(id).hash })).toThrow("already")
  })

  test("delete is soft, backed up first, and reversible", () => {
    expect(() => removeWriteup(root, dir, "demo-ctf/live", now)).toThrow("published")
    const trash = removeWriteup(root, dir, "demo-ctf/one", now)
    expect(get(DRAFT)).toBeNull()
    expect(listBackups(dir).map((b) => b.kind)).toEqual(["before-delete"])
    expect(listTrash(root).map((t) => [t.id, t.title])).toEqual([[trash, "One"]])
    restoreTrash(root, trash)
    expect(get(DRAFT)).toBe(TEXT)
    expect(existsSync(join(root, "drafts/demo-ctf/one/assets/a.png"))).toBe(true)
    expect(listTrash(root)).toEqual([])
  })
})

describe("images", () => {
  test("go to the article's assets, never over another file", () => {
    const first = addImage(root, "demo-ctf/one", "Screen Shot.PNG", PNG)
    const second = addImage(root, "demo-ctf/one", "Screen Shot.PNG", PNG)
    expect([first.ref, second.ref]).toEqual(["./assets/screen-shot.png", "./assets/screen-shot-2.png"])
    expect(readAsset(root, "demo-ctf/one", first.ref)).toMatchObject({ mime: "image/png" })
    expect(() => addImage(root, "demo-ctf/one", "x.png", new TextEncoder().encode("<svg onload=x>"))).toThrow("image")
    for (const ref of ["../../../.gitignore", "./assets/../index.md", "/etc/passwd"]) {
      expect(() => readAsset(root, "demo-ctf/one", ref)).toThrow()
    }
  })

  test("a single-file draft gets its own folder, and keeps its text", () => {
    put("drafts/demo-ctf/plain.md", "---\ntitle: Plain\ncategory: web\ndraft: true\n---\nbody\n")
    const { hash } = open("demo-ctf/plain")
    addImage(root, "demo-ctf/plain", "a.png", PNG)
    expect(open("demo-ctf/plain").hash).toBe(hash)
    expect(get("drafts/demo-ctf/plain/index.md")).toContain("body")
    expect(get("drafts/demo-ctf/plain.md")).toBeNull()
  })

  test("a referenced image cannot be removed", () => {
    expect(open("demo-ctf/one").images).toMatchObject([{ name: "a.png", used: true }])
    expect(() => removeImage(root, "demo-ctf/one", "a.png")).toThrow("used")
    addImage(root, "demo-ctf/one", "spare.png", PNG)
    removeImage(root, "demo-ctf/one", "spare.png")
    expect(open("demo-ctf/one").images.map((i) => i.name)).toEqual(["a.png"])
  })
})
