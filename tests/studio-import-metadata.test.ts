// What a made-up document says about its challenges, and which value wins.
import { describe, expect, test } from "bun:test"
import { categoryNamed } from "../src/lib/categories"
import { detailsOf, eventFor, type EventChoice, factsIn, type KnownSolve, likelyYours, peopleIn, privatePeople, readDate, saidAbout, suggest, toSiteZone, valuesOf, withDetail, withoutTags } from "../studio/services/import/metadata"
import { begin, type Document, joinUp, move, type Piece, splitAt, type Work } from "../studio/services/import/sections"

type Part = [kind: string, text: string, level?: number]
/** a document from "kind, text" pairs; a section starts at every heading, like the converter's */
function document(parts: Part[], more: Partial<Document> = {}): Document {
  const pieces = parts.map(([kind, text, level], i): Piece => ({ id: `p${i}`, kind, page: 1, pageEnd: 1, boxes: [], text, markdown: text, pictures: [], notes: [], ...(level && { level }) }))
  const sections: Document["sections"] = []
  for (const p of pieces) {
    if (p.kind === "heading" || !sections.length) sections.push({ title: p.text, level: p.level ?? 1, why: "", looks: "section", says: [], pieces: [] })
    sections.at(-1)!.pieces.push(p.id)
  }
  return { kind: "docx", pages: null, pieces, pictures: [], sections, warnings: [], ignored: [], ...more }
}
const start = (parts: Part[], defaults: Work["defaults"] = {}, more?: Partial<Document>) => {
  const doc = document(parts, more)
  return { doc, work: { ...begin(doc), defaults } }
}
const read = ({ doc, work }: { doc: Document; work: Work }, title: string, solve?: KnownSolve) => {
  const section = work.sections.find((s) => s.title === title)!
  return detailsOf(section, work, doc, solve)
}
const values = (d: ReturnType<typeof detailsOf>) => Object.fromEntries(Object.entries(d).flatMap(([k, v]) => (v.value === undefined ? [] : [[k, [v.value, v.origin]]])))
const solve = (more: Partial<KnownSolve> = {}): KnownSolve => ({ uid: "aaaa", event: "Demo CTF", eventSlug: "demo-ctf", name: "Paper Boat", category: "crypto", ...more })

const EVENTS: EventChoice[] = [{ slug: "demo-ctf", name: "Demo CTF" }, { slug: "demo-26", name: "Demo CTF 2026" }, { slug: "cat-cup", name: "Cat Cup" }]

