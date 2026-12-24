/* The "still open" list goes into backups and comes back. All in a made-up project. */
import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createBackup, planRestore, restore } from "../studio/services/backup"
import { listCaptures, startCapture } from "../studio/services/capture"
import { makeTemp } from "../studio/services/temp"

const LIST = ".studio/captures.json"
let base = ""
let root = ""
let dir = ""
const now = new Date("2026-12-24T03:00:00Z")
const later = new Date("2026-12-24T04:00:00Z")
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const capture = (key: string, title: string) => startCapture(root, { key, title, category: "misc", kind: "practice", platform: "picoctf", state: "doing" }, now)
const back = (id: string) => restore({ root, dir, id, token: planRestore(root, dir, id).token, now: later })
const titles = () => listCaptures(root).map((c) => c.title).sort()

beforeEach(() => {
  base = makeTemp("rinverse-test-")
  root = join(base, "project")
  dir = join(base, "backups")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("src/content/writeups/.keep", "")
  put(".studio/settings.json", "{}")
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

test("a backup holds the capture list and nothing else of studio's own state", () => {
  capture("capture-0001", "One")
  const paths = createBackup({ root, dir, kind: "manual", now }).files.map((f) => f.path)
  expect(paths).toContain(LIST)
  expect(paths.filter((p) => p.startsWith(".studio/"))).toEqual([LIST])
})

test("a lost list comes back with its drafts", () => {
  capture("capture-0001", "One")
  const made = createBackup({ root, dir, kind: "manual", now })
  rmSync(join(root, LIST))
  rmSync(join(root, "drafts"), { recursive: true })
  back(made.id)
  expect(titles()).toEqual(["One"])
})

test("restoring an older list keeps what was captured since: its draft is still there", () => {
  capture("capture-0001", "One")
  const made = createBackup({ root, dir, kind: "manual", now })
  capture("capture-0002", "Two")
  back(made.id)
  expect(titles()).toEqual(["One", "Two"])
})

test("a backup from before captures were kept leaves today's list alone", () => {
  const old = createBackup({ root, dir, kind: "manual", now })
  expect(old.files.map((f) => f.path)).not.toContain(LIST)
  capture("capture-0001", "One")
  const before = readFileSync(join(root, LIST), "utf8")
  put("drafts/x/y/index.md", "words\n")
  back(old.id)
  expect(readFileSync(join(root, LIST), "utf8")).toBe(before)
})
