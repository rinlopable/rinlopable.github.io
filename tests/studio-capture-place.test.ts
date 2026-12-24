/* A capture gets its real place without anyone moving folders. Made-up project. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { listCaptures, placeCapture, startCapture, suggestPlace } from "../studio/services/capture"
import { plan } from "../studio/services/publish"
import { makeTemp } from "../studio/services/temp"
import { solveList } from "../studio/services/writeups"

let base = ""
let root = ""
const now = new Date("2026-12-24T03:00:00Z")
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const read = (path: string) => readFileSync(join(root, path), "utf8")
const loose = (more: Record<string, unknown> = {}) => startCapture(root, { key: "capture-0001", title: "Tin Drum", category: "misc", kind: "unsure", state: "doing", ...more } as never, now).id!
const BODY = "---\ntitle: Tin Drum\ncategory: misc\ndraft: true\nuid: solve:aaaaaaaaaaaa\n---\n\nnotes\n\n\tindented  \n\n![shot](./assets/a.png)\n"

beforeEach(() => {
  base = makeTemp("rinverse-test-")
  root = join(base, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("src/content/writeups/.keep", "")
  put("drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF", showNames: false, solves: [{ uid: "aaaaaaaaaaaa", name: "Tin Drum", category: "misc", day: "2026-12-01" }] }]))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

test("not sure what it was, with an event name: that is not saying you took part", () => {
  loose({ event: "Some CTF" })
  expect(read("drafts/some-ctf/event.yaml")).not.toContain("competition")
})

test("the suggestion comes from a solve with the same name, and the slug is the one it has", () => {
  // the screen always holds a platform, also when it was not practice
  const id = loose({ platform: "picoctf" })
  expect(suggestPlace(root, id)).toMatchObject({ event: "Demo CTF", slug: "tin-drum" })
})

test("it moves with its text, pictures and solve link, byte for byte", () => {
  const id = loose()
  put(`drafts/${id}/index.md`, BODY)
  put(`drafts/${id}/assets/a.png`, "picture")
  const next = placeCapture(root, id, { event: "demo ctf", slug: "drum", how: "competition" })
  expect(next).toBe("demo-ctf/drum")
  expect(read("drafts/demo-ctf/drum/index.md")).toBe(BODY)
  expect(read("drafts/demo-ctf/drum/assets/a.png")).toBe("picture")
  expect(existsSync(join(root, "drafts/captures/tin-drum"))).toBe(false)
  expect(solveList(root)[0].writeup).toBe("demo-ctf/drum")
  expect(listCaptures(root).map((c) => c.id)).toEqual(["demo-ctf/drum"])
})

test("a new event is made as what you say it was, and an old ctf stays practice", () => {
  const next = placeCapture(root, loose(), { event: "Past CTF 2024", slug: "tin-drum", how: "archive" })
  expect(read("drafts/past-ctf-2024/event.yaml")).toContain("name: Past CTF 2024")
  expect(read(`drafts/${next}/index.md`)).toContain("archive: true")
})

test("a new event needs you to say what it was, and a taken address changes nothing", () => {
  const id = loose()
  expect(() => placeCapture(root, id, { event: "New CTF", slug: "tin-drum", how: undefined as never })).toThrow(/competition or practice/)
  put("drafts/demo-ctf/tin-drum/index.md", "---\ntitle: Other\ndraft: true\n---\n")
  expect(() => placeCapture(root, id, { event: "Demo CTF", slug: "tin-drum", how: "competition" })).toThrow(/already/)
  expect(existsSync(join(root, "drafts/captures/tin-drum/index.md"))).toBe(true)
  expect(existsSync(join(root, "drafts/new-ctf"))).toBe(false)
})

test("it cannot be published from the captures folder", () => {
  const id = loose()
  const found = plan(root, { id, action: "publish" }, now).review.checks.filter((c) => c.level === "error").map((c) => c.message)
  expect(found.join()).toContain("where it belongs")
})