describe("labels", () => {
  test("one per line, in English or Indonesian, bold, in a list, or run together", () => {
    const d = start([
      ["heading", "1. Paper Boat", 2], ["text", "Category: Cryptography\nPoints: 100\nDifficulty: Easy\nSolved: 25 Oktober 2026 14.05 WITA\nTags: RSA, small e"],
      ["heading", "2. Glass Key", 2], ["list", "- Kategori: Miscellaneous\n- Poin: 1.200\n- Tingkat kesulitan: Sulit\n- Tanggal pengerjaan: 2026-10-26\n- Tanggal penulisan: 2 November 2026"],
      ["heading", "3. Tiny Loop", 2], ["text", "Category: Reverse Engineering Points: 150 | Challenge Author: Budi Contoh"],
      ["heading", "4. Lost Cat", 2], ["text", "**Kategori**: Forensik"],
    ])
    expect(values(read(d, "Paper Boat"))).toEqual({ category: ["crypto", "document"], points: [100, "document"], difficulty: ["easy", "document"], solved: ["2026-10-25", "document"], solvedTime: ["14:05", "document"], tags: [["rsa", "small-e"], "document"] })
    expect(values(read(d, "Glass Key"))).toEqual({ category: ["misc", "document"], points: [1200, "document"], difficulty: ["sulit", "document"], solved: ["2026-10-26", "document"], written: ["2026-11-02", "document"] })
    expect(values(read(d, "Tiny Loop"))).toEqual({ category: ["rev", "document"], points: [150, "document"], challengeAuthor: ["Budi Contoh", "document"] })
    expect(values(read(d, "Lost Cat"))).toEqual({ category: ["forensics", "document"] })
    // and it can be found again
    expect(read(d, "Paper Boat").points.piece).toBe("p1")
  })

  test("tables: an info box, and a list of all challenges", () => {
    const d = start([
      ["table", "| Challenge | Kategori | Poin | Solved |\n|---|---|---|---|\n| Paper Boat | Crypto | 100 | 25/10/2026 |\n| Glass Key | Web Exploitation | 200 | 26/10/2026 |"],
      ["heading", "Paper Boat", 2], ["text", "fold it"],
      ["heading", "Glass Key", 2], ["table", "| Author challenge | Citra Contoh |\n|---|---|\n| Difficulty | Medium |"],
    ])
    expect(values(read(d, "Paper Boat"))).toEqual({ category: ["crypto", "document"], points: [100, "document"], solved: ["2026-10-25", "document"] })
    expect(values(read(d, "Glass Key"))).toEqual({ category: ["web", "document"], points: [200, "document"], solved: ["2026-10-26", "document"], difficulty: ["medium", "document"], challengeAuthor: ["Citra Contoh", "document"] })
  })

  test("headings: a category above its challenges, or written next to the name", () => {
    const d = start([
      ["heading", "Cryptography", 1], ["heading", "Paper Boat", 2], ["text", "x"], ["heading", "Solution", 3], ["text", "y"],
      ["heading", "Reverse Engineering", 1], ["heading", "Tiny Loop (150 pts)", 2], ["text", "x"],
      ["heading", "Closing words", 1], ["heading", "Thanks", 2], ["text", "x"],
      ["heading", "[Misc] Glass Key - 200 pts", 1], ["text", "x"],
    ])
    expect(values(read(d, "Paper Boat"))).toEqual({ category: ["crypto", "document"] })
    expect(values(read(d, "Tiny Loop (150 pts)"))).toEqual({ category: ["rev", "document"], points: [150, "document"] })
    expect(values(read(d, "[Misc] Glass Key - 200 pts"))).toEqual({ category: ["misc", "document"], points: [200, "document"] })
  })

  test("headings of one size only suggest a category", () => {
    const d = start([["heading", "Crypto", 1], ["heading", "Paper Boat", 1], ["text", "x"]])
    expect(read(d, "Paper Boat").category).toMatchObject({ value: undefined, origin: "none", review: { options: [{ value: "crypto" }] } })
  })

  test("the solution is not metadata", () => {
    const d = start([
      ["heading", "Paper Boat", 2], ["text", "the points: they are on a curve. Category theory helps."],
      ["code", "Points: 999\nCategory: web"], ["text", "Points: 888"],
      ["heading", "Solution", 3], ["text", "Category: web"], ["text", "Solved: 1 Januari 2020"],
    ])
    expect(values(read(d, "Paper Boat"))).toEqual({})
    expect([...factsIn(d.doc).byPiece.values()]).toEqual([])
  })

  test("categories are the site's own, and nothing looks like one by accident", () => {
    expect(["Cryptography", "Reverse Engineering", "Forensics", "Miscellaneous", "Binary Exploitation", "WEB", "Kategori: Kriptografi"].map(categoryNamed)).toEqual(["crypto", "rev", "forensics", "misc", "pwn", "web", "crypto"])
    expect(["Previous work", "Blockchain", "webinar", ""].map(categoryNamed)).toEqual([undefined, undefined, undefined, undefined])
    const d = start([["heading", "Coin", 2], ["text", "Category: Blockchain"]])
    expect(read(d, "Coin").category).toMatchObject({ value: undefined, review: { message: expect.stringContaining("Blockchain") } })
  })
})

