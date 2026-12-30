/* Markdown into private drafts, in a made-up project. no converter is set up here on purpose. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { readMarkdown } from "../studio/services/import/markdown"
import type { Work } from "../studio/services/import/sections"
import { makeTemp } from "../studio/services/temp"

const PORT = 4996
const ORIGIN = `http://127.0.0.1:${PORT}`
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
const bytes = (text: string) => new TextEncoder().encode(text)
let base = ""
let root = ""
let app: ReturnType<typeof createApp>
let auth: Record<string, string> = {}

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(base, path)), { recursive: true })
  writeFileSync(join(base, path), content)
}
const get = (path: string) => readFileSync(join(root, path), "utf8")

async function call(path: string, body?: unknown) {
  const form = body instanceof FormData
  const response = await app.fetch(new Request(ORIGIN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { host: `127.0.0.1:${PORT}`, ...auth, ...(body !== undefined && { origin: ORIGIN }) },
    ...(body !== undefined && { body: form ? body : JSON.stringify(body) }),
  }))
  const data = (await response.json()) as any
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}
async function upload(files: Record<string, string | Uint8Array>) {
  const form = new FormData()
  for (const [name, content] of Object.entries(files)) form.append("files", new File([content as BlobPart], name))
  return (await call("/api/import/markdown", form)).id as string
}
const open = (id: string) => call(`/api/import/open?id=${id}`)
async function edit(id: string, change: (work: Work) => void) {
  const { session, work } = await open(id)
  change(work)
  return call("/api/import/save", { id, rev: session.rev, work })
}
const review = async (id: string) => call(`/api/import/review?id=${id}`)
const make = async (id: string) => call("/api/import/create", { id, token: (await review(id)).token, confirm: true })

beforeEach(async () => {
  base = makeTemp("studio-markdown-")
  root = join(base, "project")
  put("project/.gitignore", "/drafts/\ndata/activity/private/\n/.studio/\n")
  put("project/drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("project/data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", solves: [{ uid: "abcdef", name: "Paper Boat", category: "crypto", day: "2026-05-01" }] }]))
  app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => new Date("2026-06-15T04:00:00Z") })
  auth = {}
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

/* informal on purpose: none of this may be tidied up */
const WRITING = `so basically  i was stuck for like 3 hrs lol
dont ask why . anyway!!

## step one

\`\`\`python
def fold(n):
\treturn 2 ** n


# not a heading, and ![not a picture](inside.png)
\`\`\`

inline \`![nope](code.png)\` and $c \\equiv m^e$, then

$$
x^2 + y^2
$$

| a | b |
|---|---|
| 1 | 2 |

:spoiler[flag{demo}] [a link](https://example.com/a_(b)) ünïcödé 日本語 🚩

:::note
keep   these   spaces
:::`

describe("reading markdown", () => {
  test("frontmatter becomes details, the writing stays byte for byte", async () => {
    const id = await upload({ "boat.md": `---\ntitle: Paper Boat\ncategory: Cryptography\ntags: [rsa, Warm Up]\ndescription: a small one\ndifficulty: Easy\npoints: 100\nsolved: 2026-05-02\nevent: Demo CTF\ndraft: false\n---\n\n${WRITING}\n` })
    const { work, session } = await open(id)
    expect(session.kind).toBe("markdown")
    expect(work.sections).toHaveLength(1)
    expect(work.sections[0]).toMatchObject({ title: "Paper Boat", chosen: true, text: WRITING })
    expect(work.setup).toBe(true)
    const [draft] = (await review(id)).review.drafts
    expect(draft.meta).toEqual({ category: "crypto", solved: "2026-05-02", difficulty: "easy", points: 100, tags: ["rsa", "warm-up"], description: "a small one" })
    expect(draft.event.slug).toBe("demo-ctf")
    await make(id)
    const written = get("drafts/demo-ctf/paper-boat/index.md")
    expect(written.slice(written.indexOf("\n---\n") + 6)).toBe(`${WRITING}\n`)
    // private, whatever the file said
    expect(written).toContain("draft: true")
    expect(written).not.toContain("draft: false")
    expect(existsSync(join(root, "src/content/writeups"))).toBe(false)
  })

  test("without frontmatter the title is the first heading or the file name, and nothing else is filled in", async () => {
    const read = readMarkdown([
      { name: "shifting-away-rinverse.md", bytes: bytes("just words\n\n```\n# in code\n```\n") },
      { name: "b.markdown", bytes: bytes("# The **Real** Title\r\n\r\ntext\r\n") },
    ])
    expect(read.files.map((f) => f.title)).toEqual(["shifting away rinverse", "The Real Title"])
    expect(read.document.pieces.flatMap((p) => p.facts!)).toEqual([])
    // line endings are not writing
    expect(read.document.pieces[1].markdown).toBe("# The **Real** Title\n\ntext")
    expect(read.document.pieces[1].notes[0].message).toContain("twice")
  })

  test("a date is offered, never taken as the solved date", async () => {
    const id = await upload({ "a.md": "---\ntitle: A\ncategory: web\nevent: Demo CTF\ndate: 2024-03-04\n---\ntext\n" })
    const [draft] = (await review(id)).review.drafts
    expect(draft.meta.solved).toBeUndefined()
    expect(draft.meta.written).toBeUndefined()
    expect(draft.warnings.map((w: any) => w.message).join()).toContain("not what it is the date of")
  })

  test("frontmatter that cannot be read stays in the text and is pointed out", async () => {
    const source = "---\ntitle: [unclosed\ncategory: web\n---\n\nbody\n"
    const read = readMarkdown([{ name: "broken.md", bytes: bytes(source) }])
    expect(read.document.pieces[0].markdown).toBe(source.trimEnd())
    expect(read.document.pieces[0].notes[0].message).toContain("frontmatter could not be read")
    // a divider at the start is only a divider
    expect(readMarkdown([{ name: "d.md", bytes: bytes("---\n\nbody\n") }]).document.pieces[0].notes).toEqual([])
  })

  test("what cannot be used is refused without writing anything", async () => {
    await expect(upload({ "a.md": "   \n\n" })).rejects.toThrow("no text")
    await expect(upload({ "a.md": new Uint8Array([0xff, 0xfe, 0x41, 0x00]) })).rejects.toThrow("utf-8")
    await expect(upload({ "shot.png": PNG })).rejects.toThrow("at least one .md")
    await expect(upload({ "a.md": "x", "run.exe": "x" })).rejects.toThrow("not markdown")
    expect((await call("/api/import")).imports).toEqual([])
  })
})

