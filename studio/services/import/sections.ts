/*
  What you can do with the sections of an imported document. The browser and the
  server both use this file, so it knows nothing about either.

  A section is its Markdown, as you edited it, plus marks: where each piece of
  the original document starts in that text. The marks move along when the text
  changes, so a split keeps your edits and a warning can still be found. Every
  change returns a new list; undo is keeping the old one.
*/

import type { Defaults, Fact } from "./metadata"

export type Note = { kind: string; level: "check" | "info"; message: string }
export type Piece = {
  id: string
  kind: string
  page: number
  pageEnd: number
  /** page, left, top, right, bottom; the last four as parts of the page */
  boxes: [number, number, number, number, number][]
  text: string
  markdown: string
  pictures: string[]
  notes: Note[]
  level?: number
  /** what a markdown file's frontmatter says */
  facts?: Fact[]
  /** what else it says about the solve. a suggestion for the review, never an action */
  about?: { kind?: SolveKind; platform?: string; year?: string; folder?: string }
}
/** `missing` is the path a markdown file named, for a picture that did not come with it */
export type Picture = { name: string; width: number; height: number; how: string; held: boolean; notes: Note[]; missing?: string }
export type Document = {
  kind: "pdf" | "docx" | "markdown"
  pages: number | null
  pieces: Piece[]
  pictures: Picture[]
  sections: { title: string; level: number; why: string; looks: string; says: string[]; pieces: string[] }[]
  warnings: (Note & { page: number | null })[]
  ignored: { text: string; pages: number }[]
}

/** how it was solved, or that it is no solve at all */
export const SOLVE_KINDS = ["competition", "practice", "archive", "note"] as const
export type SolveKind = (typeof SOLVE_KINDS)[number]
export type Mark = { piece: string; at: number }
export type Section = {
  id: string
  title: string
  chosen: boolean
  looks: string
  /** lines like "Author: …", as the document has them. shown, never used */
  says: string[]
  /** the heading it had in the document, for when it is joined to the one above */
  heading: { markdown: string; level: number; piece?: string } | null
  text: string
  marks: Mark[]
  slug: string
  /** only when it is not the event of the whole document. see eventFor */
  event: string
  eventName: string
  solve: string
  /** also a solve of yours: "new", or "other" when it is not the look-alike you already have. nothing is a draft only */
  record?: "" | "new" | "other" | "practice" | "archive" | "link"
  solveKind?: SolveKind
  /** for the three above: the platform or archived event. a link adds `/` and the solve */
  to?: string
  /** a practice solve that looks like one you have elsewhere, and is not */
  sure?: boolean
  /** the platform's own total has it already, or it comes on top */
  covered?: "in" | "new"
  /** only what you filled in yourself; null is a field you emptied. see detailsOf */
  meta: Record<string, unknown>
  /** the draft that was made from it */
  made?: string
}
export type Work = {
  sections: Section[]
  /** held pictures you decided to use */
  shown: string[]
  /** warnings you looked at */
  checked: string[]
  /** look-alikes you said are something else */
  distinct: string[]
  /** pictures you put in place of the document's own */
  replaced: Record<string, string>
  /** what is the same for every challenge in it */
  defaults: Defaults
  /** you went past the question about those */
  setup: boolean
}

const need = (list: Section[], id: string) => {
  const at = list.findIndex((s) => s.id === id)
  if (at < 0) throw new Error(`no section ${id}`)
  return at
}
export const change = (list: Section[], id: string, with_: Partial<Section>) => list.map((s) => (s.id === id ? { ...s, ...with_ } : s))

/* other alphabets in latin letters, so their titles can be addresses. chinese characters
   have no spelling without a dictionary, so those get a made-up address you can change */