describe("dates", () => {
  test("only what can be read one way is sure", () => {
    expect(readDate("25/10/2026")).toEqual({ day: "2026-10-25", sure: true })
    for (const range of ["25/10/2026 - 26/10/2026", "25/10/2026-26/10/2026", "2026-10-25 – 2026-10-26", "25-26 Oktober 2026", "25 Oktober 2026 09.00 s/d 26 Oktober 2026 17.00"]) expect(readDate(range)).toEqual({ day: "2026-10-25", end: "2026-10-26", sure: true })
    expect(readDate("30 Oktober - 1 November 2026")).toEqual({ day: "2026-10-30", end: "2026-11-01", sure: true })
    expect(readDate("05/10/2026")).toEqual({ day: "2026-10-05", sure: false })
    expect(readDate("10/25/2026")).toEqual({ day: "2026-10-25", sure: false })
    expect(readDate("October 25, 2026 at 9:05 PM")).toEqual({ day: "2026-10-25", time: "21:05", sure: true })
    expect(readDate("24-25 Oktober 2026")).toEqual({ day: "2026-10-24", end: "2026-10-25", sure: true })
    for (const no of ["25 Oktober", "31/02/2026", "kemarin", ""]) expect(readDate(no).day).toBeUndefined()
  })

  test("a time in another zone moves, and may move the day", () => {
    expect(toSiteZone("2026-10-25", "23:40", "Asia/Jakarta")).toEqual({ day: "2026-10-26", time: "00:40" })
    expect(toSiteZone("2026-10-25", "09:00")).toEqual({ day: "2026-10-25", time: "09:00" })
    const d = start([["heading", "Paper Boat", 2], ["text", "Solved at: 25 Oktober 2026 23:40 WIB"], ["heading", "Glass Key", 2], ["text", "Solved: 25 Oktober 2026 23:40"]], { zone: "UTC" })
    expect(values(read(d, "Paper Boat"))).toEqual({ solved: ["2026-10-26", "document"], solvedTime: ["00:40", "document"] })
    expect(values(read(d, "Glass Key"))).toEqual({ solved: ["2026-10-26", "document"], solvedTime: ["07:40", "document"] })
  })

  test("no date is made up, and one kind of date never fills in another", () => {
    const d = start([["heading", "Paper Boat", 2], ["text", "Tanggal: 25 Oktober 2026"]], { start: "2026-10-24", end: "2026-10-25", written: "2026-11-01" })
    const details = read(d, "Paper Boat")
    expect(values(details)).toEqual({ written: ["2026-11-01", "default"] })
    expect(details.solved.review).toMatchObject({ message: expect.stringContaining("not what it is the date of"), options: [{ value: "2026-10-25" }] })
  })
})

describe("which value wins", () => {
  const parts: Part[] = [
    ["heading", "Paper Boat", 2], ["text", "Category: Crypto"],
    ["heading", "Glass Key", 2], ["text", "Category: Misc\nSolved: 26 Oktober 2026 08:15"],
    ["heading", "Tiny Loop", 2], ["text", "Category: Rev"],
  ]
  const defaults = { eventName: "Demo CTF", solved: "2026-10-25", solvedTime: "13:00", written: "2026-11-01" }

  test("defaults reach every challenge, chosen or not, and stop at what the document says", () => {
    const d = start(parts, defaults)
    expect(values(read(d, "Paper Boat"))).toEqual({ category: ["crypto", "document"], solved: ["2026-10-25", "default"], solvedTime: ["13:00", "default"], written: ["2026-11-01", "default"] })
    expect(values(read(d, "Glass Key"))).toMatchObject({ solved: ["2026-10-26", "document"], solvedTime: ["08:15", "document"], written: ["2026-11-01", "default"] })
    expect(d.work.sections.map((s) => eventFor(s, d.work, d.doc, EVENTS))).toEqual(Array(3).fill({ slug: "demo-ctf", name: "Demo CTF", origin: "default" }))
  })

  test("changing a default changes what is inherited, never what you typed, and a reset inherits again", () => {
    const d = start(parts, defaults)
    const [boat, , loop] = d.work.sections
    loop.meta = { solved: "2026-10-27" }
    loop.eventName = "Cat Cup"
    d.work.defaults = { ...defaults, eventName: "Demo CTF 2026", solved: "2026-10-28" }
    expect(read(d, "Paper Boat").solved).toEqual({ value: "2026-10-28", origin: "default" })
    expect(eventFor(boat, d.work, d.doc, EVENTS).slug).toBe("demo-26")
    // the default time belonged to the default day
    expect(values(read(d, "Tiny Loop"))).toEqual({ category: ["rev", "document"], solved: ["2026-10-27", "edited"], written: ["2026-11-01", "default"] })
    expect(eventFor(loop, d.work, d.doc, EVENTS)).toMatchObject({ slug: "cat-cup", origin: "edited" })
    loop.meta = {}
    loop.eventName = ""
    expect(read(d, "Tiny Loop").solved.value).toBe("2026-10-28")
    expect(eventFor(loop, d.work, d.doc, EVENTS)).toMatchObject({ slug: "demo-26", origin: "default" })
    // emptied on purpose is not the same as never touched
    loop.meta = { written: null }
    expect(read(d, "Tiny Loop").written).toEqual({ value: undefined, origin: "edited" })
    expect(valuesOf(loop, read(d, "Tiny Loop"))).not.toHaveProperty("written")
  })

  test("your solve record comes before the document, and a difference is said out loud", () => {
    const d = start(parts, defaults)
    const details = read(d, "Glass Key", solve({ day: "2026-10-25", category: "misc", points: 200 }))
    expect(values(details)).toMatchObject({ category: ["misc", "solve"], points: [200, "solve"], solved: ["2026-10-25", "solve"] })
    // the document's time is from the day it gives, not from yours
    expect(details.solvedTime.value).toBeUndefined()
    expect(details.solved.review!.options.map((o) => [o.from, o.value])).toEqual([["solve", "2026-10-25"], ["document", "2026-10-26"]])
    d.work.checked = [details.solved.review!.key]
    expect(read(d, "Glass Key", solve({ day: "2026-10-25", category: "misc" })).solved.review).toBeUndefined()

    d.work.sections[1].meta = { solved: "2026-10-30" }
    expect(read(d, "Glass Key", solve({ day: "2026-10-25", category: "misc" })).solved).toMatchObject({ value: "2026-10-30", origin: "edited", review: { message: "your solve record says 2026-10-25" } })
    expect(eventFor(d.work.sections[1], d.work, d.doc, EVENTS, solve({ eventSlug: "cat-cup" }))).toMatchObject({ slug: "cat-cup", origin: "solve" })
  })

  test("splitting, joining, moving: each piece keeps what it says", () => {
    const d = start(parts, defaults)
    d.work.sections = move(d.work.sections, "s3", -2)
    expect(read(d, "Tiny Loop").category.value).toBe("rev")
    const before = d.work.sections
    d.work.sections = joinUp(before, "s2")
    // two categories in one section: yours to settle
    expect(read(d, "Paper Boat").category).toMatchObject({ value: undefined, review: { options: [{ value: "crypto" }, { value: "misc" }] } })
    const boat = d.work.sections.find((s) => s.id === "s1")!
    d.work.sections = splitAt(d.work.sections, "s1", boat.text.indexOf("## Glass Key"))
    expect(values(read(d, "Glass Key"))).toMatchObject({ category: ["misc", "document"], solved: ["2026-10-26", "document"], written: ["2026-11-01", "default"] })
    expect(read(d, "Paper Boat").category.value).toBe("crypto")
    d.work.sections = before
    expect(read(d, "Glass Key").category.value).toBe("misc")
  })
})

