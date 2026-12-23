/*
  Valid JSON of the wrong shape, in every data file studio and the commands keep.
  It is never read as "empty", never written over, and the refusal says where to
  get a good copy. Restoring a backup is what may write over it.
*/
import { afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { shapeProblem, textProblem } from "../src/lib/shapes"
import { createStore } from "../studio/server/store"
import { createBackup, Damaged, planRestore, restore } from "../studio/services/backup"
import { competitionsOf } from "../studio/services/competitions/service"
import { publishingState } from "../studio/services/publishing"
import { readFile } from "../studio/services/practice/files"
import { setStartup } from "../studio/services/sync/history"
import { makeTemp, removeTemp } from "../studio/services/temp"

const NOW = new Date("2026-12-23T00:00:00Z")
let root = ""
beforeEach(() => {
  root = makeTemp("rin-temp-damaged-")
  writeFileSync(join(root, ".gitignore"), "/.studio/\ndata/activity/private/\n")
})
afterEach(() => removeTemp(root))

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")

const WRONG: [string, unknown][] = [
  ["data/activity/private/ctfd.json", { name: "not a list" }],
  ["data/activity/private/ctfd.json", [{ name: "Demo", solves: "none" }]],
  ["data/activity/private/practice.json", "a bare string"],
  ["data/activity/private/practice.json", { platforms: [] }],
  ["data/activity/private/practice.json", { backlog: {} }],
  ["data/activity/private/picoctf-solved.json", {}],
  ["data/activity/private/portswigger-solved.json", [{ title: "no name" }]],
  ["data/activity/private/accounts.json", []],
  ["data/activity/private/pwncollege-ledger.json", ["x"]],
  ["data/activity/private/upcoming.json", { events: [], done: ["x"] }],
  ["data/activity/manual.json", {}],
  ["data/activity/cryptohack.json", [null]],
  ["data/solved/picoctf.json", { total: "12" }],
  ["data/competitions.json", { total: 1 }],
  ["data/practice.json", { rows: [] }],
  ["data/site.json", []],
]

test("every data file says what is wrong, and is left byte for byte", () => {
  for (const [path, value] of WRONG) {
    const before = JSON.stringify(value)
    put(path, before)
    const store = createStore(root)
    expect(() => readFile(root, path, []), `${path} ${before}`).toThrow(Damaged)
    expect(() => store.write(path, "[]\n", { expect: store.hash(path) })).toThrow("left exactly as it is")
    expect(() => store.trash(path, store.hash(path)!)).toThrow(Damaged)
    expect(text(path)).toBe(before)
  }
})

test("files studio does not know are none of its business", () => {
  expect(shapeProblem("src/content/projects/demo.json", "anything")).toBeUndefined()
  expect(textProblem("data/site-content.json", "{")).toBeUndefined()
})

test("competitions are not counted from a list of the wrong shape", () => {
  put("data/activity/private/ctfd.json", `{"events":[]}`)
  expect(() => competitionsOf(root, NOW)).toThrow("data/activity/private/ctfd.json is not what studio expects")
  expect(text("data/activity/private/ctfd.json")).toBe(`{"events":[]}`)
})

test("a backup brings a damaged file back", () => {
  const dir = join(root, "..", `${root.split(/[\\/]/).at(-1)}-backups`)
  const path = "data/activity/private/practice.json"
  put(path, `{"platforms":{},"about":{},"backlog":[]}`)
  const made = createBackup({ root, dir, kind: "manual", now: NOW })
  put(path, `"oops"`)
  const { token } = planRestore(root, dir, made.id)
  restore({ root, dir, id: made.id, token, now: new Date(NOW.getTime() + 1000) })
  expect(text(path)).toBe(`{"platforms":{},"about":{},"backlog":[]}`)
  rmSync(dir, { recursive: true, force: true })
})

test("studio's own notes keep what was there before starting over", () => {
  put(".studio/sync.json", `["not the history"]`)
  setStartup(root, true)
  const aside = readdirSync(join(root, ".studio")).find((n) => n.startsWith("sync.json.damaged-"))!
  expect(text(`.studio/${aside}`)).toBe(`["not the history"]`)
  expect(existsSync(join(root, ".studio/sync.json"))).toBe(true)
})

test("a publishing record of the wrong shape is not replaced by a fresh one", () => {
  put(".studio/publishing.json", `{}`)
  expect(() => publishingState(root, NOW)).toThrow("damaged")
  expect(text(".studio/publishing.json")).toBe(`{}`)
})
