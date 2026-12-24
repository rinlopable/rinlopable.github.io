/* ZIP import, addresses for titles without a–z, and matching solves. All in a made-up project. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { deflateRawSync } from "node:zlib"
import { createApp } from "../studio/server/app"
import { slugOf } from "../studio/services/import/sections"
import type { Work } from "../studio/services/import/sections"
import { makeTemp } from "../studio/services/temp"

const PORT = 4988
const ORIGIN = `http://127.0.0.1:${PORT}`
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
const GIF = new Uint8Array(Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64"))

type Entry = { name: string; data: string | Uint8Array; mode?: number; flags?: number; claim?: number; stored?: boolean }
/** just enough of a zip writer to make good and bad ones */
function zip(entries: Entry[], patch?: (bytes: Buffer) => void) {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const raw = Buffer.from(e.data as Uint8Array)
    const packed = e.stored ? raw : deflateRawSync(raw)
    const crc = Bun.hash.crc32(raw)
    const flags = 0x800 | (e.flags ?? 0)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(e.stored ? 0 : 8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(e.claim ?? raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    const head = Buffer.alloc(46)
    head.writeUInt32LE(0x02014b50, 0)
    head.writeUInt16LE(0x0314, 4)
    head.writeUInt16LE(20, 6)
    head.writeUInt16LE(flags, 8)
    head.writeUInt16LE(e.stored ? 0 : 8, 10)
    head.writeUInt32LE(crc, 16)
    head.writeUInt32LE(packed.length, 20)
    head.writeUInt32LE(e.claim ?? raw.length, 24)
    head.writeUInt16LE(name.length, 28)
    head.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38)
    head.writeUInt32LE(offset, 42)
    parts.push(local, name, packed)
    central.push(head, name)
    offset += local.length + name.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  const out = Buffer.concat([...parts, directory, end])
  patch?.(out)
  return new Uint8Array(out)
}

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
const zipped = (entries: Entry[], patch?: (bytes: Buffer) => void) => upload({ "bundle.zip": zip(entries, patch) })
const open = (id: string) => call(`/api/import/open?id=${id}`)
async function edit(id: string, change: (work: Work) => void) {
  const { session, work } = await open(id)
  change(work)
  return call("/api/import/save", { id, rev: session.rev, work })
}
const review = async (id: string) => call(`/api/import/review?id=${id}`)
const make = async (id: string) => {
  const { review: r, token } = await review(id)
  if (!r.ready) console.log(JSON.stringify(r.drafts.map((d: any) => [d.errors, d.duplicates, d.record])), r.solves.errors)
  return call("/api/import/create", { id, token, confirm: true })
}
const doc = (head: string, body = "i solved it like this lol") => `---\n${head}\n---\n\n${body}\n`
const head = (title: string, more = "") => `title: ${title}\ncategory: crypto\nevent: Demo CTF${more}`
const SOLVE = "abcdefghijkl"

beforeEach(async () => {
  base = makeTemp("studio-zip-")
  root = join(base, "project")
  put("project/.gitignore", "/drafts/\ndata/activity/private/\n/.studio/\n")
  put("project/drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("project/data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", solves: [{ uid: SOLVE, name: "Tin Drum", category: "crypto", day: "2026-05-09" }] }]))
  app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => new Date("2026-06-15T04:00:00Z") })
  auth = {}
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const BODY = "## steps\n\n```python\ndef f(x):\n    if x:\n\t\treturn x  # tab kept\n```\n\n$$\nc_i = p_i \\oplus k_{i \\bmod 4}\n$$\n\n:::spoiler\nflag{made_up}\n:::\n\n:::tip\nwkwk :D\n:::\n\n![shot](shot.png)"

describe("a zip of write-ups", () => {
  test("several write-ups, each with its own screenshot of the same name", async () => {
    const id = await zipped([
      { name: "pack/one/index.md", data: doc(head("One"), "![a](assets/shot.png)") },
      { name: "pack/one/assets/shot.png", data: PNG },
      { name: "pack/two/index.md", data: doc(head("Two"), "![b](./assets/shot.png)") },
      { name: "pack/two/assets/shot.png", data: GIF, stored: true },
      { name: "__MACOSX/pack/one/._index.md", data: "junk" },
      { name: "pack/.DS_Store", data: "junk" },
      { name: "pack/one/", data: "" },
    ])
    const made = await make(id)
    expect(made.drafts.map((d: any) => d.id)).toEqual(["demo-ctf/one", "demo-ctf/two"])
    expect(readFileSync(join(root, "drafts/demo-ctf/one/assets/shot.png")).equals(Buffer.from(PNG))).toBe(true)
    const second = get("drafts/demo-ctf/two/index.md").match(/assets\/([\w-]+\.gif)/)![1]
    expect(readFileSync(join(root, `drafts/demo-ctf/two/assets/${second}`)).equals(Buffer.from(GIF))).toBe(true)
    expect((await call("/api/import")).imports).toHaveLength(0)
  })

  test("a write-up never borrows another folder's screenshot for a missing one", async () => {
    const id = await zipped([
      { name: "one/index.md", data: doc(head("One"), "![a](assets/shot.png)") },
      { name: "two/index.md", data: doc(head("Two"), "![b](assets/shot.png)") },
      { name: "two/assets/shot.png", data: PNG },
    ])
    const { review: r } = await review(id)
    expect(r.drafts[0].errors.join()).toContain("assets/shot.png is missing")
    expect(r.drafts[1].errors).toEqual([])
  })

  test("the writing arrives exactly as written", async () => {
    const id = await zipped([{ name: "post.md", data: doc(head("Kept"), BODY) }, { name: "shot.png", data: PNG }])
    const made = await make(id)
    expect(get(`drafts/${made.drafts[0].id}/index.md`).split("---\n").slice(2).join("---\n")).toBe(`\n${BODY.replace("(shot.png)", "(./assets/shot.png)")}\n`)
  })

  test("nothing the file does not say is filled in", async () => {
    const id = await zipped([{ name: "post.md", data: doc(head("Bare")) }])
    const made = await make(id)
    const saved = get(`drafts/${made.drafts[0].id}/index.md`)
    for (const key of ["solved", "written", "points", "difficulty", "tags", "description", "challengeAuthor", "uid", "archive"]) expect(saved).not.toMatch(new RegExp(`^${key}:`, "m"))
  })

  const refused: [string, Entry[], ((b: Buffer) => void)?][] = [
    ["climbs out", [{ name: "../evil.md", data: "# x\n\ny" }]],
    ["climbs out halfway", [{ name: "a/../../evil.md", data: "# x\n\ny" }]],
    ["is absolute", [{ name: "/evil.md", data: "# x\n\ny" }]],
    ["names a drive", [{ name: "C:/evil.md", data: "# x\n\ny" }]],
    ["hides a path behind a backslash", [{ name: "..\\evil.md", data: "# x\n\ny" }]],
    ["is a link", [{ name: "post.md", data: "elsewhere", mode: 0o120777 }]],
    ["has a password", [{ name: "post.md", data: "# x\n\ny", flags: 1 }]],
    ["holds another zip", [{ name: "post.md", data: "# x\n\ny" }, { name: "more.zip", data: "PK" }]],
    ["holds another kind of file", [{ name: "post.md", data: "# x\n\ny" }, { name: "solve.py", data: "print()" }]],
    ["lies about how big a file is", [{ name: "post.md", data: "# x\n\n" + "y".repeat(5000), claim: 10 }]],
    ["claims to be far too big", [{ name: "post.md", data: "# x", claim: 200 * 1024 * 1024 }]],
    ["is a zip64", [{ name: "post.md", data: "# x\n\ny" }], (b) => b.writeUInt16LE(0xffff, b.length - 12)],
    ["is damaged", [{ name: "post.md", data: "# x\n\ny", stored: true }], (b) => void (b[38] ^= 0xff)],
    ["has too many files", Array.from({ length: 201 }, (_, i) => ({ name: `${i}.png`, data: "x" }))],
  ]
  // every row has three values, or bun hands its own callback to the third
  test.each(refused.map(([what, entries, patch]) => [what, entries, patch ?? null] as const))("a zip that %s is refused, and nothing is kept", async (_, entries, patch) => {
    await expect(zipped(entries, patch ?? undefined)).rejects.toMatchObject({ status: 400 })
    expect((await call("/api/import")).imports).toHaveLength(0)
    expect(existsSync(join(base, "evil.md"))).toBe(false)
    expect(existsSync(join(root, ".studio/import")) ? readdirSync(join(root, ".studio/import")) : []).toEqual([])
  })

  test("something that only looks like a zip is said plainly", async () => {
    await expect(upload({ "x.zip": "hello" })).rejects.toThrow("not a zip")
  })
})

describe("addresses", () => {
  test("other alphabets are written in latin letters", () => {
    expect(slugOf("Привет мир")).toBe("privet-mir")
    expect(slugOf("Καλημέρα")).toBe("kalimera")
    expect(slugOf("ひみつ の てがみ")).toBe("himitsu-no-tegami")
    expect(slugOf("サッカー")).toBe("sakka")
    expect(slugOf("비밀 편지")).toBe("bimil-pyeonji")
    expect(slugOf("Straße Łódź Ørsted")).toBe("strasse-lodz-orsted")
    expect(slugOf("Paper Lantern #2")).toBe("paper-lantern-2")
  })

  test("a title that cannot be written gets a dated address that you can change, never the same twice", async () => {
    put("project/drafts/demo-ctf/challenge-20260615/index.md", "---\ntitle: earlier\ndraft: true\ncategory: crypto\n---\n\nx\n")
    const first = await zipped([{ name: "a.md", data: doc(head("秘密の扉")) }, { name: "b.md", data: doc(head("第二題 1")) }])
    const second = await zipped([{ name: "c.md", data: doc(head("暗号")) }])
    expect((await open(first)).work.sections.map((s: any) => s.slug)).toEqual(["challenge-20260615-2", "challenge-20260615-3"])
    expect((await open(second)).work.sections[0].slug).toBe("challenge-20260615-4")
    await edit(second, (w) => (w.sections[0].slug = "my-own-name"))
    expect((await make(second)).drafts[0].id).toBe("demo-ctf/my-own-name")
  })
})

describe("matching your solves", () => {
  const solveOf = async (id: string) => (await open(id)).work.sections[0].solve

  test("the same name in the same event is linked, so it is not counted twice", async () => {
    const id = await zipped([{ name: "post.md", data: doc(head("Tin Drum")) }])
    expect(await solveOf(id)).toBe(SOLVE)
    const made = await make(id)
    expect(get(`drafts/${made.drafts[0].id}/index.md`)).toContain(`uid: solve:${SOLVE}`)
  })

  test("not linked when the file says it was practice, or another category, or two files claim it", async () => {
    for (const files of [
      [{ name: "a.md", data: doc(head("Tin Drum", "\nkind: practice")) }],
      [{ name: "a.md", data: doc("title: Tin Drum\ncategory: web\nevent: Demo CTF") }],
      [{ name: "a.md", data: doc(head("Tin Drum")) }, { name: "b.md", data: doc(head("Tin Drum")) }],
    ]) expect(await solveOf(await zipped(files))).toBe("")
  })

  test("a file that disagrees with your record keeps what it says, and is only asked", async () => {
    const id = await zipped([{ name: "post.md", data: doc(head("Tin Drum", "\nsolved: 2026-05-02")) }])
    expect(await solveOf(id)).toBe("")
    expect((await review(id)).review.drafts[0].meta.solved).toBe("2026-05-02")
    const { hints, work } = await open(id)
    expect(hints[work.sections[0].id].solve.uid).toBe(SOLVE)
  })

  test("without an event it is only offered", async () => {
    const id = await zipped([{ name: "post.md", data: doc("title: Tin Drum\ncategory: crypto") }])
    expect(await solveOf(id)).toBe("")
    const { hints, work } = await open(id)
    expect(hints[work.sections[0].id].solve).toMatchObject({ uid: SOLVE, name: "Tin Drum", event: "Demo CTF" })
  })

  test("folder names are offered, never filled in", async () => {
    const id = await zipped([{ name: "Demo CTF/web/post.md", data: "# Loose End\n\nhi" }])
    const { hints, work } = await open(id)
    const s = work.sections[0]
    expect(s.meta.category).toBeUndefined()
    expect(s.eventName).toBe("")
    expect(hints[s.id]).toMatchObject({ category: "web", event: "Demo CTF" })
  })
})
