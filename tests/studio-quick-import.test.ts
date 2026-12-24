/* What quick import and RINVERSE_IMPORT_SPEC.md promise, in a made-up project. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import type { Work } from "../studio/services/import/sections"
import { makeTemp } from "../studio/services/temp"

const PORT = 4987
const ORIGIN = `http://127.0.0.1:${PORT}`
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
const GIF = new Uint8Array(Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64"))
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
  for (const [name, content] of Object.entries(files)) form.append("files", new File([content as BlobPart], name.split("/").at(-1)!), name)
  return (await call("/api/import/markdown", form)).id as string
}
const open = (id: string) => call(`/api/import/open?id=${id}`)
async function edit(id: string, change: (work: Work) => void) {
  const { session, work } = await open(id)
  change(work)
  return call("/api/import/save", { id, rev: session.rev, work })
}
const review = async (id: string) => (await call(`/api/import/review?id=${id}`))
const make = async (id: string) => { const { review: r, token } = await review(id); if (!r.ready) console.log(JSON.stringify(r.drafts.map((d: any) => [d.errors, d.duplicates, d.record, d.event]), null, 0), r.solves.errors); return call("/api/import/create", { id, token, confirm: true }) }

const doc = (head: string, body = "i solved it like this lol") => `---\n${head}\n---\n\n${body}\n`

beforeEach(async () => {
  base = makeTemp("studio-quick-")
  root = join(base, "project")
  put("project/.gitignore", "/drafts/\ndata/activity/private/\n/.studio/\n")
  put("project/drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("project/data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", solves: [] }]))
  app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => new Date("2026-06-15T04:00:00Z") })
  auth = {}
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const HEAD = "title: Paper Lantern\ncategory: crypto\nevent: Demo CTF"

describe("pictures are matched by their path", () => {
  test("two pictures with one file name stay two pictures", async () => {
    const id = await upload({
      "post.md": doc(HEAD, "![one](one/shot.png)\n\n![two](./two/shot.png)"),
      "one/shot.png": PNG,
      "two/shot.png": GIF,
    })
    const made = await make(id)
    const text = get(`drafts/${made.drafts[0].id}/index.md`)
    expect(text).toContain("![one](./assets/shot.png)")
    expect(text).toContain("![two](./assets/shot.gif)")
  })

  test("a path is read from where the .md file is", async () => {
    const id = await upload({ "writeup/index.md": doc(HEAD, "![a](assets/a.png)"), "writeup/assets/a.png": PNG })
    const made = await make(id)
    expect(existsSync(join(root, `drafts/${made.drafts[0].id}/assets/a.png`))).toBe(true)
  })

  test("a name alone that two files have is not guessed", async () => {
    const id = await upload({ "post.md": doc(HEAD, "![x](shot.png)"), "one/shot.png": PNG, "two/shot.png": GIF })
    const { document } = await open(id)
    expect(document.pictures[0].missing).toBe("shot.png")
    expect(document.pictures[0].how).toContain("more than one")
  })

  test("a name alone still finds the one file that has it", async () => {
    const id = await upload({ "post.md": doc(HEAD, "![x](images/a.png)"), "a.png": PNG })
    expect((await open(id)).document.pictures[0].missing).toBeUndefined()
  })
})

describe("frontmatter", () => {
  test("also is carried into the draft", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nalso: [web, Reverse Engineering]`) })
    const made = await make(id)
    expect(get(`drafts/${made.drafts[0].id}/index.md`)).toContain("also: [web, rev]")
  })

  test("nothing in it can publish anything", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\ndraft: false\npublished: true\ndate: 2026-01-01`) })
    const made = await make(id)
    const text = get(`drafts/${made.drafts[0].id}/index.md`)
    expect(text).toContain("draft: true")
    expect(text).not.toContain("date:")
    expect(text).not.toContain("published")
    expect(existsSync(join(root, "src/content/writeups"))).toBe(false)
  })

  test("what studio does not keep is named", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nurl: https://example.com/x\nmood: sleepy`) })
    const notes = (await open(id)).document.pieces[0].notes.map((n: any) => n.message).join(" ")
    expect(notes).toContain("url")
    expect(notes).toContain("mood")
  })

  test.each([["practice", "practice"], ["archived ctf", "archive"], ["Competition", "competition"], ["notes", "note"]])("kind %s is read as %s", async (said, kind) => {
    const id = await upload({ "post.md": doc(`${HEAD}\nkind: ${said}`) })
    expect((await open(id)).work.sections[0].solveKind).toBe(kind)
  })

  test("a kind studio does not know is left unset, and said", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nkind: vibes`) })
    const { work, document } = await open(id)
    expect(work.sections[0].solveKind).toBeUndefined()
    expect(document.pieces[0].notes[0].message).toContain("vibes")
  })

  test("the kind never records a solve by itself", async () => {
    const before = get("data/activity/private/ctfd.json")
    const id = await upload({ "post.md": doc(`${HEAD}\nkind: competition\nsolved: 2026-05-01`) })
    const made = await make(id)
    expect(made.solves).toBe(0)
    expect(get("data/activity/private/ctfd.json")).toBe(before)
    expect(get(`drafts/${made.drafts[0].id}/index.md`)).not.toContain("archive:")
  })

  test.each(["practice", "archive"])("a %s draft never counts as taking part", async (kind) => {
    const id = await upload({ "post.md": doc(`${HEAD}\nkind: ${kind}`) })
    const made = await make(id)
    expect(get(`drafts/${made.drafts[0].id}/index.md`)).toContain("archive: true")
  })

  test("a practice solve with a platform and no event goes under the platform", async () => {
    const id = await upload({ "post.md": doc("title: Warm Kettle\ncategory: web\nkind: practice\nplatform: picoCTF") })
    const made = await make(id)
    expect(made.drafts[0].id).toBe("picoctf/warm-kettle")
    expect(get("drafts/picoctf/event.yaml")).toContain("kind: platform")
  })

  test("a note needs no event", async () => {
    const id = await upload({ "post.md": doc("title: How I Set Up My VM\ncategory: notes\nkind: note") })
    const made = await make(id)
    expect(made.drafts[0].id).toBe("notes/how-i-set-up-my-vm")
    expect(get("drafts/notes/event.yaml")).toContain("kind: platform")
  })

  test("archive: true means the same as kind archive", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\narchive: true`) })
    expect((await open(id)).work.sections[0].solveKind).toBe("archive")
  })

  test("a stage is not lost in silence", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nstage: qualifiers`) })
    const notes = (await open(id)).document.pieces[0].notes.map((n: any) => n.message).join(" ")
    expect(notes).toContain("qualifiers")
  })

  test("a time with a zone is kept in your time zone", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nsolved: 2026-05-01 23:30 WIB`) })
    const made = await make(id)
    const text = get(`drafts/${made.drafts[0].id}/index.md`)
    expect(text).toContain("solved: 2026-05-02")
    expect(text).toContain("00:30")
  })

  test("year completes a new event's name", async () => {
    const id = await upload({ "post.md": doc("title: A\ncategory: web\nevent: Lantern CTF\nyear: 2027") })
    expect((await review(id)).review.drafts[0].event.name).toBe("Lantern CTF 2027")
  })

  test("year does not rename an event you have", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nyear: 2027`) })
    expect((await review(id)).review.drafts[0].event.slug).toBe("demo-ctf")
  })

  test("what you change in the review is what is written", async () => {
    const id = await upload({ "post.md": doc(`${HEAD}\nkind: practice`) })
    await edit(id, (work) => { work.sections[0].solveKind = "competition" })
    const made = await make(id)
    expect(get(`drafts/${made.drafts[0].id}/index.md`)).not.toContain("archive:")
  })
})

/* the examples in the specification are the real thing: each must import as it is */
const spec = readFileSync(join(import.meta.dir, "..", "RINVERSE_IMPORT_SPEC.md"), "utf8").replaceAll("\r\n", "\n")
const examples = [...spec.matchAll(/<!-- example: (\w+) -->\n````markdown\n([\s\S]*?)\n````/g)].map((m) => [m[1], m[2]] as const)

