// Made-up pictures in temp folders only.
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import sharp from "sharp"
import { createApp } from "../studio/server/app"
import { sha256 } from "../studio/server/store"
import { listBackups } from "../studio/services/backup"
import { createHold, type Edit } from "../studio/services/media/hold"
import { look, withoutNotes } from "../studio/services/media/image"
import { readLibrary } from "../studio/services/media/library"
import { mediaOf, type Op, pendingMedia, planMedia, recoverMedia, saveMedia } from "../studio/services/media/plan"
import { renamed, rewrite, usesIn } from "../studio/services/media/refs"
import { plan, publish } from "../studio/services/publish"
import { openWriteup, saveWriteup } from "../studio/services/writeups"
import { ALPHA, LIVE, mediaProject, photo, screen, withNote } from "./fixtures/media"

const NOW = new Date("2026-12-22T04:00:00Z")
const made = new Map<string, string | Uint8Array>()
let dir = ""
let root = ""
let hold = createHold(() => NOW)
const backups = () => join(dir, "backups")
const put = (path: string, content: string | Uint8Array) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const bytes = (path: string) => readFileSync(join(root, path))
const text = (path: string) => bytes(path).toString("utf8")
const has = (path: string) => existsSync(join(root, path))
const tree = (at = ""): Record<string, string> => Object.assign({}, ...readdirSync(join(root, at), { withFileTypes: true }).filter((i) => i.name !== ".studio").map((i) => {
  const path = at ? `${at}/${i.name}` : i.name
  return i.isDirectory() ? tree(path) : { [path]: sha256(bytes(path)) }
}))
const file = (path: string) => mediaOf(root).files.find((f) => f.path === path)!
const see = (op: Op) => planMedia(root, op, hold).preview
function save(op: Op, more = {}) {
  const { token, preview } = planMedia(root, op, hold)
  return { preview, ...saveMedia({ root, backupDir: backups(), op, token, hold, now: NOW, ...more }) }
}
const A = "drafts/demo-ctf/alpha"
const L = "src/content/writeups/demo-ctf/live"
const W = "drafts/_working/demo-ctf/live"

beforeAll(async () => mediaProject((path, content) => made.set(path, content)))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "studio-media-"))
  root = join(dir, "project")
  hold = createHold(() => NOW)
  for (const [path, content] of made) put(path, content)
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

describe("what an image file says about itself", () => {
  test("size, format and turning come from the bytes, and match another reader", async () => {
    const base = await screen(4, 9, 321, 123)
    for (const [format, data] of [["png", base], ["jpg", await sharp(base).jpeg().toBuffer()], ["webp", await sharp(base).webp().toBuffer()], ["webp", await sharp(base).webp({ lossless: true }).toBuffer()], ["gif", await sharp(base).gif().toBuffer()]] as const) {
      expect(look(data)).toMatchObject({ format, width: 321, height: 123, hidden: [], animated: false })
      expect(look(data)!.broken).toBeUndefined()
    }
    // taken sideways: shown standing
    expect(look(await photo())).toMatchObject({ width: 300, height: 400, orientation: 6 })
    expect(look(Buffer.from("<svg/>"))).toBeUndefined()
    expect(look(base.subarray(0, base.length - 40))!.broken).toBe(true)
  })
  test("what travels along unseen is named", async () => {
    expect(look(await photo())!.hidden).toEqual(["gps", "device", "time", "person", "software"])
    const png = await screen(3, 1)
    expect(look(withNote(png, "Comment", "x"))!.hidden).toEqual(["text"])
    expect(look(withNote(png, "Software", "x"))!.hidden).toEqual(["software"])
    // an old cropping bug left the rest of a screenshot behind the new one
    expect(look(Buffer.concat([png, Buffer.from("the old picture")]))!.hidden).toEqual(["extra"])
    const webp = await sharp(png).webp().withExif({ IFD0: { Make: "Demo" } }).toBuffer()
    expect(look(webp)!.hidden).toContain("device")
  })
  test("taking the notes out leaves every pixel as it was", async () => {
    const png = await screen(5, 2)
    const upright = await sharp(png).jpeg({ quality: 80 }).withExif({ IFD0: { Make: "Demo Phones" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "1/1 2/1 3/1" } }).toBuffer()
    for (const data of [withNote(png, "Comment", "SECRETNOTE"), Buffer.concat([png, Buffer.from("SECRETNOTE")]), upright, await sharp(png).webp({ lossless: true }).withExif({ IFD0: { Make: "Demo Phones" } }).toBuffer()]) {
      expect(look(data)!.hidden.length).toBeGreaterThan(0)
      const clean = withoutNotes(data)!
      expect(look(clean)).toMatchObject({ hidden: [], width: 640, height: 360 })
      expect(clean.includes("SECRETNOTE") || clean.includes("Demo Phones")).toBe(false)
      expect(Buffer.compare(await sharp(clean).raw().toBuffer(), await sharp(data).raw().toBuffer())).toBe(0)
    }
    // sideways: without its note it would lie down, so it has to be drawn again
    expect(withoutNotes(await photo())).toBeUndefined()
  })
})

