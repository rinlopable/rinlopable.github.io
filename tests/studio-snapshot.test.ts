// One computation reads the write-ups once. Nothing is remembered after it.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createSafeFs } from "../studio/server/safe-fs"
import { snapshot } from "../studio/server/snapshot"
import { createStore } from "../studio/server/store"
import { listWriteups } from "../studio/services/writeups"
import { makeTemp, removeTemp } from "../studio/services/temp"

const base = makeTemp("studio-snapshot-")
afterAll(() => void removeTemp(base))

function project(name: string) {
  const root = join(base, name)
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  const article = (slug: string) => put(`drafts/demo-ctf/${slug}/index.md`, `---\ntitle: ${slug}\ndraft: true\n---\n\nwords\n`)
  article("one")
  return { root, put, article }
}
const ids = (root: string) => listWriteups(root).map((w) => w.id).sort()

describe("snapshot", () => {
  test("reads once inside, and again as soon as it is over", () => {
    const { root, article } = project("once")
    snapshot(() => {
      expect(ids(root)).toEqual(["demo-ctf/one"])
      article("two") // behind studio's back, in the middle of one computation
      expect(ids(root)).toEqual(["demo-ctf/one"])
    })
    expect(ids(root)).toEqual(["demo-ctf/one", "demo-ctf/two"])
  })

  test("a change studio makes itself is seen at once", () => {
    const { root } = project("written")
    snapshot(() => {
      ids(root)
      createStore(root).write("drafts/demo-ctf/two/index.md", "---\ntitle: two\ndraft: true\n---\n", { expect: null })
      expect(ids(root)).toEqual(["demo-ctf/one", "demo-ctf/two"])
    })
  })

  test("is let go even when the computation fails, and nests", () => {
    const { root, article } = project("failed")
    expect(() => snapshot(() => snapshot(() => (ids(root), JSON.parse("{"))))).toThrow()
    article("two")
    expect(ids(root)).toHaveLength(2)
  })

  test("keeps two projects apart, and hands out its own copy of the list", () => {
    const a = project("a")
    const b = project("b")
    b.article("two")
    snapshot(() => {
      listWriteups(a.root).pop()
      expect(ids(a.root)).toHaveLength(1)
      expect(ids(b.root)).toHaveLength(2)
    })
  })
})

test("a link deep inside drafts is never listed", () => {
  const { root, put } = project("linked")
  put("../outside/secret.md", "---\ntitle: secret\n---\n")
  symlinkSync(join(base, "outside"), join(root, "drafts/demo-ctf/one/inner"), "junction")
  expect(createSafeFs(root).list("writeups").join()).not.toContain("secret")
  expect(() => createSafeFs(root).read("writeups", "drafts/demo-ctf/one/inner/secret.md")).toThrow("not allowed")
  expect(ids(root)).toEqual(["demo-ctf/one"])
})