describe("RINVERSE_IMPORT_SPEC.md", () => {
  test("has its five examples", () => expect(examples.map(([name]) => name)).toEqual(["practice", "archive", "competition", "note", "screenshots"]))

  test.each(examples)("the %s example imports as it is, with nothing left to ask", async (name, text) => {
    const pictures = Object.fromEntries([...text.matchAll(/assets\/[\w-]+\.png/g)].map((m) => [m[0], PNG]))
    const id = await upload({ "index.md": text, ...pictures })
    const { review: found } = await review(id)
    expect(found.drafts[0].errors).toEqual([])
    expect(found.drafts[0].duplicates).toEqual([])
    expect(found.ready).toBe(true)
    expect((await open(id)).work.sections[0].solveKind).toBe(name === "screenshots" ? "competition" : (name as never))
    // nothing the specification shows is something studio then says it dropped
    expect(found.drafts[0].warnings.map((w: any) => w.message).join(" ")).not.toContain("not carried over")
    const made = await make(id)
    expect(get(`drafts/${made.drafts[0].id}/index.md`)).toContain("draft: true")
  })

  test.each(examples.filter(([name]) => name !== "note"))("the %s example can also record its solve", async (name, text) => {
    const pictures = Object.fromEntries([...text.matchAll(/assets\/[\w-]+\.png/g)].map((m) => [m[0], PNG]))
    const id = await upload({ "index.md": text, ...pictures })
    await edit(id, (work) => {
      const s = work.sections[0]
      s.record = s.solveKind === "competition" ? "new" : (s.solveKind as "practice" | "archive")
      if (s.solveKind === "practice") s.to = "picoctf"
    })
    const { review: found } = await review(id)
    expect(found.drafts[0].record.problem).toBeUndefined()
    expect(found.solves.errors).toEqual([])
    expect(found.ready).toBe(true)
  })
})
