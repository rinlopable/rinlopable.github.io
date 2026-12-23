import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { checkArticle, readBody } from "../studio/services/checks"
import { readMarkdown } from "../studio/services/import/markdown"
import { picturesIn, removePicture, setAlt } from "../studio/services/import/sections"
import { createImports } from "../studio/services/import/sessions"
import { publishingView } from "../studio/services/publishing"
import { makeTemp, removeTemp } from "../studio/services/temp"

let root = ""
beforeEach(() => (root = makeTemp("rin-temp-release-")))
afterEach(() => removeTemp(root))

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const check = (body: string) =>
  checkArticle({ meta: { title: "Demo", category: "misc", date: "2026-12-01" }, body, has: () => true, assets: [], published: new Set(), draftTitles: [], privateNames: [] })
const comments = (body: string) => check(body).filter((c) => c.message.includes("html comment"))

test("an html comment is said before publishing, by line and without repeating it", () => {
  const found = comments("a\n\n<!-- zebra zulu -->\n\nb <!-- another\nover two lines --> c, costs $5 <!-- x --> or $6")
  expect(found.map((c) => [c.level, c.line])).toEqual([["warning", 3], ["warning", 5], ["warning", 6]])
  expect(JSON.stringify(found)).not.toContain("zebra zulu")
})

test("a comment shown as code is not one", () => {
  expect(comments("```html\n<!-- shown -->\n```\n\nand `<!-- this -->` and \\<!-- that")).toEqual([])
})

test("the publishing page says it too, for a file changed by hand", () => {
  put("src/content/writeups/demo/a.md", "---\ntitle: A\n---\n\nfine\n")
  publishingView(root, new Date("2026-12-23T00:00:00Z"))
  put("src/content/writeups/demo/a.md", "---\ntitle: A\n---\n\nfine <!-- note -->\n")
  expect(publishingView(root, new Date("2026-12-23T00:00:00Z")).noted).toEqual(["src/content/writeups/demo/a.md"])
})

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64")
const imported = (markdown: string, ...pictures: string[]) =>
  readMarkdown([{ name: "tide.md", bytes: Buffer.from(markdown) }, ...pictures.map((name) => ({ name, bytes: new Uint8Array(PNG) }))])

test("pictures written as [a reference] come along, and the writing stays as written", () => {
  const read = imported(
    '# Tide\n\n![two][ref]\n![Low Water][]\n![shore]\n\n[REF]: two.png\n[low water]: <with space.png> "at noon"\n[shore]: ./pics/shore.png\n',
    "two.png", "with space.png", "shore.png",
  )
  expect(read.document.pieces[0].markdown).toBe(
    '# Tide\n\n![two][ref]\n![Low Water][]\n![shore]\n\n[REF]: ./assets/two.png\n[low water]: ./assets/with-space.png "at noon"\n[shore]: ./assets/shore.png',
  )
  expect([...read.pictures.keys()].sort()).toEqual(["shore.png", "two.png", "with-space.png"])
  expect(JSON.stringify(read.document.pieces[0].notes)).not.toContain("cannot copy")
})

test("links, outside pictures and code are left alone, and a picture with no file is never silent", () => {
  const body = "see [the notes][n]\n\n![far][f]\n\n```\n![x][y]\n[y]: y.png\n```\n\n[n]: notes.png\n[f]: https://example.com/a.png\n"
  const read = imported(body, "notes.png", "y.png")
  expect(read.document.pieces[0].markdown).toBe(body.trimEnd())
  expect(read.pictures.size).toBe(0)
  expect(JSON.stringify(imported("![lost][nowhere]").document.pieces[0].notes)).toContain("cannot copy")
  const missing = imported("![gone][g]\n\n[g]: gone.png")
  expect(missing.document.pictures).toMatchObject([{ name: "gone.png", missing: "gone.png" }])
})

test("a picture by reference is a picture to the publish checks, not a broken link", () => {
  const body = "![two][ref]\n\n[ref]: ./assets/two.png\n"
  expect(readBody(body).references).toMatchObject([{ image: true, alt: "two", target: "./assets/two.png" }])
  expect(check(body).filter((c) => c.level === "error")).toEqual([])
})

test("the desk sees a referenced picture too: it is copied, described and taken out whole", () => {
  const body = "before\n\n![two][ref]\n\nafter\n\n[ref]: ./assets/two.png\n"
  expect(picturesIn(body).map((p) => [p.name, p.alt])).toEqual([["two.png", "two"]])
  const edit = (e: { from: number; to: number; insert: string }) => body.slice(0, e.from) + e.insert + body.slice(e.to)
  expect(edit(setAlt(body, "two.png", "low water")!)).toContain("![low water][ref]")
  const gone = edit(removePicture(body, "two.png")!)
  expect(gone).not.toContain("two")
  expect(gone).toContain("before")
  expect(gone).toContain("after")
})

test("a damaged document says it is damaged, by its own kind", () => {
  put(".gitignore", "/.studio/\n")
  const imports = createImports(root, () => new Date())
  const start = (name: string) => () => imports.start(name, Buffer.from("not really one"))
  expect(start("notes.docx")).toThrow("this .docx file is damaged")
  expect(start("notes.pdf")).toThrow("this .pdf file is damaged")
  expect(start("notes.txt")).toThrow("only .pdf and .docx files can be imported")
})