describe("references", () => {
  test("only real links are changed, and nothing around them", () => {
    const uses = usesIn(ALPHA)
    expect(uses.map((u) => [u.kind, u.line, u.alt])).toEqual([["image", 3, "the login page"], ["image", 3, ""], ["html", 5, ""], ["definition", 14, undefined], ["cover", undefined, "the login page"]])
    const next = rewrite(ALPHA, new Map([[0, { target: "./assets/new.png", alt: "a [box] and $5" }], [1, { alt: "again" }], [2, { alt: "a \"request\"" }], [4, { target: "./assets/new.png" }]]))
    expect(next).toContain('![a \\[box\\] and \\$5](./assets/new.png) and once more: ![again](./assets/login-page.png "a title")')
    expect(next).toContain('<img src="./assets/burp-request.png" alt="a &quot;request&quot;" width="300">')
    expect(next).toContain("cover: ./assets/new.png\ncoverAlt: the login page")
    expect(next).toContain("![never a picture](./assets/login-page.png)")
    expect(usesIn(next)[0].alt).toBe("a [box] and $5")
    const lines = (t: string) => t.split("\n")
    expect(lines(next).filter((l, i) => l !== lines(ALPHA)[i])).toHaveLength(3)
  })
  test("windows line ends stay, and the rest of an address too", () => {
    expect(rewrite(LIVE, new Map([[0, { target: "./assets/x.png" }]]))).toBe(LIVE.replace("curve.png", "x.png"))
    expect(renamed("./assets/a%20b.png?raw#x", "c.png")).toBe("./assets/c.png?raw#x")
    expect(renamed("plain.png", "c.png")).toBe("c.png")
  })
})

describe("the library", () => {
  test("knows who uses what, and looking writes nothing", () => {
    const before = tree()
    const { files, missing } = mediaOf(root)
    expect(files).toHaveLength(8)
    expect(file(`${A}/assets/login-page.png`)).toMatchObject({ width: 640, height: 360, format: "png", public: false, shared: false, ref: "./assets/login-page.png", owner: { id: "demo-ctf/alpha", status: "draft" } })
    expect(file(`${A}/assets/login-page.png`).uses.map((u) => u.kind)).toEqual(["image", "image", "cover"])
    expect(file(`${A}/assets/burp-request.png`)).toMatchObject({ shared: true })
    expect(file(`${L}/assets/curve.png`)).toMatchObject({ public: true, owner: { status: "published" }, uses: [{ live: true, line: 3 }] })
    // the same contents, whatever the name
    expect(file(`${A}/assets/login-page.png`).copies).toEqual([`${A}/assets/login-copy.png`, "drafts/demo-ctf/beta/assets/own.png"])
    expect(missing).toMatchObject([{ id: "demo-ctf/beta", target: "./assets/gone.png", line: 3, near: ["drafts/demo-ctf/beta/assets/own.png"] }])
    expect(tree()).toEqual(before)
    expect(has(".studio")).toBe(false)
  })
  test("a name in a code block, or an address a script builds, counts as maybe", () => {
    expect(file(`${A}/assets/notes-only.png`)).toMatchObject({ uses: [], maybe: [{ path: `${A}/index.md`, line: 9, why: "named" }] })
    expect(file(`${A}/assets/login-copy.png`).maybe).toEqual([])
    put("drafts/demo-ctf/beta/index.md", `${text("drafts/demo-ctf/beta/index.md")}\n<script>show(\`./assets/\${n}.png\`)</script>\n`)
    put("drafts/demo-ctf/beta/assets/frame-1.png", bytes(`${A}/assets/notes-only.png`))
    expect(file("drafts/demo-ctf/beta/assets/frame-1.png").maybe).toMatchObject([{ why: "built" }])
    // a page of the website that names it by its folder
    put("src/pages/demo.astro", '<img src="alpha/assets/login-copy.png">')
    expect(file(`${A}/assets/login-copy.png`).maybe).toMatchObject([{ path: "src/pages/demo.astro" }])
  })
  test("a write-up it cannot read is no reason to call its pictures unused", () => {
    put(`${A}/index.md`, "no frontmatter here\n![x](./assets/login-page.png)\n")
    expect(file(`${A}/assets/login-page.png`)).toMatchObject({ uses: [], maybe: [{ path: `${A}/index.md` }] })
  })
})