describe("pictures", () => {
  const text = `![one](./img/my%20shot.png "a title")\n\n![two](<other shot.png>)\n\n![far](https://example.com/x.png)\n\n![gone](images/gone.png)`

  test("ones that came along are copied, a missing one blocks until you choose it", async () => {
    const id = await upload({ "p.md": `---\ntitle: P\ncategory: web\nevent: Demo CTF\n---\n${text}\n`, "my shot.png": PNG, "other shot.png": PNG })
    let [draft] = (await review(id)).review.drafts
    expect(draft.errors).toEqual(["the picture images/gone.png is missing. choose it, or take it out of the text"])
    await expect(make(id)).rejects.toThrow()

    const response = await app.fetch(new Request(`${ORIGIN}/api/import/picture?id=${id}&name=gone.png`, { method: "POST", headers: { host: `127.0.0.1:${PORT}`, origin: ORIGIN, ...auth }, body: PNG }))
    const own = ((await response.json()) as { name: string }).name
    await edit(id, (w) => (w.replaced = { "gone.png": own }))
    ;[draft] = (await review(id)).review.drafts
    expect(draft.errors).toEqual([])
    await make(id)
    expect(get("drafts/demo-ctf/p/index.md")).toContain(`![one](./assets/my-shot.png "a title")\n\n![two](./assets/other-shot.png)\n\n![far](https://example.com/x.png)\n\n![gone](./assets/gone.png)`)
    for (const name of ["my-shot", "other-shot", "gone"]) expect(existsSync(join(root, `drafts/demo-ctf/p/assets/${name}.png`))).toBe(true)
  })

  test("a path cannot reach outside, and a file that is no picture is not one", () => {
    const read = readMarkdown([{ name: "p.md", bytes: bytes("![a](../../secret.png) ![b](fake.png)\n") }, { name: "fake.png", bytes: bytes("not a picture") }])
    expect(read.pictures.size).toBe(0)
    expect(read.document.pictures.map((p) => p.name)).toEqual(["secret.png", "fake.png"])
    expect(read.document.pictures.every((p) => p.missing)).toBe(true)
  })

  test("an svg comes in as the png studio drew from it", () => {
    const read = readMarkdown([{ name: "p.md", bytes: bytes("![flow](flow.svg) ![gone](lost.svg)\n") }, { name: "flow.svg.png", bytes: PNG }])
    expect(read.document.pieces[0].markdown).toBe("![flow](./assets/flow.png) ![gone](./assets/lost.png)")
    expect([...read.pictures.keys()]).toEqual(["flow.png"])
    expect(read.document.pictures[1].how).toBe("lost.svg was not among the files you chose")
  })

  test("a cover from the frontmatter, and ways of writing that are only pointed out", () => {
    const read = readMarkdown([{ name: "p.md", bytes: bytes("---\ncover: ./c.png\ncoverAlt: a cat\nmystery: 1\n---\n![[wiki.png]]\n<img src='x.png'>\n") }, { name: "c.png", bytes: PNG }])
    expect(read.files[0]).toMatchObject({ cover: "./assets/c.png", coverAlt: "a cat" })
    expect(read.document.pieces[0].markdown).toBe("![[wiki.png]]\n<img src='x.png'>")
    const notes = read.document.pieces[0].notes.map((n) => n.message).join("\n")
    expect(notes).toContain("cannot copy")
    expect(notes).toContain("not carried over from the frontmatter: mystery")
  })
})

