/*
  The Auto-LaTeX Equations add-on for Google Docs turns latex into pictures, and
  keeps the latex twice: in the link on the picture, and in its alt text. Both
  come through a Word export, and the converter writes them as
  [![alt](./assets/name)](link). This reads them back.

  Nothing is fetched. A link is only text to take apart, and only the addresses
  the add-on writes are believed. What is not certain stays a picture until you
  decide.
*/
import temml from "temml"
import { codeIn } from "./code"
import { applyEdit, type Edit, type Mark } from "./sections"

export type Source = { tex: string; delimiter?: number; custom: boolean }
export type Equation = {
  picture: string
  alt: string
  from: number
  to: number
  /** the markdown it is now */
  original: string
  tex: string
  display: boolean
  status: "recovered" | "review" | "image"
  why?: string
}

const MAX_LINK = 8000
const MAX_TEX = 4000

/* the link the add-on puts on a picture, per renderer. the latex is everything after it */
const RENDERERS = [
  /^https:\/\/saxarona\.github\.io\/mathjax-viewer\/\?input=/,
  /^https?:\/\/(?:www\.)?codecogs\.com\/eqnedit\.php\?latex=/,
  /^https:\/\/latex-staging\.easygenerator\.com\/eqneditor\/editor\.php\?latex=/,
  /^https?:\/\/(?:www\.)?texrendr\.com\/\?eqn=/,
  /^https?:\/\/(?:www\.)?sciweavers\.org\/tex2img\.php\?(?:[^#]*&)?eq=/,
]

export function sourceOf(url: string): Source | undefined {
  if (url.length > MAX_LINK) return
  const base = RENDERERS.map((r) => url.match(r)?.[0]).find(Boolean)
  if (!base) return
  let rest = url.slice(base.length)
  const custom = rest.endsWith("&ale_custom_alt=1")
  if (custom) rest = rest.slice(0, -"&ale_custom_alt=1".length)
  const marked = rest.match(/[#%]([0-3])$/)
  if (marked) rest = rest.slice(0, -2)
  // the add-on's own marks: a new line in the document, and older spellings of + and #
  rest = rest.replace(/%5C%5C%5C%5C%20/gi, "%0A").replace(/\+%2B/gi, "%2B").replace(/\+%23/g, "%23")
  let tex: string
  try {
    tex = decodeURIComponent(rest).replace(/\r\n?/g, "\n").trim()
  } catch {
    return
  }
  return tex ? { tex, ...(marked && { delimiter: Number(marked[1]) }), custom } : undefined
}

const problems = new Map<string, string | undefined>()
/** why this cannot be written between dollars, or does not render. asked often, so remembered */
export function texProblem(tex: string) {
  if (!problems.has(tex)) {
    if (problems.size > 2000) problems.clear()
    problems.set(tex, problemWith(tex))
  }
  return problems.get(tex)
}
function problemWith(tex: string) {
  if (tex.length > MAX_TEX) return "the expression is very long"
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what is looked for
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(tex)) return "the expression has characters that cannot be shown"
  if (/(?<!\\)(?:\\\\)*\$/.test(tex)) return "it has a $ of its own"
  if (/\n[ \t]*\n/.test(tex)) return "it has an empty line in it"
  if (/(?<!\\)%/.test(tex)) return "it has a latex comment in it"
  try {
    temml.renderToString(tex, { throwOnError: true })
  } catch (error) {
    return `it does not render: ${(error as Error).message.split("\n")[0].slice(0, 120)}`
  }
}

const unescaped = (markdown: string) => markdown.replace(/\\([!-/:-@[-`{-~])/g, "$1")
const squeezed = (text: string) => text.replace(/\s+/g, "")
/** words that only latex has. used to ask, never to decide */
const LOOKS_LIKE_TEX = /\\[A-Za-z]{2,}|[\^_]\{|[\w)\]]\^[\w({]/

/** where the parentheses that opened just before `at` close */
function linkEnd(text: string, at: number) {
  let depth = 0
  for (let i = at; i < text.length && i - at <= MAX_LINK; i++) {
    const c = text[i]
    if (c === "\\") i++
    else if (c === "(") depth++
    else if (c === ")") {
      if (!depth--) return i
    } else if (c === "\n") return
  }
}

const IMAGE = /!\[((?:\\.|[^\]\\])*)\]\(\.\/assets\/([\w.-]+)(?:\s+"[^"\n]*")?\)/g

/** the line around a stretch of text */
function around(text: string, from: number, to: number) {
  const start = text.lastIndexOf("\n", from - 1) + 1
  const end = text.indexOf("\n", to)
  return { before: text.slice(start, from), after: text.slice(to, end < 0 ? text.length : end) }
}
const QUOTE = /^[ \t]*(?:>[ \t]?)*[ \t]*$/
const inTable = (before: string) => /^[ \t>]*\|/.test(before)

/** every picture of the text that lives beside it, and what is known about its latex */
export function findEquations(text: string): Equation[] {
  const code = codeIn(text)
  const found: Equation[] = []
  for (const m of text.matchAll(IMAGE)) {
    if (code(m.index)) continue
    let from = m.index
    let to = m.index + m[0].length
    let url = ""
    if (text[from - 1] === "[" && text.startsWith("](", to)) {
      const end = linkEnd(text, to + 2)
      if (end !== undefined) {
        url = text.slice(to + 2, end).trim().replace(/\s+"[^"]*"$/, "").replace(/^<|>$/g, "").replace(/\\([()])/g, "$1")
        from -= 1
        to = end + 1
      }
    }
    const alt = m[1]
    const base = { picture: m[2], alt, from, to, original: text.slice(from, to) }
    const source = url ? sourceOf(url) : undefined
    const { before, after } = around(text, from, to)
    const alone = !inTable(before) && QUOTE.test(before) && !after.trim()
    const display = alone && (source?.delimiter ?? 0) < 2
    if (!source) {
      const guess = unescaped(alt).trim()
      found.push(!url && LOOKS_LIKE_TEX.test(guess)
        ? { ...base, tex: guess, display: alone, status: "review", why: "only the alt text looks like latex. there is no add-on link on it" }
        : { ...base, tex: "", display: alone, status: "image" })
      continue
    }
    const said = [alt, unescaped(alt)].map(squeezed)
    const why = texProblem(source.tex)
      ?? (inTable(before) && source.tex.includes("|") ? "a | inside a table would break the table" : undefined)
      ?? (said[0] && !source.custom && !said.includes(squeezed(source.tex)) ? "the alt text and the link do not say the same thing" : undefined)
    found.push({ ...base, tex: source.tex, display, status: why ? "review" : "recovered", ...(why && { why }) })
  }
  return found
}

/** the math as it is written. the first line goes where the picture was, the rest repeats its quote or indent */
function written(tex: string, display: boolean, prefix: string) {
  return display ? ["$$", ...tex.split("\n"), "$$"].join(`\n${prefix}`) : `$${tex.replace(/\n/g, " ")}$`
}

/** the change that turns one picture into math */
export function toMath(text: string, at: { from: number; to: number }, tex: string, display: boolean): Edit {
  const { from, to } = at
  const { before, after } = around(text, from, to)
  // a block needs the line to itself
  const block = display && !inTable(before) && QUOTE.test(before) && !after.trim()
  let insert = written(tex.trim(), block, before)
  if (!block) {
    if (text[from - 1] === "$") insert = ` ${insert}`
    if (text[to] === "$" || text.startsWith("[![", to)) insert = `${insert} `
  }
  return { from, to, insert }
}

/** what a new import gets: the certain ones written out, everything else as it was */
export function withRecovered<T extends { text: string; marks: Mark[] }>(section: T, skip: (picture: string) => boolean = () => false): T {
  let next = section
  // from the end, so the places before stay where they were
  for (const e of findEquations(section.text).reverse()) {
    if (e.status === "recovered" && !skip(e.picture)) next = applyEdit(next, toMath(next.text, e, e.tex, e.display))
  }
  return next
}

export type Recovered = { original: Equation; piece: string; from: number; to: number }

/** places a written expression stands, not as a part of a longer one */
function places(text: string, needle: string) {
  const found: number[] = []
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    if (text[at - 1] !== "$" && text[at + needle.length] !== "$") found.push(at)
  }
  return found
}

/**
  The formulas of this section that were pictures in the document, found by the
  part they came from. Nothing about it is stored: the converter's own text is
  the record, so a formula you rewrote is simply yours.
*/
export function recoveredIn(section: { text: string; marks: Mark[] }, pieces: { id: string; markdown: string }[]): Recovered[] {
  const of = new Map(pieces.map((p) => [p.id, p]))
  const marks = [...section.marks].sort((a, b) => a.at - b.at)
  return marks.flatMap((mark, i) => {
    const piece = of.get(mark.piece)
    if (!piece) return []
    const start = mark.at
    const range = section.text.slice(start, marks[i + 1]?.at ?? section.text.length)
    const before = findEquations(piece.markdown).filter((e) => e.status !== "image")
    const still = findEquations(range)
    return [...new Set(before.map((e) => e.tex))].flatMap((tex) => {
      const same = before.filter((e) => e.tex === tex)
      // pictures still there and formulas written out, in reading order, are the originals in order
      const lines = tex.split("\n")
      const inline = places(range, `$${lines.join(" ")}$`).map((at) => ({ at, length: lines.join(" ").length + 2 }))
      const blocks = [...range.matchAll(/^([ \t>]*)\$\$$/gm)].flatMap((m) => {
        const needle = written(tex, true, m[1])
        return range.startsWith(needle, m.index + m[1].length) ? [{ at: m.index + m[1].length, length: needle.length }] : []
      })
      const here = [...still.filter((e) => e.tex === tex).map((e) => ({ at: e.from, length: 0 })), ...inline, ...blocks].sort((a, b) => a.at - b.at)
      return here.flatMap((h, n) => (h.length && same[n] ? [{ original: same[n], piece: piece.id, from: start + h.at, to: start + h.at + h.length }] : []))
    }).sort((a, b) => a.from - b.from)
  })
}

export const restoreEdit = (r: Recovered): Edit => ({ from: r.from, to: r.to, insert: r.original.original })