// every draft was once found again by reading all of them: 500 drafts took over a minute
test("a large library is read in one pass", () => {
  for (let n = 0; n < 300; n++) put(`drafts/many/c-${n}/index.md`, `---\ntitle: Made up ${n}\ncategory: crypto\ndraft: true\n---\n\nwords.\n`)
  const start = performance.now()
  expect(readLibrary(root).docs.length).toBeGreaterThanOrEqual(300)
  expect(performance.now() - start).toBeLessThan(8000)
}, 120_000)

describe("new pictures", () => {
  test("a held picture is written nowhere, until it is added to a private draft", async () => {
    const before = tree()
    const shot = hold.take(await screen(7, 20), "Screenshot 2026-12-22 at 10.11.png")
    expect(shot).toMatchObject({ name: "screenshot-2026-12-22-at-10-11", format: "png", hidden: [] })
    expect(tree()).toEqual(before)
    const done = save({ type: "add", doc: "demo-ctf/alpha", items: [{ key: shot.key, name: "wireshark-filter" }] })
    expect(done.items).toMatchObject([{ ref: "./assets/wireshark-filter.png", state: "new" }])
    expect(done.preview.files).toEqual([{ path: `${A}/assets/wireshark-filter.png`, change: "add", public: false }])
    expect(sha256(bytes(`${A}/assets/wireshark-filter.png`))).toBe(shot.key)
    // nothing was taken away, so there was nothing to back up
    expect(listBackups(backups())).toHaveLength(0)
    save({ type: "undo", id: done.undo! })
    expect(tree()).toEqual(before)
  })
  test("a taken name and the same picture twice are asked about, never written over", async () => {
    const shot = hold.take(await screen(7, 21), "x.png")
    const add = (name: string, key = shot.key, use?: "same" | "again"): Op => ({ type: "add", doc: "demo-ctf/alpha", items: [{ key, name, use }] })
    expect(see(add("LOGIN-page")).items[0]).toMatchObject({ state: "wrong" })
    expect(see(add("login-page")).items[0]).toMatchObject({ state: "taken", free: "login-page-2.png" })
    expect(() => save(add("login-page.png"))).toThrow("login-page-2.png is free")
    const same = hold.take(bytes(`${A}/assets/burp-request.png`), "again.png")
    expect(see(add("again", same.key)).errors[0]).toContain("burp-request.png is the same picture")
    const reused = save(add("again", same.key, "same"))
    expect(reused.items).toMatchObject([{ state: "same", ref: "./assets/burp-request.png" }])
    expect(has(`${A}/assets/again.png`)).toBe(false)
    save(add("again", same.key, "again"))
    expect(has(`${A}/assets/again.png`)).toBe(true)
    for (const bad of ["../x", "a/b", "con.", "", "a b"]) expect(see(add(bad)).items[0].state).toBe("wrong")
  })
  test("next to a published article it waits in the working copy", async () => {
    const shot = hold.take(await screen(7, 22), "x.png")
    const live = tree(L)
    const { preview } = save({ type: "add", doc: "demo-ctf/live", items: [{ key: shot.key, name: "new" }] })
    expect(preview.files.every((f) => !f.public)).toBe(true)
    expect(tree(L)).toEqual(live)
    expect(text(`${W}/index.md`)).toBe(LIVE)
    expect(text(`${W}/base.txt`)).toBe(live[`${L}/index.md`])
    expect(openWriteup(root, "demo-ctf/live").images.map((i) => i.name)).toEqual(["curve.png", "left-behind.png", "new.png"])
    // a name the public folder already has would hide that one
    expect(see({ type: "add", doc: "demo-ctf/live", items: [{ key: hold.take(bytes(`${A}/assets/own.png`.replace("alpha", "beta")), "x").key, name: "curve" }] }).items[0].state).toBe("taken")
  })
  test("what is not a picture, or is damaged, does not get in", async () => {
    expect(() => hold.take(Buffer.from("<svg onload=alert(1)>"), "x.png")).toThrow("not a png")
    expect(() => hold.take((await0).subarray(0, 300), "x.png")).toThrow("damaged")
    expect(() => hold.take(new Uint8Array(26 * 1024 * 1024), "x")).toThrow("25 MB")
    expect(() => hold.get("nothing")).toThrow("does not hold")
  })
  test("half an hour later it is forgotten", async () => {
    let time = NOW.getTime()
    const mine = createHold(() => new Date(time))
    const { key } = mine.take(await screen(2, 1), "x")
    time += 31 * 60_000
    expect(() => mine.get(key)).toThrow("does not hold")
  })
})
let await0: Buffer
beforeAll(async () => { await0 = await screen(3, 3) })

