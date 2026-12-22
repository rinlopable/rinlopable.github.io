import { beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { publishedWriteups } from "../scripts/writeups"

let dir = ""
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "frontmatter-"))
})

const put = (path: string, head: string, body = "text") => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), `---\n${head}\n---\n\n${body}\n`)
}
const ids = () => publishedWriteups(dir).map((w) => w.id)

describe("which write-ups count as published", () => {
  test("a draft stays a draft, however the line is written", () => {
    const lines = [
      "draft: true # delete this line to publish",
      "draft: true",
      "draft: True",
      "draft:   true   ",
      'draft: "true"',
      "draft: yes",
      "'draft': true",
    ]
    lines.forEach((line, i) => put(`ctf/c${i}/index.md`, `title: T${i}\n${line}`))
    expect(ids()).toEqual([])
  })

  test("the template as copied is a draft", () => {
    const template = readFileSync(join(import.meta.dir, "../src/content/writeups/_template/challenge.md"), "utf8")
    mkdirSync(join(dir, "ctf"), { recursive: true })
    writeFileSync(join(dir, "ctf/copied.md"), template.replaceAll("\n", "\r\n"))
    expect(ids()).toEqual([])
  })

  test("only the frontmatter decides, and comments are not part of a value", () => {
    put("ctf/live.md", 'title: "A: B" # a comment\nuid: solve:abc # another\ncategory: web', "draft: true")
    put("ctf/off.md", "title: C\ndraft: false # published")
    expect(publishedWriteups(dir).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "ctf/live", title: "A: B", uid: "solve:abc", category: "web" },
      { id: "ctf/off", title: "C" },
    ])
  })

  test("a file that cannot be read for sure is not published", () => {
    put("ctf/broken.md", "title: [unclosed")
    writeFileSync(join(dir, "ctf/bare.md"), "no frontmatter here\n")
    expect(ids()).toEqual([])
  })
})