const pairs = (from: string, to: string) => Object.fromEntries([...from].map((c, i) => [c, to.split(" ")[i].replace("_", "")]))
const LETTERS: Record<string, string> = {
  ...pairs("абвгдежзийклмнопрстуфхцчшщъыьэюяёєіїґ", "a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya yo ye i yi g"),
  ...pairs("αβγδεζηθικλμνξοπρσςτυφχψω", "a v g d e z i th i k l m n x o p r s s t y f ch ps o"),
  ...pairs("ßæœøđłþð", "ss ae oe o d l th d"),
  ...pairs("あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ",
    "a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa o n ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po"),
}
const HANGUL = [
  "g kk n d tt r m b pp s ss _ j jj ch k t p h",
  "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i",
  "_ k k k n n n t l k m l l l p l m p p t t ng t t k t p t",
].map((row) => row.split(" ").map((x) => x.replace("_", "")))

function latin(text: string) {
  let out = ""
  let twice = false
  for (let c of text.normalize("NFKC").toLowerCase()) {
    let code = c.codePointAt(0)!
    if (code >= 0xac00 && code <= 0xd7a3) {
      code -= 0xac00
      out += HANGUL[0][Math.floor(code / 588)] + HANGUL[1][Math.floor((code % 588) / 28)] + HANGUL[2][code % 28]
      continue
    }
    // katakana is the same sounds as hiragana, a fixed distance away
    if (code >= 0x30a1 && code <= 0x30f6) c = String.fromCodePoint(code - 0x60)
    if (c === "ー") continue
    if (c === "っ") {
      twice = true
      continue
    }
    const small = "ゃゅょ".indexOf(c)
    if (small >= 0 && out.endsWith("i")) {
      out = out.slice(0, -1) + (/(sh|ch|j)i$/.test(out) ? "" : "y") + "auo"[small]
      continue
    }
    const said = LETTERS[c] ?? LETTERS[c.normalize("NFD")[0]] ?? c
    out += twice ? said.slice(0, 1) + said : said
    twice = false
  }
  return out
}

export const slugOf = (title: string) => {
  const said = latin(title).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  // letters that could not be written: what is left of them says nothing, unless the title has latin words
  if (/(?![a-z])\p{L}/u.test(said) && !/[a-z]{2}/i.test(title.normalize("NFKD"))) return ""
  return said.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}