describe("changing what is there", () => {
  test("a new name reaches every reference, and undo brings all of it back", () => {
    const before = tree()
    const { preview, undo } = save({ type: "rename", path: `${A}/assets/burp-request.png`, name: "request" })
    expect(preview.words.map((w) => [w.doc, w.after]).sort()).toEqual([["demo-ctf/alpha", "./assets/request.png"], ["demo-ctf/alpha", "./assets/request.png"], ["demo-ctf/beta", "../alpha/assets/request.png"]])
    expect(text(`${A}/index.md`)).toBe(ALPHA.replaceAll("burp-request.png", "request.png"))
    expect(text("drafts/demo-ctf/beta/index.md")).toContain("![shared](../alpha/assets/request.png)")
    expect(has(`${A}/assets/burp-request.png`)).toBe(false)
    expect(mediaOf(root).missing).toHaveLength(1)
    expect(listBackups(backups())).toMatchObject([{ kind: "before-media" }])
    save({ type: "undo", id: undo! })
    expect(tree()).toEqual(before)
    expect(() => see({ type: "undo", id: undo! })).toThrow("cannot be undone")
  })
  test("a name in a code block stays, and is pointed out", () => {
    const { preview } = save({ type: "rename", path: `${A}/assets/notes-only.png`, name: "notes" })
    expect(preview.warnings[0]).toContain("notes-only.png is also named in")
    expect(text(`${A}/index.md`)).toBe(ALPHA)
  })
  test("no name is written over another, whatever its capitals", () => {
    expect(() => see({ type: "rename", path: `${A}/assets/burp-request.png`, name: "login-page" })).toThrow("login-page-2.png is free")
    put(`${A}/assets/Mixed.png`, bytes(`${A}/assets/notes-only.png`))
    expect(() => see({ type: "rename", path: `${A}/assets/burp-request.png`, name: "mixed" })).toThrow("another picture")
    expect(() => see({ type: "rename", path: `${A}/assets/Mixed.png`, name: "mixed" })).toThrow("capitals")
  })
  test("a new picture under the same name, or with another format under a new one", async () => {
    const next = hold.take(await screen(9, 30), "x.png")
    const path = `${A}/assets/login-page.png`
    const one = save({ type: "replace", items: [{ path, key: next.key }] })
    expect(one.preview.words).toEqual([])
    // two other copies still show the old one
    expect(one.preview.warnings.filter((w) => w.includes("still the old picture"))).toHaveLength(2)
    expect(sha256(bytes(path))).toBe(next.key)
    const small = await hold.edit({ key: next.key, format: "webp" })
    const { preview } = save({ type: "replace", items: [{ path, key: small.key }] })
    expect(preview.words).toHaveLength(3)
    expect(text(`${A}/index.md`)).toBe(ALPHA.replace("cover: ./assets/login-page.png", "cover: ./assets/login-page.webp").replace("page](./assets/login-page.png", "page](./assets/login-page.webp").replace('![](./assets/login-page.png "', '![](./assets/login-page.webp "'))
    expect(has(path)).toBe(false)
  })
  test("used, or maybe used, is not deleted. the rest is, with a way back", () => {
    const before = tree()
    expect(() => save({ type: "remove", paths: [`${A}/assets/login-page.png`] })).toThrow("take it out of the text first")
    expect(() => save({ type: "remove", paths: [`${A}/assets/burp-request.png`] })).toThrow("“Beta”, line 1")
    expect(() => save({ type: "remove", paths: [`${A}/assets/notes-only.png`] })).toThrow("may be used after all")
    expect(tree()).toEqual(before)
    const { preview, undo } = save({ type: "remove", paths: [`${A}/assets/login-copy.png`, `${A}/assets/notes-only.png`], sure: true })
    expect(preview.warnings[0]).toContain("you said you looked")
    expect(has(`${A}/assets/login-copy.png`)).toBe(false)
    save({ type: "undo", id: undo! })
    expect(tree()).toEqual(before)
    // a public one says what that means
    expect(see({ type: "remove", paths: [`${L}/assets/left-behind.png`] })).toMatchObject({ errors: [], files: [{ public: true, change: "remove" }] })
  })
  test("two copies next to one write-up become one, and never across write-ups", () => {
    put(`${A}/index.md`, ALPHA.replace("![](./assets/login-page.png", "![](./assets/login-copy.png"))
    save({ type: "merge", keep: `${A}/assets/login-page.png`, drop: [`${A}/assets/login-copy.png`] })
    expect(text(`${A}/index.md`)).toBe(ALPHA)
    expect(has(`${A}/assets/login-copy.png`)).toBe(false)
    expect(() => see({ type: "merge", keep: `${A}/assets/login-page.png`, drop: ["drafts/demo-ctf/beta/assets/own.png"] })).toThrow("its own copy")
    expect(() => see({ type: "merge", keep: `${A}/assets/login-page.png`, drop: [`${A}/assets/burp-request.png`] })).toThrow("not the same picture")
  })
  test("alt text is changed per place, and only where it still says what you saw", () => {
    save({ type: "alt", doc: "demo-ctf/alpha", edits: [{ n: 1, alt: "the same page", was: "" }] })
    expect(text(`${A}/index.md`)).toBe(ALPHA.replace("![](", "![the same page]("))
    expect(() => see({ type: "alt", doc: "demo-ctf/alpha", edits: [{ n: 1, alt: "x", was: "" }] })).toThrow("changed since")
    save({ type: "alt", doc: "demo-ctf/live", edits: [{ n: 0, alt: "a curve", was: "curve" }] })
    expect(text(`${L}/index.md`)).toBe(LIVE)
    expect(text(`${W}/index.md`)).toBe(LIVE.replace("![curve]", "![a curve]"))
  })
  test("a broken picture is pointed at one that is there", () => {
    save({ type: "point", doc: "demo-ctf/beta", n: 1, was: "./assets/gone.png", to: "drafts/demo-ctf/beta/assets/own.png" })
    expect(text("drafts/demo-ctf/beta/index.md")).toContain("![gone](./assets/own.png)")
    expect(mediaOf(root).missing).toEqual([])
  })
})