describe("people", () => {
  const d = start([
    ["heading", "Paper Boat", 2], ["text", "Challenge author: Budi Contoh\nSolver: Regi Dummy & Andi Contoh"],
    ["heading", "Glass Key", 2], ["text", "Author: Regi Dummy"],
    ["heading", "Tiny Loop", 2], ["text", "Writeup by: Citra Contoh"],
    ["heading", "Lost Cat", 2], ["text", "Problem setter: Regi Dummy"],
  ])
  const [boat, glass, loop, cat] = d.work.sections

  test("who made it, who wrote it and who solved it are different people", () => {
    expect(peopleIn(boat, d.doc).map((p) => [p.role, p.name])).toEqual([["challengeAuthor", "Budi Contoh"], ["solver", "Regi Dummy"], ["solver", "Andi Contoh"]])
    expect(read(d, "Paper Boat").challengeAuthor).toMatchObject({ value: "Budi Contoh", origin: "document" })
    expect(privatePeople(d.doc)).toEqual(["Regi Dummy", "Andi Contoh", "Citra Contoh"])
  })
  test("“author” alone is asked about, never used", () => {
    expect(read(d, "Glass Key").challengeAuthor).toMatchObject({ value: undefined, origin: "none", review: { options: [{ value: "Regi Dummy" }] } })
    expect(read(d, "Tiny Loop").challengeAuthor).toEqual({ value: undefined, origin: "none" })
  })
  test("your names point at sections and choose nothing", () => {
    expect([boat, glass, loop, cat].map((s) => likelyYours(s, d.doc, ["regi dummy"]).likely)).toEqual([true, true, false, false])
    expect(likelyYours(boat, d.doc, ["regi dummy"]).others.map((p) => p.name)).toEqual(["Andi Contoh"])
    expect([boat, glass, loop].map((s) => likelyYours(s, d.doc, []).likely)).toEqual([false, false, false])
    // part of a longer word is not a name
    expect(likelyYours(boat, d.doc, ["reg"]).likely).toBe(false)
    expect(d.work.sections.some((s) => s.chosen)).toBe(false)
  })
})