describe("several files, events and solves", () => {
  const file = (title: string, more = "") => `---\ntitle: ${title}\ncategory: crypto\n${more}---\nbody of ${title}\n`

  test("one import for all of them, each with its own event, and duplicates are stopped", async () => {
    const id = await upload({ "a.md": file("One", "event: Demo CTF\n"), "b.md": file("Two") })
    let { work, session } = await open(id)
    expect(session.name).toBe("2 markdown files")
    expect(work.setup).toBe(false)
    let { drafts } = (await review(id)).review
    expect(drafts.map((d: any) => d.errors)).toEqual([[], ["choose an event"]])

    await edit(id, (w) => (w.defaults = { eventName: "Old CTF 2023", start: "2023-04-01" }))
    ;({ drafts } = (await review(id)).review)
    // a file that names its event keeps it
    expect(drafts.map((d: any) => d.event.slug)).toEqual(["demo-ctf", "old-ctf-2023"])
    await make(id)
    expect(get("drafts/old-ctf-2023/event.yaml")).toContain("kind: competition")

    const again = await upload({ "a.md": file("One", "event: Demo CTF\n") })
    const second = (await review(again)).review
    expect(second.drafts[0].duplicates[0].why).toContain("already a write-up")
    expect(second.ready).toBe(false)
  })

  test("solved afterwards from an archive: the new event is not one you competed in", async () => {
    const id = await upload({ "a.md": file("Old One") })
    await edit(id, (w) => Object.assign(w, { defaults: { eventName: "Old CTF 2022", archive: "yes" }, setup: true }))
    await edit(id, (w) => (w.sections[0].record = "new"))
    expect((await review(id)).review.drafts[0].record.problem).toContain("not a competition")
    await edit(id, (w) => delete w.sections[0].record)
    await make(id)
    expect(get("drafts/old-ctf-2022/event.yaml")).toContain("kind: platform")
    expect(existsSync(join(root, "data/competitions.json"))).toBe(false)
  })

  test("linking a solve you already have counts nothing twice", async () => {
    const before = get("data/activity/private/ctfd.json")
    const id = await upload({ "a.md": file("Paper Boat") })
    await edit(id, (w) => (w.sections[0].solve = "abcdef"))
    const made = await make(id)
    expect(made.solves).toBe(0)
    expect(get("drafts/demo-ctf/paper-boat/index.md")).toContain("uid: solve:abcdef")
    expect(get("data/activity/private/ctfd.json")).toBe(before)
  })
})

describe("an imported file and your solves", () => {
  const file = (title: string) => ({ [`${title.toLowerCase().replaceAll(" ", "-")}.md`]: `---\ntitle: ${title}\ncategory: crypto\nevent: Demo CTF\nsolved: 2026-05-02\n---\n\nmy own words :D\n` })
  async function archive(op: unknown) {
    const { base: at } = await call("/api/practice")
    const { token } = await call("/api/practice/plan", { op, base: at })
    await call("/api/practice/save", { op, base: at, token, confirm: true })
  }

  test("is linked to a solve you had, without a second record", async () => {
    await make(await upload(file("Paper Boat")))
    const { base: at } = await call("/api/competitions")
    const op = { type: "link", uid: "abcdef", writeup: "demo-ctf/paper-boat" }
    const { token } = await call("/api/competitions/plan", { op, base: at })
    await call("/api/competitions/save", { op, base: at, token, confirm: true })
    expect(get("drafts/demo-ctf/paper-boat/index.md")).toContain("uid: solve:abcdef")
    expect((await call("/api/competitions")).events[0].solves).toHaveLength(1)
  })

  test("goes into the ctf archive, and its text is not touched", async () => {
    await make(await upload(file("Came Later")))
    const row = { name: "Came Later", category: "crypto", difficulty: "", day: "02/05/2026", time: "", url: "", tags: "", notes: "" }
    await archive({ type: "archive", event: { event: "Demo CTF", year: "2026" }, rows: [{ row }], then: { link: "demo-ctf/came-later" } })
    const written = get("drafts/demo-ctf/came-later/index.md")
    expect(written).toContain("archive: true")
    expect(written).toContain("uid: practice:")
    expect(written).toContain("my own words :D")
    expect((await call("/api/competitions")).events[0].solves).toHaveLength(1)
  })

  test("the same file twice makes no second draft", async () => {
    await make(await upload(file("Paper Boat")))
    const again = await upload(file("Paper Boat"))
    await expect(make(again)).rejects.toThrow()
  })
})
