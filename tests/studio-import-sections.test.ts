// What the desk does with sections, without files, a server or a converter.
import { describe, expect, test } from "bun:test"
import * as s from "../studio/services/import/sections"
import { demo } from "./fixtures/fake-converter"

const doc = demo("pdf") as unknown as s.Document
const work = () => s.begin(doc)
const section = (list: s.Section[], id: string) => list.find((x) => x.id === id)!
/** the marks still point at the words they came from */
const starts = (x: s.Section) => Object.fromEntries(x.marks.map((m) => [m.piece, x.text.slice(m.at, m.at + 12)]))

describe("the start", () => {
  test("nothing is chosen, filled in or guessed", () => {
    for (const x of work().sections) {
      expect([x.chosen, x.event, x.slug, x.solve, x.meta]).toEqual([false, "", "", "", {}])
    }
    expect(work().sections.map((x) => x.title)).toEqual(["Paper Boat", "Glass Key", "Lost Cat"])
    // shown next to the section, never put into a field
    expect(work().sections[0].says).toEqual(["Author: Andi Contoh"])
  })

  test("the text is the document's, and headings start at two", () => {
    expect(work().sections[0].text).toBe(
      "Author: Andi Contoh\n\n## Solution\n\nfold it, then fold it again.\n\n```\ndef fold(n):\n    # not a heading\n\n    return 2 ** n\n```\n\n![the boat](./assets/picture-01.png)\n\nGambar 1. the boat",
    )
    expect(starts(work().sections[0])).toMatchObject({ p1: "Author: Andi", p2: "## Solution\n", p5: "![the boat](" })
  })

  test("a number that is part of a title stays", () => {
    expect(["1. Paper Boat", "2) Key", "1.2 Loop", "1.2. Loop", "7 Layers", "2048", "3D"].map(s.withoutNumber)).toEqual(["Paper Boat", "Key", "Loop", "Loop", "7 Layers", "2048", "3D"])
  })
})

describe("split, join, reorder", () => {
  test("a split at a heading names the new section, and joining it again gives the same text", () => {
    const before = work().sections
    const at = before[0].text.indexOf("## Solution")
    const cut = s.splitAt(before, "s1", at + 3)
    expect(cut.map((x) => x.title)).toEqual(["Paper Boat", "Solution", "Glass Key", "Lost Cat"])
    expect(cut[1].text.startsWith("fold it, then")).toBe(true)
    expect(starts(cut[1])).toMatchObject({ p3: "fold it, the", p6: "Gambar 1. th" })
    const again = s.joinUp(cut, cut[1].id)
    expect(again.map((x) => x.text)).toEqual(before.map((x) => x.text))
    expect(starts(again[0])).toEqual(starts(before[0]))
  })

  test("your edits survive a split and a join", () => {
    let list = work().sections
    const at = list[0].text.indexOf("fold it,")
    list = list.map((x) => (x.id === "s1" ? s.applyEdit(x, { from: at, to: at + 7, insert: "MY EDIT" }) : x))
    const cut = s.splitAt(list, "s1", list[0].text.indexOf("```"))
    expect(cut[0].text).toContain("MY EDIT")
    expect(cut[1].title).toBe("Paper Boat (2)")
    const joined = s.joinUp(cut, cut[1].id)
    expect(joined[0].text).toBe(list[0].text)
    expect(starts(joined[0])).toEqual(starts(list[0]))
  })

  test("a split never lands inside code, and needs something on both sides", () => {
    const { text } = work().sections[0]
    expect(s.blockStart(text, text.indexOf("return 2"))).toBe(text.indexOf("```"))
    expect(s.blockStart(work().sections[1].text, work().sections[1].text.indexOf("x^2"))).toBe(work().sections[1].text.indexOf("$$"))
    expect(() => s.splitAt(work().sections, "s1", 0)).toThrow("before and after")
  })

  test("joining two challenges keeps the second one's heading, and code is not mistaken for headings", () => {
    const text = section(s.joinUp(work().sections, "s2"), "s1").text
    expect(text).toContain("Gambar 1. the boat\n\n## 2. Glass Key\n\na second challenge")
    expect(text).toContain("    # not a heading")
    // what was below the second title stays below it
    const deeper = s.joinUp([work().sections[2], { ...work().sections[0], id: "s9" }], "s9")[0].text
    expect(deeper).toContain("## 1. Paper Boat\n\nAuthor: Andi Contoh\n\n### Solution")
    expect(() => s.joinUp(work().sections, "s1")).toThrow("nothing above")
  })

  test("details you filled in are noticed before a join would drop them", () => {
    expect(s.hasDetails(work().sections[1])).toBe(false)
    expect(s.hasDetails({ ...work().sections[1], meta: { points: 100 } })).toBe(true)
  })

  test("order", () => {
    expect(s.move(work().sections, "s3", -1).map((x) => x.id)).toEqual(["s1", "s3", "s2"])
    expect(s.move(work().sections, "s1", -1).map((x) => x.id)).toEqual(["s1", "s2", "s3"])
  })

  test("every change leaves the old list alone, so undo is the old list", () => {
    const before = work().sections
    const copy = structuredClone(before)
    s.reassignPicture(s.joinUp(s.move(s.splitAt(before, "s1", 40), "s3", -1), "s2"), "s1", "s3", "picture-01.png")
    expect(before).toEqual(copy)
  })
})

