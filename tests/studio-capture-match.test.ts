/* "you already have this one": by name, across solves, backlog, notes and write-ups */
import { expect, test } from "bun:test"
// @ts-ignore plain browser module
import { matches } from "../studio/app/capture-match.js"

const data = {
  platforms: [{ id: "picoctf", name: "picoctf", items: [{ ref: "r1", name: "Tin Drum", writeup: null }, { ref: "r2", name: "Old One", writeup: { id: "picoctf/old-one" } }] }],
  backlog: [{ uid: "u1", name: "Waiting  Room!", platform: "picoctf", status: "doing" }, { uid: "u2", name: "Done", status: "solved" }],
  solves: [{ uid: "s1", name: "Tin Drum", event: "Demo CTF", writeup: undefined }],
  captures: [{ key: "k1", id: "captures/half", title: "Half", state: "later" }],
  writeups: [{ id: "demo/loose", title: "Loose" }, { id: "picoctf/old-one", title: "Old One" }],
}

test("finds the same name, however it was spaced or capitalised", () => {
  expect(matches("tin drum", data).map((m: any) => [m.type, m.uid ?? m.ref])).toEqual([["solve", "s1"], ["record", "r1"]])
  expect(matches("waiting room", data)).toMatchObject([{ type: "backlog", uid: "u1" }])
})

test("a solve with a write-up points to it, and that write-up is not listed twice", () => {
  expect(matches("Old One", data)).toMatchObject([{ type: "record", writeup: "picoctf/old-one" }])
  expect(matches("Old One", data)).toHaveLength(1)
})

test("open captures and plain write-ups count too, part of a name does not", () => {
  expect(matches("half", data)).toMatchObject([{ type: "capture", key: "k1" }])
  expect(matches("loose", data)).toMatchObject([{ type: "writeup", writeup: "demo/loose" }])
  expect(matches("tin", data)).toEqual([])
  expect(matches("  ", data)).toEqual([])
})

test("accents and spacing do not matter, a plus or a hash does", () => {
  const some = { writeups: [{ id: "demo/a", title: "Café  Crème!" }, { id: "demo/b", title: "C++" }] }
  expect(matches("cafe creme", some)).toHaveLength(1)
  expect(matches("c", some)).toEqual([])
  expect(matches("c ++", some)).toHaveLength(1)
})

test("the same platform or event comes first and is said, the others are still offered", () => {
  const twice = {
    backlog: [{ uid: "a", name: "Warmup", platform: "htb", status: "doing" }, { uid: "b", name: "warm-up", platform: "picoctf", status: "doing" }],
    solves: [{ uid: "s", name: "Warmup", event: "Demo CTF 2026" }],
  }
  expect(matches("warmup", twice, { platform: "picoctf" }).map((m: any) => [m.uid, m.near])).toEqual([["b", true], ["s", false], ["a", false]])
  expect(matches("warmup", twice, { event: "demo ctf" })[0]).toMatchObject({ uid: "s", near: true })
})

test("the closest ones survive the short list", () => {
  const many = { backlog: ["htb", "thm", "ps", "x", "picoctf"].map((platform) => ({ uid: platform, name: "Intro", platform, status: "doing" })) }
  expect(matches("intro", many, { platform: "picoctf" })[0].uid).toBe("picoctf")
})
