import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { createSafeFs } from "../studio/server/safe-fs"
import { previewStyles, renderArticle } from "../studio/services/render"
import { makeTemp } from "../studio/services/temp"

const PORT = 4998
const HOST = `127.0.0.1:${PORT}`
const ORIGIN = `http://${HOST}`

let dir = ""
let root = ""
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

beforeAll(() => {
  dir = makeTemp("studio-preview-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("drafts/demo/event.yaml", "name: Demo\n")
  put("drafts/demo/one/index.md", "---\ntitle: One\ncategory: web\ndraft: true\n---\n\nhello\n")
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const app = () => createApp({ root, backupDir: join(dir, "backups"), port: PORT })
const request = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  new Request(ORIGIN + path, { ...init, headers: { host: HOST, ...init.headers } })

async function signedIn() {
  const a = app()
  const res = await a.fetch(request("/api/session", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ code: a.newCode() }) }))
  const { token, csrf } = (await res.json()) as { token: string; csrf: string }
  const auth = { authorization: `Bearer ${token}` }
  const post = (path: string, value: unknown, headers: Record<string, string> = {}) =>
    a.fetch(request(path, { method: "POST", headers: { ...auth, origin: ORIGIN, "x-studio-csrf": csrf, "content-type": "application/json", ...headers }, body: JSON.stringify(value) }))
  return { a, auth, post, get: (path: string) => a.fetch(request(path, { headers: auth })) }
}

describe("article preview", () => {
  const render = (body: string, meta: Record<string, unknown> = {}) =>
    renderArticle({ body, meta: { title: "T", category: "web", ...meta }, group: "Demo", draft: true })

  test("uses the website's markdown: spoilers, math, footnotes, code", async () => {
    const { html } = await render('## Part\n\n:spoiler[x] and $a^2$[^1]\n\n```python title="solve.py"\nprint(1)\n```\n\n[^1]: note\n')
    expect(html).toContain('id="part"')
    expect(html).toContain("spoiler")
    expect(html).toContain("<math>")
    expect(html).toContain("footnote")
    expect(html).toContain("solve.py")
  })

  test("carries no scripts or styles, and escapes the metadata", async () => {
    const { html } = await render("<script>alert(1)</script>\n\n<style>body{}</style>\n\ntext\n", { title: '<img src=x onerror="a">' })
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<style")
    expect(html).not.toContain("<img src=x")
  })

  test("local images are listed and left without an address", async () => {
    const { html, assets } = await render("![a](./assets/a.png)\n", { cover: "./assets/c.png" })
    expect(assets.sort()).toEqual(["./assets/a.png", "./assets/c.png"])
    expect(html).toContain('data-asset="./assets/a.png"')
    expect(html).not.toContain("__ASTRO_IMAGE_")
  })
})

describe("preview frame and write-up routes", () => {
  test("the frame is sandboxed with no way to reach the api or the network", async () => {
    const res = await app().fetch(request("/preview.html"))
    const csp = res.headers.get("content-security-policy")!
    expect(csp).toStartWith("sandbox allow-scripts;")
    expect(csp).not.toContain("allow-same-origin")
    expect(csp).toContain("default-src 'none'")
    expect(csp).not.toContain("connect-src")
    expect(csp).toContain("img-src data:;")
  })

  test("a sandboxed frame's opaque origin is refused", async () => {
    const { a, post } = await signedIn()
    expect((await post("/api/writeups", { title: "x" }, { origin: "null" })).status).toBe(403)
    expect((await a.fetch(request("/api/writeups", { headers: { origin: "null" } }))).status).toBeGreaterThanOrEqual(401)
  })

  test("write-ups need a session, and changes need the csrf token", async () => {
    expect((await app().fetch(request("/api/writeups"))).status).toBe(401)
    const { a, auth } = await signedIn()
    const res = await a.fetch(request("/api/writeups", { method: "POST", headers: { ...auth, origin: ORIGIN, "content-type": "application/json" }, body: "{}" }))
    expect(res.status).toBe(403)
  })

  test("open, save, conflict, then keep mine", async () => {
    const { get, post } = await signedIn()
    const list = (await (await get("/api/writeups")).json()) as { writeups: { id: string; title: string }[] }
    const { id } = list.writeups.find((w) => w.title === "One")!
    const doc = (await (await get(`/api/writeups/doc?id=${encodeURIComponent(id)}`)).json()) as { hash: string }
    const file = join(root, "drafts/demo/one/index.md")

    writeFileSync(file, readFileSync(file, "utf8").replace("hello", "from vs code"))
    expect((await post("/api/writeups/save", { id, hash: doc.hash, body: "mine\n" })).status).toBe(409)
    expect(readFileSync(file, "utf8")).toContain("from vs code")

    const { hash } = (await (await get(`/api/writeups/version?id=${encodeURIComponent(id)}`)).json()) as { hash: string }
    expect((await post("/api/writeups/save", { id, hash, body: "mine\n", keepVersion: true })).status).toBe(200)
    expect(readFileSync(file, "utf8")).toContain("mine")
  })

  test("deleting needs a yes", async () => {
    const { post } = await signedIn()
    expect((await post("/api/writeups/delete", { id: "anything" })).status).toBeGreaterThanOrEqual(400)
    expect(readFileSync(join(root, "drafts/demo/one/index.md"), "utf8")).toContain("title: One")
  })

  test("the editor bundle and the preview files are served", async () => {
    const a = app()
    for (const path of ["/", "/app.js", "/preview.js"]) expect((await a.fetch(request(path))).status).toBe(200)
    const page = await (await a.fetch(request("/"))).text()
    expect(page).not.toContain("__NONCE__")
  })
})

/* against this repository itself, read only: a made-up project would not notice a new stylesheet */
describe("the preview's styles", () => {
  const REPO = join(import.meta.dir, "..")

  test("every stylesheet the website's layout imports is in them", async () => {
    const css = await previewStyles(createSafeFs(REPO))
    const layout = readFileSync(join(REPO, "src/layouts/Layout.astro"), "utf8")
    const imported = [...layout.matchAll(/^import "@\/(styles\/[\w.-]+\.css)"/gm)].map((m) => m[1])
    expect(imported.length).toBeGreaterThan(10)
    for (const file of imported) {
      const first = readFileSync(join(REPO, "src", file), "utf8").split("\n").find((l) => l.trim().endsWith("{"))!
      expect({ file, found: css.includes(first.replace(/\r$/, "")) }).toEqual({ file, found: true })
    }
  })

  test("are served, as a stylesheet and not an error", async () => {
    const served = createApp({ root: REPO, backupDir: join(dir, "backups"), port: PORT })
    const res = await served.fetch(request("/preview.css"))
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toStartWith("text/css")
  })
})