describe("when something gets in the way", () => {
  const op: Op = { type: "rename", path: `${A}/assets/burp-request.png`, name: "request" }
  test("a change in between, in the text or the picture, stops it", () => {
    const { token } = planMedia(root, op, hold)
    const go = () => saveMedia({ root, backupDir: backups(), op, token, hold, now: NOW })
    const doc = openWriteup(root, "demo-ctf/beta")
    saveWriteup(root, "demo-ctf/beta", { hash: doc.hash, body: `${doc.body}\nwritten meanwhile\n` }, NOW)
    const before = tree()
    expect(go).toThrow("look at it again")
    expect(tree()).toEqual(before)
    save(op)
    expect(text("drafts/demo-ctf/beta/index.md")).toContain("written meanwhile")
  })
  test("a failure in the middle puts everything back", () => {
    const before = tree()
    let n = 0
    expect(() => save(op, { onWrite: () => { if (++n === 3) throw new Error("the disk is full") } })).toThrow("disk is full")
    expect(tree()).toEqual(before)
    expect(pendingMedia(root)).toBeNull()
    expect(mediaOf(root).recent).toEqual([])
  })
  test("a stop in the middle is finished or undone, and blocks everything else until then", () => {
    const before = tree()
    for (const direction of ["undo", "finish"] as const) {
      const work = planMedia(root, op, hold)
      const half = join(root, ".studio/journal/media")
      mkdirSync(half, { recursive: true })
      work.files.forEach((f, i) => {
        if (f.before !== null) writeFileSync(join(half, `${i}.before`), bytes(f.path))
        if (f.after !== null) writeFileSync(join(half, `${i}.after`), work.changes.get(f.path)!)
      })
      writeFileSync(`${half}.json`, JSON.stringify({ what: "x", started: "", ops: work.files }))
      const first = work.files.find((f) => f.before === null)!
      put(first.path, work.changes.get(first.path)!)
      expect(mediaOf(root).pending).toBe(true)
      expect(() => save({ type: "remove", paths: [`${A}/assets/login-copy.png`] })).toThrow("interrupted")
      expect(recoverMedia(root, direction)).toEqual({ undone: direction === "undo", skipped: [] })
      if (direction === "undo") expect(tree()).toEqual(before)
      else expect(has(`${A}/assets/request.png`) && !has(`${A}/assets/burp-request.png`)).toBe(true)
    }
  })
  test("undo stops when the picture changed after that", async () => {
    const { undo } = save(op)
    put(`${A}/assets/request.png`, await screen(2, 77))
    expect(() => see({ type: "undo", id: undo! })).toThrow("changed after that")
    expect(mediaOf(root).recent[0].possible).toBe(false)
  })
})