/** the number in front of a heading belongs to the document, not to the title */
export const withoutNumber = (title: string) => title.replace(/^\s*(\d+(\.\d+)+\.?|\d+[.)])\s+(?=\S)/, "").trim()

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
/** runs over the lines that are not code */
function eachLine(text: string, visit: (line: string, at: number) => void) {
  let fence: string | null = null
  let at = 0
  for (const line of text.split("\n")) {
    const mark = line.match(FENCE)?.[1]
    if (!fence && !mark) visit(line, at)
    if (!fence && mark) fence = mark
    else if (fence && mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null
    at += line.length + 1
  }
}

/** one replacement, and where the marks end up */
export type Edit = { from: number; to: number; insert: string }
export const movedMark = (at: number, { from, to, insert }: Edit) => (at <= from ? at : at >= to ? at + insert.length - (to - from) : from)
export const applyEdit = <T extends { text: string; marks: Mark[] }>(section: T, edit: Edit): T => ({
  ...section,
  text: section.text.slice(0, edit.from) + edit.insert + section.text.slice(edit.to),
  marks: section.marks.map((m) => ({ ...m, at: movedMark(m.at, edit) })),
})

/** headings one or more levels deeper (or higher), outside code */
function shiftHeadings<T extends { text: string; marks: Mark[] }>(section: T, by: number): T {
  if (!by) return section
  const edits: Edit[] = []
  eachLine(section.text, (line, at) => {
    const level = line.match(/^(#{1,6})(?=\s)/)?.[1].length
    if (level) edits.push({ from: at, to: at + level, insert: "#".repeat(Math.min(6, Math.max(2, level + by))) })
  })
  return edits.reverse().reduce(applyEdit, section)
}

export const headingLine = (piece: Piece, level: number) => `${"#".repeat(Math.min(6, Math.max(2, level)))} ${piece.markdown}`

/** the Markdown of some pieces, exactly as the converter gave it */
export function assemble(pieces: Piece[]) {
  const levels = pieces.flatMap((p) => (p.kind === "heading" ? [p.level ?? 2] : []))
  const shift = levels.length ? Math.min(...levels) - 2 : 0
  let text = ""
  const marks: Mark[] = []
  for (const piece of pieces) {
    if (text) text += "\n\n"
    marks.push({ piece: piece.id, at: text.length })
    text += piece.kind === "heading" ? headingLine(piece, (piece.level ?? 2) - shift) : piece.markdown
  }
  return { text, marks }
}

export const pieceMap = (doc: Document) => new Map(doc.pieces.map((p) => [p.id, p]))

/** what you start with: nothing chosen, nothing filled in */
export function begin(doc: Document): Work {
  const of = pieceMap(doc)
  const sections = doc.sections.map((s, i): Section => {
    const pieces = s.pieces.flatMap((id) => of.get(id) ?? [])
    const first = pieces[0]?.kind === "heading" ? pieces[0] : undefined
    return {
      id: `s${i + 1}`,
      title: withoutNumber(s.title),
      chosen: false,
      looks: s.looks,
      says: s.says,
      heading: first ? { markdown: first.markdown, level: 1, piece: first.id } : null,
      ...assemble(first ? pieces.slice(1) : pieces),
      slug: "", event: "", eventName: "", solve: "", meta: {},
    }
  })
  return { sections, shown: [], checked: [], distinct: [], replaced: {}, defaults: {}, setup: false }
}

/** the start of the block of Markdown a position is in; never inside code or a formula */
export function blockStart(text: string, at: number) {
  let start = 0
  let open = false
  let fence: string | null = null
  let maths = false
  let pos = 0
  for (const line of text.split("\n")) {
    if (pos > at) break
    const mark = line.match(FENCE)?.[1]
    if (!fence && !maths && !line.trim()) open = false
    else if (!open) {
      open = true
      start = pos
    }
    if (!fence && line.trim() === "$$") maths = !maths
    else if (!maths && !fence && mark) fence = mark
    else if (fence && mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null
    pos += line.length + 1
  }
  return start
}

const plain = (markdown: string) => markdown.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/[*_`]+/g, "").trim()

/** everything from this position on becomes a section of its own. your edits stay on both sides */
export function splitAt(list: Section[], id: string, at: number) {
  const index = need(list, id)
  const section = list[index]!
  const cut = blockStart(section.text, at)
  if (!section.text.slice(0, cut).trim() || !section.text.slice(cut).trim()) throw new Error("there has to be something before and after the split")
  let n = 1
  while (list.some((s) => s.id === `${id}.${n}`)) n++

  const before = section.text.slice(0, cut).replace(/\s+$/, "")
  const passed = section.marks.filter((m) => m.at <= cut)
  const inside = passed.at(-1)
  const marks = section.marks.filter((m) => m.at >= cut).map((m) => ({ ...m, at: m.at - cut }))
  // cut in the middle of a piece: both halves come from it
  if (inside && inside.at < cut) marks.unshift({ piece: inside.piece, at: 0 })
  let rest: Section = {
    id: `${id}.${n}`, title: `${section.title} (${n + 1})`, chosen: section.chosen, looks: "section", says: [], heading: null,
    text: section.text.slice(cut), marks, slug: "", event: section.event, eventName: section.eventName, solve: "", meta: {},
  }
  const line = rest.text.match(/^(#{1,6})[ \t]+(.*?)[ \t]*(?:\n+|$)/)
  if (line && plain(line[2])) {
    const piece = rest.marks.find((m) => m.at === 0)?.piece
    rest = applyEdit({ ...rest, marks: rest.marks.filter((m) => m.at > 0) }, { from: 0, to: line[0].length, insert: "" })
    rest = { ...rest, title: withoutNumber(plain(line[2])), heading: { markdown: line[2], level: line[1].length, piece } }
  }
  const kept = { ...section, text: before, marks: section.marks.filter((m) => m.at < cut) }
  return [...list.slice(0, index), kept, rest, ...list.slice(index + 1)]
}

/** does joining this section to the one above lose something you filled in? */
export const hasDetails = (s: Section) => Boolean(s.slug || s.solve || Object.values(s.meta).some((v) => v !== "" && v !== undefined && !(Array.isArray(v) && !v.length)))

/** joins a section to the one above it, which keeps its title and details. the text of both stays as you left it */
export function joinUp(list: Section[], id: string) {
  const index = need(list, id)
  if (index < 1) throw new Error("there is nothing above the first section")
  const above = list[index - 1]!
  const { heading } = list[index]!
  const level = heading ? Math.max(2, heading.level) : 0
  let below = heading ? shiftHeadings(list[index]!, level - heading.level) : list[index]!
  if (heading) {
    const line = `${"#".repeat(level)} ${heading.markdown}${below.text ? "\n\n" : ""}`
    below = { ...below, text: line + below.text, marks: below.marks.map((m) => ({ ...m, at: m.at + line.length })) }
    if (heading.piece) below.marks.unshift({ piece: heading.piece, at: 0 })
  }
  const lead = above.text.trim() ? `${above.text}\n\n` : ""
  const joined: Section = {
    ...above,
    chosen: above.chosen || below.chosen,
    says: [...above.says, ...below.says],
    text: lead + below.text,
    marks: [...above.marks, ...below.marks.map((m) => ({ ...m, at: m.at + lead.length }))],
  }
  return [...list.slice(0, index - 1), joined, ...list.slice(index + 1)]
}

export function move(list: Section[], id: string, by: number) {
  const from = need(list, id)
  const rest = list.filter((s) => s.id !== id)
  rest.splice(Math.max(0, Math.min(rest.length, from + by)), 0, list[from]!)
  return rest
}

/** where a piece's text is now */
export function rangeOf(section: Section, piece: string) {
  const i = section.marks.findIndex((m) => m.piece === piece)
  if (i < 0) return undefined
  const from = section.marks[i]!.at
  const to = section.marks.find((m, n) => n > i && m.at > from)?.at ?? section.text.length
  return { from, to: from + section.text.slice(from, to).trimEnd().length }
}

/** the piece a position belongs to */
export const pieceAt = (section: Section, at: number) => section.marks.filter((m) => m.at <= at).at(-1)?.piece ?? section.marks[0]?.piece

/** takes a stretch out, and the empty lines it would leave behind */
export function removal(text: string, from: number, to: number): Edit {
  const before = text.slice(0, from).match(/\n*$/)![0].length
  const after = text.slice(to).match(/^\n*/)![0].length
  if (!before && from > 0) return { from, to, insert: "" }
  if (from - before <= 0) return { from: 0, to: to + after, insert: "" }
  return { from: from - before, to: to + after, insert: to + after >= text.length ? "" : "\n\n" }
}

/* pictures. the text decides: a picture is part of a draft when its Markdown is there */

const IMAGE = (name = "[\\w.-]+") => new RegExp(`!\\[((?:\\\\.|[^\\]\\\\])*)\\]\\(\\./assets/(${name})(?:\\s+"[^"]*")?\\)`, "g")
const exact = (name: string) => name.replace(/[.\\+*?[^\]$(){}=!<>|:-]/g, "\\$&")

export function picturesIn(text: string) {
  const found = new Map<string, { name: string; alt: string; from: number; to: number }>()
  for (const m of text.matchAll(IMAGE())) {
    if (!found.has(m[2])) found.set(m[2], { name: m[2], alt: plain(m[1]), from: m.index, to: m.index + m[0].length })
  }
  for (const { name, alt, from, to } of referenced(text)) if (!found.has(name)) found.set(name, { name, alt: plain(alt), from, to })
  return [...found.values()].sort((a, b) => a.from - b.from)
}

/** pictures written as ![alt][label] (or ![label]), where another line says `[label]: ./assets/name` */
function referenced(text: string) {
  const key = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase()
  const lines = new Map(
    [...text.matchAll(/^ {0,3}\[((?:\\.|[^\]\\\n])+)\]:[ \t]*<?\.\/assets\/([\w.-]+)>?(?:[ \t]+"[^"\n]*")?[ \t]*(?:\n|$)/gm)]
      .map((m) => [key(m[1]), { label: m[1], name: m[2], line: [m.index, m.index + m[0].length] as const }]),
  )
  return [...text.matchAll(/!\[((?:\\.|[^\]\\\n])*)\](?:\[((?:\\.|[^\]\\\n])*)\]|(?![([]))/g)].flatMap((m) => {
    const defined = lines.get(key(m[2] || m[1]))
    return defined ? [{ ...defined, alt: m[1], from: m.index, to: m.index + m[0].length }] : []
  })
}

/** what a draft gets in place of a picture you did not decide on */
export const HELD_NOTE = "**[TODO picture held back, see the original document]**"
export const isHeld = (name: string, doc: Document, work: Work) => Boolean(doc.pictures.find((p) => p.name === name)?.held) && !work.shown.includes(name) && !work.replaced[name]
export const replacePictures = (text: string, replace: (all: string, name: string) => string) => text.replace(IMAGE(), (all, _, name) => replace(all, name))

/** pictures of this section's part of the document that no section shows any more */
export function leftOut(work: Work, section: Section, doc: Document) {
  const of = pieceMap(doc)
  const used = new Set(work.sections.flatMap((s) => picturesIn(s.text).map((p) => p.name)))
  const own = [...section.marks.map((m) => m.piece), section.heading?.piece].flatMap((id) => (id && of.get(id)?.pictures) || [])
  return [...new Set(own)].filter((name) => !used.has(name))
}

export function removePicture(text: string, name: string): Edit | undefined {
  const m = IMAGE(exact(name)).exec(text)
  if (!m) return removeReferenced(text, name)
  const [from, to] = [m.index, m.index + m[0].length]
  const alone = (text[from - 1] ?? "\n") === "\n" && (text[to] ?? "\n") === "\n"
  return alone ? removal(text, from, to) : { from, to, insert: "" }
}

/** the picture and the line that says where it is leave together */
function removeReferenced(text: string, name: string): Edit | undefined {
  const uses = referenced(text).filter((p) => p.name === name)
  if (!uses.length) return undefined
  const cuts = [...uses.map((p) => [p.from, p.to] as const), uses[0].line].sort((a, b) => a[0] - b[0])
  const [from, to] = [cuts[0][0], Math.max(...cuts.map((c) => c[1]))]
  const insert = cuts.map(([, end], i) => text.slice(end, cuts[i + 1]?.[0] ?? end)).join("")
  return { from, to, insert }
}

const altText = (alt: string) => alt.trim().replace(/\s+/g, " ").replace(/[[\]\\]/g, "")
export const imageMarkdown = (name: string, alt: string) => `![${altText(alt)}](./assets/${name})`

export function setAlt(text: string, name: string, alt: string): Edit | undefined {
  const m = IMAGE(exact(name)).exec(text)
  if (m) return { from: m.index + 2, to: m.index + 2 + m[1].length, insert: altText(alt) }
  const use = referenced(text).find((p) => p.name === name)
  return use && { from: use.from, to: use.to, insert: `![${altText(alt)}][${use.label}]` }
}

/** a line in italics right under the picture, the way studio writes captions */
const CAPTION = /^\n\n\*((?:\\.|[^*\n\\])+)\*(?=\n|$)/
export function captionOf(text: string, name: string) {
  const p = picturesIn(text).find((x) => x.name === name)
  const m = p && text.slice(p.to).match(CAPTION)
  return m ? m[1].replace(/\\([!-/:-@[-`{-~])/g, "$1") : ""
}
export function setCaption(text: string, name: string, caption: string): Edit | undefined {
  const p = picturesIn(text).find((x) => x.name === name)
  if (!p) return undefined
  const old = text.slice(p.to).match(CAPTION)?.[0].length ?? 0
  const words = caption.trim().replace(/\s+/g, " ").replace(/([\\*_`[\]<$])/g, "\\$1")
  return { from: p.to, to: p.to + old, insert: words ? `\n\n*${words}*` : "" }
}

/** adds a picture at the end of a section, or where its piece was */
export function addPicture(section: Section, name: string, alt: string, piece?: string): Section {
  const mark = piece ? section.marks.find((m) => m.piece === piece) : undefined
  if (mark && mark.at < section.text.length) {
    const lead = section.text.slice(0, mark.at)
    const insert = `${lead && !lead.endsWith("\n\n") ? "\n\n" : ""}${imageMarkdown(name, alt)}${section.text.startsWith("\n\n", mark.at) ? "" : "\n\n"}`
    return applyEdit(section, { from: mark.at, to: mark.at, insert })
  }
  const lead = section.text.trimEnd() ? `${section.text.trimEnd()}\n\n` : ""
  const marks = section.marks.map((m) => ({ ...m, at: Math.min(m.at, lead.length) }))
  return { ...section, text: lead + imageMarkdown(name, alt), marks: piece && !mark ? [...marks, { piece, at: lead.length }] : marks }
}

/** a picture that ended up in the wrong section goes to the end of the right one */
export function reassignPicture(list: Section[], from: string, to: string, name: string, piece?: string) {
  const source = list[need(list, from)]!
  const target = list[need(list, to)]!
  const edit = removePicture(source.text, name)
  if (!edit || from === to) return list
  const alt = picturesIn(source.text).find((p) => p.name === name)!.alt
  const origin = piece ?? pieceAt(source, picturesIn(source.text).find((p) => p.name === name)!.from)
  return list.map((s) => (s.id === from ? applyEdit(source, edit) : s.id === to ? addPicture(target, name, alt, origin) : s))
}

/* warnings */

export type Warning = { key: string; kind: string; message: string; page?: number; piece?: string; at?: number }

export const KINDS: Record<string, string> = {
  formula: "formula needs review",
  "missing-image": "possible missing image",
  image: "check this picture",
  placement: "placement uncertain",
  code: "code indentation may have changed",
  table: "table formatting uncertain",
  layout: "two-column layout",
  scan: "this page may be a scan",
  text: "check this text",
  personal: "potential personal information",
  decision: "picture waiting for your decision",
  field: "detail to check",
  date: "dates that do not fit",
}

/** the pages a section came from */
export function pagesOf(section: Section, of: Map<string, Piece>, doc: Document) {
  if (doc.pages === null) return undefined
  const pieces = [...section.marks.map((m) => m.piece), section.heading?.piece].flatMap((id) => (id ? (of.get(id) ?? []) : []))
  return pieces.length ? ([Math.min(...pieces.map((p) => p.page)), Math.max(...pieces.map((p) => p.pageEnd))] as [number, number]) : undefined
}

/** what the converter was not sure about, for the text that is still there */
export function warningsOf(section: Section, doc: Document, work: Work, of = pieceMap(doc)): Warning[] {
  const found: Warning[] = []
  for (const { piece: id } of section.marks) {
    const piece = of.get(id)
    const range = piece && rangeOf(section, id)
    if (!range || range.to <= range.from) continue
    // a held picture has a warning of its own, and more to say
    const waiting = piece.pictures.some((name) => isHeld(name, doc, work))
    const own = piece.pictures.length > 0 && piece.pictures.every((name) => work.replaced[name])
    for (const note of piece.notes) {
      if (note.level === "check" && !((waiting || own) && note.kind === "image")) found.push({ key: `${id}|${note.message}`, kind: note.kind, message: note.message, page: doc.pages === null ? undefined : piece.page, piece: id, at: range.from })
    }
  }
  const pages = pagesOf(section, of, doc)
  for (const w of doc.warnings) {
    if (w.level === "check" && w.page !== null && pages && w.page >= pages[0] && w.page <= pages[1]) found.push({ key: `page ${w.page}|${w.message}`, kind: w.kind, message: w.message, page: w.page })
  }
  for (const p of picturesIn(section.text)) {
    if (isHeld(p.name, doc, work)) {
      found.push({ key: `held|${p.name}`, kind: "decision", message: `${p.name} may show something that is covered in the document. until you decide, the draft gets a note in its place`, piece: pieceAt(section, p.from), at: p.from })
    }
  }
  return [...new Map(found.map((w) => [w.key, w])).values()]
}

export const words = (text: string) => text.split(/\s+/).filter(Boolean).length
