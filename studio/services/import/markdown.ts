/*
  Markdown needs no converter: each file is one section of an import. The text is
  kept as written. The only thing changed is where a local picture points, so that
  it lands beside the draft. Details come from the frontmatter and nowhere else,
  apart from a title from the first heading or the file name.
*/
import { Invalid } from "../backup"
import { splitDocument } from "../frontmatter"
import { look, telling, withoutNotes } from "../media/image"
import { type Fact, factsOf } from "./metadata"
import type { Document, Note, Piece, Picture } from "./sections"

export const MAX_MARKDOWN = 2 * 1024 * 1024
export const MAX_FILES = 50
export const IS_MARKDOWN = /\.(md|markdown)$/i
const IS_PICTURE = /\.(png|jpe?g|gif|webp)$/i
const MAX_PICTURE = 10 * 1024 * 1024

export type Upload = { name: string; bytes: Uint8Array }
export type Read = { document: Document; pictures: Map<string, Uint8Array>; files: { title: string; cover?: string; coverAlt?: string }[] }

const note = (message: string): Note => ({ kind: "text", level: "check", message })

function typeOf(bytes: Uint8Array) {
  const start = Buffer.from(bytes.subarray(0, 12)).toString("latin1")
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "png"
  if (start.startsWith("\xff\xd8\xff")) return "jpg"
  if (start.startsWith("GIF8")) return "gif"
  if (start.startsWith("RIFF") && start.slice(8) === "WEBP") return "webp"
}

/** where code is, so that nothing inside it is read or touched */
function codeIn(text: string) {
  const spans: [number, number][] = []
  let fence: { mark: string; from: number } | undefined
  let at = 0
  for (const line of text.split("\n")) {
    const mark = line.match(/^ {0,3}(?:(?:>|[-*+]|\d+[.)])[ \t]+)*[ \t]*(`{3,}|~{3,})/)?.[1]
    if (!fence && mark) fence = { mark, from: at }
    else if (fence && mark && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && line.trim().endsWith(mark)) {
      spans.push([fence.from, at + line.length])
      fence = undefined
    }
    at += line.length + 1
  }
  if (fence) spans.push([fence.from, text.length])
  const inside = (i: number) => spans.some(([a, b]) => i >= a && i < b)
  for (const m of text.matchAll(/(?<![`\\])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g)) if (!inside(m.index)) spans.push([m.index, m.index + m[0].length])
  return inside
}