describe("redacting, cropping, making smaller", () => {
  const pixel = async (data: Buffer, x: number, y: number) => [...(await sharp(data).removeAlpha().raw().toBuffer()).subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3)]
  test("redacted pixels are gone from the file, whole pixels outwards, and nothing else moved", async () => {
    const original = withNote(await screen(9, 40), "Comment", "SECRETNOTE")
    const { key } = hold.take(original, "x.png")
    const done = await hold.edit({ key, redact: [{ x: 28.6, y: 34.4, w: 100.2, h: 9.1 }] })
    const result = Buffer.from(hold.show(done.key).data, "base64")
    expect(done.hidden).toEqual([])
    expect(result.includes("SECRETNOTE")).toBe(false)
    const [was, is] = await Promise.all([original, result].map((d) => sharp(d).removeAlpha().raw().toBuffer()))
    let moved = 0
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) {
      const at = (y * 640 + x) * 3
      const redacted = x >= 28 && x < 129 && y >= 34 && y < 44
      if (redacted) expect(is[at] + is[at + 1] + is[at + 2]).toBe(0)
      else if (is.compare(was, at, at + 3, at, at + 3) !== 0) moved++
    }
    expect(moved).toBe(0)
    // two different secrets under the same box give the same file: nothing of them is left
    const other = await sharp(original).composite([{ input: Buffer.from('<svg width="101" height="10"><rect width="101" height="10" fill="#fff"/></svg>'), left: 28, top: 34 }]).png().toBuffer()
    const twin = await hold.edit({ key: hold.take(other, "y.png").key, redact: [{ x: 28.6, y: 34.4, w: 100.2, h: 9.1 }] })
    expect(twin.key).toBe(done.key)
  })
  test("a see-through picture is redacted just as well, and so is a jpg and a sideways photo", async () => {
    const clear = await sharp({ create: { width: 640, height: 360, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 0.2 } } }).png().toBuffer()
    const a = await hold.edit({ key: hold.take(clear, "x").key, redact: [{ x: 0, y: 0, w: 50, h: 50 }] })
    const raw = await sharp(Buffer.from(hold.show(a.key).data, "base64")).raw().toBuffer()
    expect([...raw.subarray(0, 4)]).toEqual([0, 0, 0, 255])
    const b = await hold.edit({ key: hold.take(await photo(), "x").key, redact: [{ x: 0, y: 0, w: 300, h: 200 }] })
    expect(b).toMatchObject({ format: "jpg", width: 300, height: 400, hidden: [] })
    const shown = Buffer.from(hold.show(b.key).data, "base64")
    expect(Math.max(...(await sharp(shown).extract({ left: 0, top: 0, width: 300, height: 190 }).raw().toBuffer()))).toBeLessThan(6)
  })
  test("crop and smaller formats keep the words sharp, and say what they saved", async () => {
    const png = await screen(9, 41)
    const { key } = hold.take(png, "x.png")
    const cut = await hold.edit({ key, crop: { x: 20, y: 30, w: 200, h: 100 } })
    expect(cut).toMatchObject({ width: 200, height: 100, before: png.length })
    const webp = await hold.edit({ key, format: "webp" })
    expect(webp).toMatchObject({ format: "webp", exact: true })
    expect(Buffer.compare(await sharp(Buffer.from(hold.show(webp.key).data, "base64")).removeAlpha().raw().toBuffer(), await sharp(png).removeAlpha().raw().toBuffer())).toBe(0)
    const small = await hold.edit({ key, format: "webp-small" })
    expect(small.exact).toBe(false)
    expect(await pixel(Buffer.from(hold.show(small.key).data, "base64"), 320, 355)).toEqual(expect.arrayContaining([expect.any(Number)]))
  })
  test("nothing asked, nothing done; and odd boxes are refused", async () => {
    const { key } = hold.take(await screen(3, 42), "x.png")
    expect((await hold.edit({ key })).key).toBe(key)
    for (const redact of [[{ x: 700, y: 0, w: 5, h: 5 }], [{ x: Number.NaN, y: 0, w: 5, h: 5 }], [{ x: 0, y: 0, w: 0, h: 0 }]] as Edit["redact"][]) await expect(hold.edit({ key, redact })).rejects.toThrow("box")
    const frames = await Promise.all([screen(3, 1, 400, 300), screen(5, 2, 400, 300)])
    const moving = await sharp(frames, { join: { animated: true } }).gif().toBuffer()
    const held = hold.take(moving, "x.gif")
    expect(held.animated).toBe(true)
    await expect(hold.edit({ key: held.key, redact: [{ x: 0, y: 0, w: 9, h: 9 }] })).rejects.toThrow("moving")
    // a comment can go without drawing anything again
    const said = Buffer.concat([moving.subarray(0, moving.length - 1), Buffer.from([0x21, 0xfe, 4]), Buffer.from("NOTE"), Buffer.from([0, 0x3b])])
    expect(look(said)).toMatchObject({ animated: true, hidden: ["text"] })
    expect(withoutNotes(said)!.equals(moving)).toBe(true)
  })
})

