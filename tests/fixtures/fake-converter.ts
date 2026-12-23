/*
  Stands in for the private converter in Studio's own tests: it speaks the same
  protocol and reads nothing. What a "document" does is written in the file itself,
  after its first line: ok, slow, broken, garbage or refuse.
  "facts" is a document that says who, when and how much.
*/
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const answer = (result: unknown) => console.log(JSON.stringify({ ok: true, result }))
const progress = (step: string, done: number, total: number) => process.stderr.write(`progress ${step} ${done} ${total}\n`)

const check = (kind: string, message: string) => ({ kind, level: "check", message })
const piece = (id: string, kind: string, page: number, markdown: string, more = {}) =>
  ({ id, kind, page, pageEnd: page, boxes: [[page, 0.1, 0.1, 0.9, 0.2]], text: markdown, markdown, pictures: [], notes: [], ...more })

export const demo = (kind: string) => ({
  kind, pages: kind === "pdf" ? 3 : null,
  pieces: [
    piece("p0", "heading", 1, "1. Paper Boat", { level: 2 }),
    piece("p1", "text", 1, "Author: Andi Contoh"),
    piece("p2", "heading", 1, "Solution", { level: 3 }),
    piece("p3", "text", 1, "fold it, then fold it again."),
    piece("p4", "code", 1, "```\ndef fold(n):\n    # not a heading\n\n    return 2 ** n\n```", { notes: [check("code", "check the empty lines")] }),
    piece("p5", "picture", 2, "![the boat](./assets/picture-01.png)", { pictures: ["picture-01.png"] }),
    piece("p6", "caption", 2, "Gambar 1. the boat"),
    piece("p7", "heading", 2, "2. Glass Key", { level: 2 }),
    piece("p8", "text", 2, "a second challenge on the same page. write to teammate@example.com"),
    piece("p9", "picture", 2, "![a covered value](./assets/picture-02.png)", { pictures: ["picture-02.png"] }),
    piece("p10", "formula", 3, "$$\nx^2\n$$", { notes: [check("formula", "compare this formula")] }),
    piece("p11", "heading", 3, "3. Lost Cat", { level: 2 }),
    piece("p12", "text", 3, "NOT-MINE this belongs to a teammate"),
    piece("p13", "picture", 3, "![teammate](./assets/picture-03.png)", { pictures: ["picture-03.png"] }),
  ],
  pictures: ["picture-01.png", "picture-02.png", "picture-03.png"].map((name, i) => ({ name, width: 1, height: 1, how: "copied from the document", held: i === 1, notes: i === 1 ? [check("image", "something is drawn over it")] : [] })),
  sections: [
    { title: "1. Paper Boat", level: 2, why: "heading", looks: "section", says: ["Author: Andi Contoh"], pieces: ["p0", "p1", "p2", "p3", "p4", "p5", "p6"] },
    { title: "2. Glass Key", level: 2, why: "heading", looks: "section", says: [], pieces: ["p7", "p8", "p9", "p10"] },
    { title: "3. Lost Cat", level: 2, why: "heading", looks: "section", says: [], pieces: ["p11", "p12", "p13"] },
  ],
  warnings: [{ page: 3, kind: "layout", level: "check", message: "two columns side by side" }],
  ignored: [],
})

/** a google docs export with the add-on's pictures, as the real converter writes them */
export const MATHS = [
  ["picture-01.png", "x^2 + y^2 = z^2", "x^2 + y^2 = z^2"],
  ["picture-02.png", "\\sum_{i=0}^{n} i = \\frac{n(n+1)}{2}", "\\sum_{i=0}^{n} i = \\frac{n(n+1)}{2}"],
  // the alt text and the link disagree
  ["picture-03.png", "E(x) = L(x) \\oplus M", "E(x) = L(x)"],
]
const linked = ([name, tex, alt]: string[]) => `[![${alt}](./assets/${name})](https://saxarona.github.io/mathjax-viewer/?input=${encodeURIComponent(tex)}#0)`

export const maths = () => ({
  kind: "docx", pages: null,
  pieces: [
    piece("p0", "heading", 1, "1. Little Maths", { level: 2 }),
    piece("p1", "text", 1, `so if ${linked(MATHS[0])} holds, we can go on.`, { pictures: ["picture-01.png"] }),
    piece("p2", "picture", 1, linked(MATHS[1]), { pictures: ["picture-02.png"] }),
    piece("p3", "text", 1, `the cipher is ${linked(MATHS[2])}.`, { pictures: ["picture-03.png"] }),
    piece("p4", "picture", 1, "![a terminal](./assets/picture-04.png)", { pictures: ["picture-04.png"] }),
  ],
  pictures: ["picture-01.png", "picture-02.png", "picture-03.png", "picture-04.png"].map((name) => ({ name, width: 320, height: 60, how: "copied from the document", held: false, notes: [] })),
  sections: [{ title: "1. Little Maths", level: 2, why: "heading", looks: "section", says: [], pieces: ["p0", "p1", "p2", "p3", "p4"] }],
  warnings: [],
  ignored: [],
})

if (import.meta.main) {
  const request = JSON.parse(await Bun.stdin.text())
  // the caller may have changed directory for us, never the other way around
  const mode = request.source ? readFileSync(request.source, "latin1").split("\n")[1]?.trim() : ""
  if (request.action === "check") answer({ protocol: 1, versions: { fake: "1" }, missing: [] })
  else if (request.action === "info") answer({ pages: 5 })
  else if (request.action === "page") {
    if (mode === "slowpage") await Bun.sleep(20_000)
    writeFileSync(join(request.workspace, `page-${request.page}-${request.width}.png`), PNG)
    answer({ file: "page" })
  } else if (mode === "refuse") console.log(JSON.stringify({ ok: false, error: "this pdf is locked with a password. save an unlocked copy first" }))
  else if (mode === "garbage") console.log("not json")
  else if (mode === "crash") process.exit(3)
  else if (mode === "maths") {
    mkdirSync(join(request.workspace, "pictures"), { recursive: true })
    const { default: sharp } = await import("sharp")
    const words = [...MATHS.map((m) => m[1]), "$ ./solve.py"]
    for (const [i, p] of maths().pictures.entries()) {
      const text = words[i].replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)
      await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><rect width="100%" height="100%" fill="white"/><text x="10" y="36" font-size="15" font-family="serif">${text}</text></svg>`)).png().toFile(join(request.workspace, "pictures", p.name))
    }
    answer(maths())
  } else {
    progress("pages", 1, 3)
    if (mode === "slow") await Bun.sleep(20_000)
    progress("pages", 3, 3)
    mkdirSync(join(request.workspace, "pictures"), { recursive: true })
    for (const p of demo("pdf").pictures) writeFileSync(join(request.workspace, "pictures", p.name), Buffer.concat([PNG, Buffer.from(p.name)]))
    const doc = demo(readFileSync(request.source, "latin1").startsWith("%PDF") ? "pdf" : "docx")
    if (mode === "facts") {
      const say = (i: number, text: string) => Object.assign(doc.pieces[i], { text, markdown: text })
      say(1, "Challenge author: Budi Contoh\nSolver: Regi Dummy, Andi Contoh\nPoints: 100\nCategory: Cryptography")
      say(8, "Category: Miscellaneous\nSolved: 25/10/2026 23:30 WIB")
    }
    if (mode === "sly") doc.pictures[0].name = "../../../evil.png"
    answer(doc)
  }
}