const firstHeading = (body: string, code: (i: number) => boolean) => {
  for (const m of body.matchAll(/^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm)) if (!code(m.index)) return m[1].replace(/[*_`]/g, "").trim()
}

const local = (path: string) => /^[a-z]:[\\/]/i.test(path) || !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(path)
const basename = (path: string) => {
  let plain = path
  try {
    plain = decodeURIComponent(path)
  } catch {}
  return plain.replace(/[?#].*$/, "").split(/[\\/]/).at(-1)!
}

/** frontmatter, or none. a block that cannot be read stays in the text, so nothing is lost without you seeing it */
function open(text: string): { head: Record<string, unknown>; body: string; problem?: string } {
  if (!/^---[ \t]*\n/.test(text)) return { head: {}, body: text }
  try {
    const { head, body } = splitDocument(text)
    const data = head.trim() ? Bun.YAML.parse(head) : {}
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("it is not a list of names and values")
    return { head: data as Record<string, unknown>, body }
  } catch (error) {
    // a line of --- at the start may also just be a divider
    if (!/^---[ \t]*\n[ \t]*[\w-]+[ \t]*:/.test(text)) return { head: {}, body: text }
    return { head: {}, body: text, problem: `the frontmatter could not be read, so it is still at the top of the text: ${(error as Error).message.split("\n")[0].slice(0, 120)}` }
  }
}

const words = (value: unknown): string =>
  value instanceof Date ? value.toISOString().replace("T00:00:00.000Z", "") : Array.isArray(value) ? value.map(words).join(", ") : typeof value === "object" ? "" : String(value ?? "")

/* what a name in the frontmatter means. anything else is not carried over, and said */
const NAMES: Record<string, Fact["field"] | "cover" | "coverAlt" | "draft"> = {
  title: "title", category: "category", categories: "category", tags: "tags", description: "description", points: "points", difficulty: "difficulty",
  solved: "solved", written: "written", date: "date", event: "event", ctf: "event", competition: "event", stage: "stage",
  challengeauthor: "challengeAuthor", author: "author", writer: "writer", solver: "solver", team: "team", cover: "cover", image: "cover", coveralt: "coverAlt", draft: "draft",
}

export function readMarkdown(uploads: Upload[]): Read {
  const files = uploads.filter((u) => IS_MARKDOWN.test(u.name))
  const images = new Map<string, Uint8Array>()
  for (const u of uploads) {
    if (IS_MARKDOWN.test(u.name)) continue
    if (!IS_PICTURE.test(u.name)) throw new Invalid(`“${u.name}” is not markdown or a picture`)
    images.set(basename(u.name).toLowerCase(), u.bytes)
  }
  if (!files.length) throw new Invalid("choose at least one .md file. pictures go together with their write-up")
  if (files.length > MAX_FILES) throw new Invalid(`${MAX_FILES} write-ups at a time at most`)

  const pieces: Piece[] = []
  const pictures: Picture[] = []
  const kept = new Map<string, Uint8Array>()
  const sections: Document["sections"] = []
  const extra: Read["files"] = []
  const taken = new Map<string, string>()

  files.forEach((file, i) => {
    if (file.bytes.length > MAX_MARKDOWN) throw new Invalid(`“${file.name}” is larger than 2 MB`)
    let text: string
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes).replaceAll("\r\n", "\n")
    } catch {
      throw new Invalid(`“${file.name}” is not saved as utf-8, so studio cannot read it without changing it`)
    }
    const { head, body: whole, problem } = open(text)
    // empty lines at both ends belong to the file, not to the writing
    let body = whole.replace(/^(?:[ \t]*\n)+/, "").replace(/\n+$/, "")
    if (!body.trim()) throw new Invalid(`“${file.name}” has no text in it`)
    const notes: Note[] = problem ? [note(problem)] : []
    const own: string[] = []

    /** the picture's name beside the draft. the same file is kept once */
    const picture = (path: string) => {
      const base = basename(path)
      const known = taken.get(base.toLowerCase())
      if (known) {
        own.push(known)
        return known
      }
      const bytes = images.get(base.toLowerCase())
      const type = bytes && bytes.length <= MAX_PICTURE ? typeOf(bytes) : undefined
      const stem = base.replace(/\.[^.]*$/, "").normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "picture"
      const ext = type ?? base.match(/\.(png|jpg|gif|webp)$/i)?.[1].toLowerCase() ?? "png"
      let name = `${stem}.${ext}`
      for (let n = 2; pictures.some((p) => p.name === name); n++) name = `${stem}-${n}.${ext}`
      const why = !bytes ? `${base} was not among the files you chose` : type ? "" : `${base} is not a png, jpg, gif or webp of 10 MB or less`
      pictures.push({ name, width: 0, height: 0, how: why || "chosen together with the write-up", held: false, notes: [], ...(why && { missing: path }) })
      // camera notes (where, when, which phone) do not come along. the pixels do, untouched
      const clean = why ? undefined : withoutNotes(bytes!)
      if (!why && !clean && telling(look(bytes!)?.hidden ?? []).length) notes.push(note(`${base} carries hidden notes that could say something about you. “replace it” with the same file draws it again without them`))
      if (!why) kept.set(name, clean ?? bytes!)
      taken.set(base.toLowerCase(), name)
      own.push(name)
      return name
    }

    const code = codeIn(body)
    let unread = false
    body = body.replace(
      /!\[((?:\\.|[^\]\\])*)\]\([ \t]*(<[^>\n]*>|(?:\\.|[^()\s\\]|\((?:\\.|[^()\s\\])*\))+)(?:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'))?[ \t]*\)/g,
      (all, alt: string, target: string, double: string | undefined, single: string | undefined, at: number) => {
        const path = target.replace(/^<|>$/g, "")
        if (code(at) || !local(path)) return all
        const title = double ?? single
        return `![${alt}](./assets/${picture(path)}${title === undefined ? "" : ` "${title.replaceAll('"', "'")}"`})`
      },
    )
    // ![alt][name], ![name][] and ![name]: the picture is on the line that says [name]: file.png
    const inCode = codeIn(body)
    const label = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase()
    const pictured = new Set(
      [...body.matchAll(/!\[((?:\\.|[^\]\\\n])*)\](?:\[((?:\\.|[^\]\\\n])*)\]|(?![([]))/g)]
        .filter((m) => !inCode(m.index))
        .map((m) => label(m[2] || m[1])),
    )
    const defined = new Set<string>()
    body = body.replace(
      /^( {0,3}(?:>[ \t]*)*\[((?:\\.|[^\]\\\n])+)\]:[ \t]*\n?[ \t]*)(<[^>\n]*>|\S+)/gm,
      (all, start: string, called: string, target: string, at: number) => {
        if (inCode(at) || !pictured.has(label(called))) return all
        defined.add(label(called))
        const path = target.replace(/^<|>$/g, "")
        return local(path) ? `${start}./assets/${picture(path)}` : all
      },
    )
    const after = codeIn(body)
    for (const m of body.matchAll(/!\[\[[^\]\n]+\]\]|<img\b[^>]*\bsrc=["'](?![a-z]+:|\/)[^"']+["']|!\[([^\]\n]*)\]\[([^\]\n]*)\]/gi)) {
      if (after(m.index)) continue
      if (m[1] === undefined || !defined.has(label(m[2] || m[1]))) unread = true
    }
    if (unread) notes.push(note("some pictures are written in a way studio cannot copy (![[…]], <img>, or a [reference] with no line saying which file it is). write them as ![what it shows](file.png)"))

    const facts: Fact[] = []
    const dropped: string[] = []
    let title = ""
    let cover: string | undefined
    let coverAlt: string | undefined
    for (const [key, value] of Object.entries(head)) {
      const field = NAMES[key.toLowerCase().replace(/[-_ ]/g, "")]
      const said = words(value).trim()
      if (!field) dropped.push(key)
      else if (!said || field === "draft") continue
      else if (field === "title") title = said
      else if (field === "coverAlt") coverAlt = said
      else if (field === "cover") {
        if (local(said)) cover = `./assets/${picture(said)}`
        else dropped.push(key)
      } else if (field === "description") facts.push({ field, value: said, raw: said, sure: true, piece: `p${i}` })
      else facts.push(...factsOf(field, said, `p${i}`))
    }
    if (dropped.length) notes.push(note(`not carried over from the frontmatter: ${dropped.join(", ")}`))

    const heading = firstHeading(body, codeIn(body))
    title ||= heading || file.name.replace(IS_MARKDOWN, "").replace(/[-_]+/g, " ").trim()
    if (heading && heading.toLowerCase() === title.toLowerCase()) notes.push(note("the first heading says the title again, so the page would show it twice. take it out of the text if you don't want that"))

    // "Points: 100" above the first section or code is said by the write-up itself
    const lead = body.split(/^(?:#{2,}[ \t]|```|~~~)/m)[0].split("\n").slice(0, 30).join("\n")
    pieces.push({ id: `p${i}`, kind: "text", page: 1, pageEnd: 1, boxes: [], text: lead, markdown: body, pictures: own, notes, facts })
    sections.push({ title, level: 2, why: "file", looks: "section", says: [], pieces: [`p${i}`] })
    extra.push({ title, ...(cover && { cover }), ...(cover && coverAlt && { coverAlt }) })
  })

  return { document: { kind: "markdown", pages: null, pieces, pictures, sections, warnings: [], ignored: [] }, pictures: kept, files: extra }
}