describe("on the way to the website and back", () => {
  const build = async () => ({ ok: true, log: "" })
  const run = async (id: string, action: "publish" | "update" | "unpublish") => {
    const { token, review } = plan(root, { id, action }, NOW)
    expect(review.checks.filter((c) => c.level === "error")).toEqual([])
    return { review, ...(await publish({ id, action, root, backupDir: backups(), token, now: NOW, build })) }
  }
  const everything = (at: string) => Object.keys(tree(at)).map((p) => bytes(p))

  test("references survive publish, a redacted update and unpublish, and the original is never public", async () => {
    const secret = bytes(`${A}/assets/desk-photo.jpg`)
    put(`${A}/index.md`, "---\ntitle: Alpha\ncategory: web\ndraft: true\n---\n\n![photo](./assets/desk-photo.jpg)\n")
    const { review } = await run("demo-ctf/alpha", "publish").then(async (r) => r)
    expect(review.checks.find((c) => c.message.includes("a location"))?.level).toBe("warning")
    const at = "src/content/writeups/demo-ctf/alpha/assets/desk-photo.jpg"
    expect(file(at)).toMatchObject({ public: true, uses: [{ live: true }] })

    const redacted = await hold.edit({ key: hold.take(secret, "x").key, redact: [{ x: 0, y: 0, w: 300, h: 100 }] })
    const { preview } = save({ type: "replace", items: [{ path: at, key: redacted.key }] })
    expect(preview.warnings.join()).toContain("git history")
    expect(redacted.redacted).toBe(true)
    // backups and studio's own history keep the old one too, and that is said
    expect(preview.warnings.join()).toContain("your backups on this computer")
    expect(file(at).seen).toBe("now")
    // still the old one until it is applied, and shown as one article's next version, not as a copy
    expect(sha256(bytes(at))).toBe(sha256(secret))
    await run("demo-ctf/alpha", "update")
    expect(sha256(bytes(at))).toBe(redacted.key)
    expect(everything("src").some((b) => b.equals(secret))).toBe(false)

    await run("demo-ctf/alpha", "unpublish")
    expect(file(`${A}/assets/desk-photo.jpg`)).toMatchObject({ public: false, hash: redacted.key, uses: [{ live: false }], seen: "maybe" })
    const more = await hold.edit({ key: redacted.key, redact: [{ x: 0, y: 0, w: 300, h: 150 }] })
    expect(planMedia(root, { type: "replace", items: [{ path: `${A}/assets/desk-photo.jpg`, key: more.key }] }, hold).preview.warnings.join()).toContain("may have been public before")
    expect(mediaOf(root).missing.filter((m) => m.id === "demo-ctf/alpha")).toEqual([])
  })
  test("a public picture with a new name leaves its old one out of the public folder", async () => {
    save({ type: "rename", path: `${L}/assets/curve.png`, name: "elliptic" })
    expect(text(`${L}/index.md`)).toBe(LIVE)
    expect(file(`${L}/assets/curve.png`).uses).toMatchObject([{ live: true }])
    const { review } = await run("demo-ctf/live", "update")
    expect(review.files).toContainEqual({ path: `${L}/assets/curve.png`, change: "remove", public: true })
    expect(text(`${L}/index.md`)).toContain("./assets/elliptic.png")
    expect([has(`${L}/assets/elliptic.png`), has(`${L}/assets/curve.png`), has(W)]).toEqual([true, false, false])
    // what it never used is not touched by that
    expect(has(`${L}/assets/left-behind.png`)).toBe(true)
  })
  test("another address never brings the old picture back", async () => {
    const old = sha256(bytes(`${L}/assets/curve.png`))
    const next = hold.take(await screen(3, 60), "x.png")
    save({ type: "replace", items: [{ path: `${L}/assets/curve.png`, key: next.key }] })
    const { token } = plan(root, { id: "demo-ctf/live", action: "update", slug: "moved" }, NOW)
    await publish({ id: "demo-ctf/live", action: "update", slug: "moved", root, backupDir: backups(), token, now: NOW, build })
    expect(sha256(bytes("src/content/writeups/demo-ctf/moved/assets/curve.png"))).toBe(next.key)
    expect(Object.values(tree("src"))).not.toContain(old)
  })
})