describe("pictures", () => {
  test("moving one keeps its words, and its mark", () => {
    const list = s.reassignPicture(work().sections, "s1", "s2", "picture-01.png")
    expect(list[0].text).not.toContain("picture-01")
    expect(list[0].text).toContain("```\n\nGambar 1. the boat")
    expect(list[1].text.endsWith("$$\n\n![the boat](./assets/picture-01.png)")).toBe(true)
    expect(s.pieceAt(list[1], list[1].text.length)).toBe("p5")
    expect(s.leftOut({ ...work(), sections: list }, list[0], doc)).toEqual([])
  })

  test("leaving one out can be taken back, to the same place", () => {
    const w = work()
    const first = w.sections[0]
    const without = s.applyEdit(first, s.removePicture(first.text, "picture-01.png")!)
    expect(s.leftOut({ ...w, sections: [without] }, without, doc)).toEqual(["picture-01.png"])
    expect(s.addPicture(without, "picture-01.png", "the boat", "p5").text).toBe(first.text)
  })

  test("alt text and captions change only themselves", () => {
    let x = work().sections[0]
    x = s.applyEdit(x, s.setAlt(x.text, "picture-01.png", "a [paper] boat\nfloats")!)
    expect(x.text).toContain("![a paper boat floats](./assets/picture-01.png)")
    x = s.applyEdit(x, s.setCaption(x.text, "picture-01.png", "2 * 2 = 4")!)
    expect(x.text).toContain("picture-01.png)\n\n*2 \\* 2 = 4*\n\nGambar 1.")
    expect(s.captionOf(x.text, "picture-01.png")).toBe("2 * 2 = 4")
    x = s.applyEdit(x, s.setCaption(x.text, "picture-01.png", "")!)
    expect(x.text).toContain("picture-01.png)\n\nGambar 1.")
  })
})

describe("warnings", () => {
  test("follow the text, name their page, and held pictures wait for you", () => {
    const w = work()
    const [first, second, third] = w.sections
    expect(s.warningsOf(first, doc, w).map((x) => [x.kind, x.page])).toEqual([["code", 1]])
    expect(first.text.slice(s.warningsOf(first, doc, w)[0].at).startsWith("```\ndef")).toBe(true)
    expect(s.warningsOf(second, doc, w).map((x) => x.kind)).toEqual(["formula", "layout", "decision"])
    expect(s.warningsOf(second, doc, { ...w, shown: ["picture-02.png"] }).map((x) => x.kind)).not.toContain("decision")
    expect(s.warningsOf(third, doc, w).map((x) => x.kind)).toEqual(["layout"])
    // the words are gone, so there is nothing left to check
    const range = s.rangeOf(first, "p4")!
    expect(s.warningsOf(s.applyEdit(first, s.removal(first.text, range.from, range.to)), doc, w)).toEqual([])
  })
})
