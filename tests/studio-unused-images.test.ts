/*
  A picture no published text shows must never be offered for commit, by hand or
  by studio. Made-up project, pretend git.
*/
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { plan, publish } from "../studio/services/publish"
import { publishingView, unusedImages } from "../studio/services/publishing"
import { makeTemp } from "../studio/services/temp"

const NOW = new Date("2026-06-15T17:00:00Z")
const PUB = "src/content/writeups/demo"
let dir = ""
let root = ""
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const article = (more = "", body = "![shot](./assets/used.png)\n") => `---\ntitle: One\ncategory: misc\ndate: 2026-06-10\n${more}---\n\n${body}`
/** what you would be told to commit */
const offered = () => publishingView(root, NOW).commands.join("\n")

beforeEach(() => {
  dir = makeTemp("studio-unused-")
  root = join(dir, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("src/content/writeups/.keep", "")
  publishingView(root, NOW) // watching starts here, with nothing public
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("by hand", () => {
  test("a picture nothing shows is held back, the ones shown are offered", () => {
    put(`${PUB}/one/index.md`, article("cover: ./assets/cover.png\n", '![shot](./assets/used.png)\n\n<img src="./assets/tag.png">\n\n[file](./assets/linked.png)\n\n```\n![no](./assets/in-code.png)\n```\n'))
    for (const name of ["used", "cover", "tag", "linked", "in-code", "secret"]) put(`${PUB}/one/assets/${name}.png`, name)
    const view = publishingView(root, NOW)
    for (const name of ["used", "cover", "tag", "linked"]) expect(offered()).toContain(`${name}.png`)
    for (const name of ["in-code", "secret"]) {
      expect(offered()).not.toContain(`${name}.png`)
      expect(view.unused).toContain(`${PUB}/one/assets/${name}.png`)
    }
  })

  test("the pictures of a draft that sits among the public files stay with it", () => {
    put(`${PUB}/two/index.md`, article("draft: true\n"))
    put(`${PUB}/two/assets/used.png`, "x")
    expect(offered()).not.toContain("used.png")
  })

  test("publishing a draft leaves the pictures it dropped in drafts/", async () => {
    put("drafts/demo/event.yaml", "name: Demo\nkind: platform\n")
    put("drafts/demo/one/index.md", "---\ntitle: One\ncategory: misc\ndraft: true\n---\n\n![shot](./assets/used.png)\n")
    put("drafts/demo/one/assets/used.png", "x")
    put("drafts/demo/one/assets/undone.png", "y")
    const ask = { id: "demo/one", action: "publish" as const }
    await publish({ ...ask, root, backupDir: join(dir, "backups"), now: NOW, build: async () => ({ ok: true, log: "" }), token: plan(root, ask, NOW).token })
    expect(offered()).toContain("used.png")
    expect(offered()).not.toContain("undone.png")
    expect(existsSync(join(root, "drafts/demo/one/assets/undone.png"))).toBe(true)
  })
})

describe("what studio would send", () => {
  test("a picture counts as used by the text as it will be, not as it is now", () => {
    put(`${PUB}/new/assets/used.png`, "x")
    put(`${PUB}/new/assets/stray.png`, "y")
    const paths = [`${PUB}/new/assets/used.png`, `${PUB}/new/assets/stray.png`]
    const next = new Map([[`${PUB}/new/index.md`, Buffer.from(article())]])
    expect([...unusedImages(root, paths, next)]).toEqual([`${PUB}/new/assets/stray.png`])
  })
})