test("over http: only pictures of the library, only with a session, and forgotten when it ends", async () => {
  const app = createApp({ root, backupDir: backups(), port: 4000, now: () => NOW })
  const origin = "http://127.0.0.1:4000"
  let session = { token: "", csrf: "" }
  const call = (path: string, body?: unknown, extra: Record<string, string> = {}) => app.fetch(new Request(origin + path, {
    method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
    headers: { host: "127.0.0.1:4000", origin, authorization: `Bearer ${session.token}`, "x-studio-csrf": session.csrf, ...extra },
  }))
  expect((await call("/api/media")).status).toBe(401)
  session = await (await call("/api/session", { code: app.newCode() })).json() as typeof session
  const image = (path: string, size = "") => call(`/api/media/image?path=${encodeURIComponent(path)}&size=${size}`)
  const small = await (await image(`${A}/assets/login-page.png`, "small")).json() as { mime: string; data: string }
  expect(small.mime).toBe("image/webp")
  expect(look(Buffer.from(small.data, "base64"))).toMatchObject({ width: 400, height: 225, hidden: [] })
  for (const path of ["data/activity/private/ctfd.json", `${A}/index.md`, "../secret.png", `${A}/assets/../index.md`, ".studio/history/x.png", "C:/x.png"]) expect((await image(path)).status).toBe(400)
  expect((await call("/api/media/hold", await0, { "x-studio-csrf": "wrong" })).status).toBe(403)
  const { key } = await (await call("/api/media/hold", await0, { "x-file-name": "caf%C3%A9.png" })).json() as { key: string; name: string }
  expect((await call(`/api/media/held?key=${key}`)).status).toBe(200)
  expect((await call("/api/media/save", { op: { type: "remove", paths: [`${A}/assets/login-copy.png`] }, token: "x" })).status).toBe(400)
  expect(has(".studio/media")).toBe(false)
  await call("/api/session/end", {})
  session = await (await call("/api/session", { code: app.newCode() })).json() as typeof session
  expect((await call(`/api/media/held?key=${key}`)).status).toBe(400)
})

test("names of pictures and unfinished write-ups stay out of anything public", () => {
  save({ type: "rename", path: `${A}/assets/burp-request.png`, name: "very-private-name" })
  for (const path of Object.keys(tree()).filter((p) => /^(src|data|public)\//.test(p))) expect(text(path)).not.toContain("very-private-name")
  expect(readLibrary(root).files.filter((f) => f.public).map((f) => f.name)).toEqual(["curve.png", "left-behind.png"])
})