test("the category and points in a heading are not part of the title", () => {
  const { doc, work } = start([["heading", "[Misc] Glass Key - 200 pts", 2], ["text", "x"], ["heading", "Web - of lies", 2], ["text", "y"]])
  const tidy = withoutTags(work, doc)
  expect(tidy.sections.map((s) => s.title)).toEqual(["Glass Key", "Web - of lies"])
  expect(tidy.sections[0].heading!.markdown).toBe("[Misc] Glass Key - 200 pts")
  expect(values(detailsOf(tidy.sections[0], tidy, doc))).toEqual({ category: ["misc", "document"], points: [200, "document"] })
})

test("emptying a field you inherit stays empty, and reset brings it back", () => {
  const { doc, work } = start([["heading", "Paper Boat", 2], ["text", "Points: 100"]], { solved: "2026-10-25" })
  const [s] = work.sections
  const below = (x: typeof s) => detailsOf(x, work, doc)
  const emptied = withDetail(withDetail(s, "solved", "", below), "difficulty", "", below)
  expect(emptied.meta).toEqual({ solved: null })
  expect(below(emptied).solved).toEqual({ value: undefined, origin: "edited" })
  expect(withDetail(emptied, "points", 150, below).meta).toEqual({ solved: null, points: 150 })
  expect(below({ ...emptied, meta: {} }).solved).toEqual({ value: "2026-10-25", origin: "default" })
})

describe("the whole document", () => {
  const body: Part[] = [["heading", "Paper Boat", 2], ["text", "Category: Crypto"]]
  test("what the start of it says, as suggestions", () => {
    const { doc } = start([["text", "Event: Demo CTF 2026\nBabak: Penyisihan\nTanggal lomba: 24-25 Oktober 2026\nTanggal penulisan: 1 November 2026"], ...body], {}, {
      sections: [{ title: "before the first heading", level: 1, why: "", looks: "cover", says: [], pieces: ["p0"] }, { title: "Paper Boat", level: 2, why: "", looks: "section", says: [], pieces: ["p1", "p2"] }],
    })
    expect(suggest(doc, EVENTS, "x.docx")).toMatchObject({ event: { value: "demo-26", piece: "p0" }, stage: { value: "Penyisihan" }, start: { value: "2026-10-24" }, end: { value: "2026-10-25" }, written: { value: "2026-11-01" } })
    // the days of the competition are not the day you solved something
    expect(suggest(doc, EVENTS, "x.docx").solved).toBeUndefined()
  })
  test("an event you have, by a clear mention; the longer name wins", () => {
    const { doc } = start(body)
    expect(suggest(doc, EVENTS, "Demo CTF 2026 writeup.pdf").event).toMatchObject({ value: "demo-26", why: "its name is in the file name" })
    expect(suggest({ ...doc, ignored: [{ text: "cat cup # page #", pages: 3 }] }, EVENTS, "x.pdf").event!.value).toBe("cat-cup")
    const both = suggest(doc, EVENTS, "demo ctf and cat cup.pdf")
    expect(both.event).toBeUndefined()
    expect(both.similar.map((e) => e.slug)).toEqual(["demo-ctf", "cat-cup"])
    expect(suggest(doc, EVENTS, "scan.pdf")).toEqual({ dates: [], similar: [] })
  })
  test("a date nobody labelled is only shown", () => {
    const { doc } = start([["text", "Write-up Fox CTF 2027"], ["text", "Makassar, 3 Maret 2027"], ...body], {}, { sections: [{ title: "Paper Boat", level: 2, why: "", looks: "section", says: [], pieces: ["p2", "p3"] }] })
    const found = suggest(doc, EVENTS, "x.pdf")
    expect(found).toMatchObject({ eventName: { value: "Fox CTF 2027" }, dates: [{ value: "2027-03-03", raw: "Makassar, 3 Maret 2027" }] })
    expect([found.solved, found.written, found.start]).toEqual([undefined, undefined, undefined])
  })
  test("what is said is kept with where it was said", () => {
    const d = start(body)
    expect(saidAbout(d.work.sections[0], d.doc)).toEqual([{ field: "category", value: "crypto", raw: "Crypto", sure: true, piece: "p1" }])
  })
})
