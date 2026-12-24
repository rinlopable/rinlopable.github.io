/*
  What an imported document says about its own challenges, and which value a field
  ends up with. Only text that names itself counts: "Points: 100", a table column
  called "category", a heading like "Cryptography" above some challenges. Nothing
  is read from the solution, and nothing is guessed: what could mean two things is
  a suggestion, never a value.

  Nothing found here is stored. It follows from the pieces a section is made of,
  so splitting, joining, moving and undoing need no care. Shared with the browser,
  like sections.ts: no files, no network.
*/
import { dayIn } from "../../../src/lib/activity"
import { categoryNamed } from "../../../src/lib/categories"
import { TIME_ZONE, zoneLabel } from "../../../src/lib/time"
import { applyEdit, type Document, type Edit, type Piece, rangeOf, removal, type Section, slugOf, type Warning, withoutNumber, type Work } from "./sections"

/** the details of a draft that can come from somewhere else than your keyboard */
export const FIELDS = ["category", "solved", "solvedTime", "written", "challengeAuthor", "difficulty", "points", "tags", "description"] as const
export type Field = (typeof FIELDS)[number]
export type Value = string | number | string[]

/** what is said once, for every challenge in the document */
export type Defaults = {
  event?: string
  eventName?: string
  stage?: string
  start?: string
  end?: string
  solved?: string
  solvedTime?: string
  written?: string
  /** the time zone the document's own times are in */
  zone?: string
  /** "yes": solved afterwards, from an archive. a new event is then not one you competed in */
  archive?: string
}
export const DEFAULTS = ["event", "eventName", "stage", "start", "end", "solved", "solvedTime", "written", "zone", "archive"] as const

/** what a document's own times can be in. none of these has summer time */
export const ZONES: Record<string, number> = { "Asia/Jakarta": 7, "Asia/Makassar": 8, "Asia/Jayapura": 9, UTC: 0 }
const ZONE_NAMES: Record<string, string> = { wib: "Asia/Jakarta", wita: "Asia/Makassar", wit: "Asia/Jayapura", utc: "UTC", gmt: "UTC" }

type Role = "challengeAuthor" | "writer" | "solver" | "member" | "author"
type Label = Field | Role | "title" | "event" | "stage" | "eventDate" | "date" | "team" | "link"
export type Fact = { field: Label; value: Value | undefined; raw: string; sure: boolean; piece: string; zone?: string; end?: string }

/* labels, English and Indonesian. the longer ones come first where one contains another */
const LABELS: [Label, string][] = [
  ["challengeAuthor", "challenge (?:author|setter|creator|maker)|author challenge|author soal|problem ?setter|probset(?:ter)?|setter|(?:pembuat|penulis) (?:soal|challenge)"],
  ["writer", "write-?up (?:author|by|writer)|author write-?up|writer|penulis(?: write-?up)?|ditulis oleh|written by"],
  ["solver", "solver|solved by|solve by|dikerjakan oleh|diselesaikan oleh|dipecahkan oleh|pemecah|pengerja"],
  ["member", "team members?|members?|anggota(?: tim| kelompok)?"],
  ["team", "team(?: name)?|nama tim|tim"],
  ["author", "authors?|by|oleh|credits?|created by|dibuat oleh|pembuat"],
  ["eventDate", "(?:event|competition|contest) dates?|tanggal (?:lomba|kompetisi|acara|pelaksanaan|event)|waktu pelaksanaan"],
  ["event", "events?(?: name)?|competitions?(?: name)?|contest|kompetisi|lomba|acara|nama (?:event|lomba|kompetisi|acara)|ctf(?: name)?"],
  ["stage", "stage|round|babak|tahap|fase"],
  ["title", "(?:challenge|chall|problem)(?: (?:name|title))?|nama (?:soal|challenge|chall)|judul(?: soal| challenge)?|soal"],
  ["category", "categor(?:y|ies)|kategori(?: soal)?|cat"],
  ["points", "points?|pts|poin|scores?|skor|nilai"],
  ["difficulty", "difficulty|tingkat kesulitan|kesulitan"],
  ["tags", "tags?"],
  ["solved", "solved?(?: (?:on|at|date|time))|solved|tanggal (?:solve|solved|diselesaikan|pengerjaan|penyelesaian)|waktu (?:solve|penyelesaian)|diselesaikan(?: pada)?"],
  ["written", "written(?: (?:on|date))?|date written|write-?up date|tanggal (?:penulisan|ditulis|write-?up)|ditulis(?: pada)?"],
  ["date", "date|tanggal"],
  ["description", "(?:challenge |problem )?description|deskripsi(?: soal| challenge)?"],
  ["link", "(?:challenge|problem|soal) (?:link|url)|(?:link|url) (?:soal|challenge|problem)|(?:official )?reference"],
]
const whole = LABELS.map(([field, words]) => [field, new RegExp(`^(?:${words})$`, "i")] as const)
const labelOf = (text: string) => {
  const words = text.replace(/[*_`:：]+/g, " ").replace(/\s+/g, " ").trim()
  return words ? whole.find(([, pattern]) => pattern.test(words))?.[0] : undefined
}
const ANY = LABELS.map(([, words]) => words).join("|")
/** a label and its colon, at the start of a line or after a gap */
const LABELLED = new RegExp(`(^|[\\s|•·,;(\\[-])((?:${ANY}))\\s*[:：]\\s*`, "gi")

/* values */

const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mar: 3, maret: 3, march: 3, apr: 4, april: 4, mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, agustus: 8, aug: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oktober: 10, oct: 10, october: 10, nov: 11, november: 11, nop: 11, des: 12, desember: 12, dec: 12, december: 12,
}
const MONTH = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|")
const real = (y: number, m: number, d: number) => {
  const text = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
  return y > 1990 && y < 2100 && m >= 1 && m <= 12 && new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === text ? text : undefined
}

/** a date as people write it. `sure` is false when day and month could be the other way around */
export function readDate(text: string): { day?: string; end?: string; time?: string; zone?: string; sure: boolean } {
  const clock = text.match(/(?:^|[\sT,(])([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.][0-5]\d)?\s*(am|pm)?\s*(wib|wita|wit|utc|gmt|z)?\b/i)
  const found: { day?: string; end?: string; sure: boolean } = { sure: true }
  const range = "(?:\\s*(?:-|–|—|s\\/d|sampai|to)\\s*(\\d{1,2}))?"
  let m: RegExpMatchArray | null
  // "30 oktober - 1 november 2026", and "25/10/2026 - 26/10/2026"
  const TO = "\\s*(?:-|–|—|s\\/d|sampai|to)\\s*"
  if ((m = text.match(new RegExp(`\\b(\\d{1,2}) (${MONTH})${TO}(\\d{1,2} (?:${MONTH}) (\\d{4}))\\b`, "i")))) {
    return { day: real(+m[4], MONTHS[m[2].toLowerCase()], +m[1]), end: readDate(m[3]).day, sure: true }
  }
  for (const cut of text.matchAll(new RegExp(TO, "gi"))) {
    const [first, last] = [readDate(text.slice(0, cut.index)), readDate(text.slice(cut.index + cut[0].length))]
    if (first.day && last.day) return { day: first.day, end: last.day, sure: first.sure || last.sure }
  }
  if ((m = text.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/))) found.day = real(+m[1], +m[2], +m[3])
  else if ((m = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/))) {
    found.day = real(+m[3], +m[2], +m[1])
    // 25/10 can only be read one way. 05/10 cannot be told from 10/05, and 10/25 is the american way
    if (!found.day) Object.assign(found, { day: real(+m[3], +m[1], +m[2]), sure: false })
    else if (+m[1] <= 12 && m[1] !== m[2]) found.sure = false
  } else if ((m = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?${range}\\s+(${MONTH})\\.?,?\\s+(\\d{4})\\b`, "i")))) {
    found.day = real(+m[4], MONTHS[m[3].toLowerCase()], +m[1])
    if (m[2]) found.end = real(+m[4], MONTHS[m[3].toLowerCase()], +m[2])
  } else if ((m = text.match(new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${range},?\\s+(\\d{4})\\b`, "i")))) {
    found.day = real(+m[4], MONTHS[m[1].toLowerCase()], +m[2])
    if (m[3]) found.end = real(+m[4], MONTHS[m[1].toLowerCase()], +m[3])
  }
  if (!found.day || !clock) return found
  const hour = clock[3] ? (+clock[1] % 12) + (/pm/i.test(clock[3]) ? 12 : 0) : +clock[1]
  const zone = clock[4] && (ZONE_NAMES[clock[4].toLowerCase()] ?? "UTC")
  return { ...found, time: `${String(hour).padStart(2, "0")}:${clock[2]}`, ...(zone && { zone }) }
}

/** the same moment, as day and time where solves are counted */
export function toSiteZone(day: string, time: string, zone = TIME_ZONE) {
  if (zone === TIME_ZONE || ZONES[zone] === undefined) return { day, time }
  const [h, m] = time.split(":").map(Number)
  const moment = new Date(Date.parse(`${day}T00:00:00Z`) + ((h - ZONES[zone]) * 60 + m) * 60_000)
  return { day: dayIn(moment), time: new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(moment) }
}

const clean = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").replace(/^[\s|•·,;(\[–—-]+|[\s|•·,;(\[–—-]+$/g, "").trim()
const names = (text: string) => text.split(/\s*(?:,|&|\/|;|\band\b|\bdan\b)\s*/i).map((n) => n.replace(/^@/, "").trim()).filter(Boolean)

/** one labelled value as facts. one that cannot be read is kept as it stands, for you to look at */
export function factsOf(field: Label, text: string, piece: string): Fact[] {
  const tidy = clean(text)
  // "(points: 100)" leaves its second half behind
  const raw = /^[^([]*[)\]]$/.test(tidy) ? tidy.slice(0, -1).trim() : tidy
  if (!raw || /^(-|n\/?a|none|tbd|\?+)$/i.test(raw)) return []
  const one = (value: Value | undefined, sure = true, more = {}): Fact[] => [{ field, value, raw, sure: sure && value !== undefined, piece, ...more }]
  switch (field) {
    case "category":
      return one(categoryNamed(raw))
    case "points": {
      const m = raw.match(/^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:\s*(?:pts|points?|poin))?$/i)
      const guess = raw.match(/^\d+/)
      return one(m ? Number(m[1].replace(/[.,]/g, "")) : guess ? Number(guess[0]) : undefined, Boolean(m))
    }
    case "difficulty":
      return raw.length <= 30 ? one(raw.toLowerCase()) : []
    case "tags": {
      const tags = [...new Set(raw.split(/[,;#]|\s+\/\s+/).map(slugOf).filter(Boolean))]
      return tags.length ? one(tags) : []
    }
    case "solved":
    case "written":
    case "date":
    case "eventDate": {
      const at = readDate(raw)
      if (!at.day) return one(undefined)
      const facts = one(at.day, at.sure && field !== "date" && !(at.end && field !== "eventDate"), at.end && { end: at.end })
      if (at.time && field === "solved") facts.push({ field: "solvedTime", value: at.time, raw, sure: at.sure, piece, ...(at.zone && { zone: at.zone }) })
      return facts
    }
    // a public summary and the challenge's own text are not the same thing
    case "description":
      return one(raw, false)
    // "author" alone can be who made the challenge or who wrote this
    case "author":
      return raw.length < 160 ? one(raw, false) : []
    case "challengeAuthor":
    case "writer":
    case "solver":
    case "member":
    case "team":
    case "title":
    case "event":
    case "stage":
      return raw.length < 160 ? one(raw) : []
    default:
      return one(raw)
  }
}

/** "Category: Crypto | Points: 100", also when a pdf lost the line breaks in between */
function labelled(line: string, piece: string): Fact[] {
  const text = line.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, "").replace(/\*\*|__/g, "").replace(/\\$/, "")
  const found = [...text.matchAll(LABELLED)]
  if (!found.length || text.slice(0, found[0].index).trim()) return []
  return found.flatMap((m, i) => {
    const field = labelOf(m[2])
    // a description runs on, whatever words with a colon are in it
    if (i && found.slice(0, i).some((x) => labelOf(x[2]) === "description")) return []
    const stop = field === "description" ? undefined : found[i + 1]?.index
    return field ? factsOf(field, text.slice(m.index + m[0].length, stop), piece) : []
  })
}

const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => clean(c.replace(/<br>/g, " ")))

type Row = { name: string; facts: Fact[] }

/** two columns of label and value, or a header with one challenge per row */
function table(piece: Piece): { facts: Fact[]; rows: Row[] } {
  const lines = piece.markdown.split("\n").filter((l) => l.trim().startsWith("|") && !/^[\s|:-]+$/.test(l)).map(cellsOf)
  const header = lines[0]?.map(labelOf) ?? []
  const title = header.indexOf("title")
  if (title >= 0 && header.filter(Boolean).length >= 2 && lines.length > 1) {
    const rows = lines.slice(1).map((cells) => ({ name: cells[title] ?? "", facts: header.flatMap((field, i) => (field && cells[i] ? factsOf(field, cells[i], piece.id) : [])) }))
    // the info box of a single challenge has the same shape as a list with one row
    return { facts: rows.length === 1 ? rows[0].facts : [], rows: rows.filter((r) => r.name) }
  }
  if (header.filter(Boolean).length >= 2 && header.filter(Boolean).length === header.length && lines.length === 2) {
    return { facts: header.flatMap((field, i) => (field && lines[1][i] ? factsOf(field, lines[1][i], piece.id) : [])), rows: [] }
  }
  return {
    facts: lines.flatMap((cells) => cells.flatMap((cell, i) => {
      const field = i % 2 === 0 && cells[i + 1] ? labelOf(cell) : undefined
      return field ? factsOf(field, cells[i + 1], piece.id) : []
    })),
    rows: [],
  }
}

/** "[Crypto] Paper Boat (100 pts)" */
function heading(piece: Piece): Fact[] {
  const text = withoutNumber(piece.text.replace(/\s+/g, " ").trim())
  const own = labelled(text, piece.id)
  if (own.length) return own
  const facts: Fact[] = []
  let rest = text
  const take = (pattern: RegExp, field: Label, value: (m: RegExpMatchArray) => Value | undefined, sure = true) => {
    const m = rest.match(pattern)
    const v = m ? value(m) : undefined
    if (!m || v === undefined || facts.some((f) => f.field === field)) return
    facts.push({ field, value: v, raw: m[0].trim(), sure, piece: piece.id })
    rest = rest.replace(m[0], " ")
  }
  take(/[[(]?\s*\b(\d+)\s*(?:pts|points?|poin)\b\s*[\])]?/i, "points", (m) => Number(m[1]))
  take(/\[([^\]]{2,40})\]/, "category", (m) => categoryNamed(m[1]))
  take(/\(([^)]{2,40})\)/, "category", (m) => categoryNamed(m[1]))
  take(/^([\w ]{2,30}?)\s*(?:[-–—:|/])\s+(?=\S)/, "category", (m) => categoryNamed(m[1]), false)
  const title = clean(rest)
  if (facts.length && title && title !== text) facts.push({ field: "title", value: title, raw: text, sure: false, piece: piece.id })
  return facts
}

/** where solving starts, metadata ends */
const SOLVING = /\b(solutions?|solusi|solving|penyelesaian|pembahasan|solver|script|exploit(?!ation)|eksploitasi(?! web)|langkah|steps?|analys[ei]s|analisis|walkthrough|flag|poc|proof|code|kode|output|hasil|kesimpulan|conclusion|references|referensi|daftar isi|contents)\b/i
const DESCRIPTION = /^(?:challenge |problem )?(?:description|deskripsi(?: soal| challenge)?)$/i
const NEAR = 8

export type Facts = { byPiece: Map<string, Fact[]>; rows: Row[]; category: Map<string, Fact> }

const known = new WeakMap<Document, Facts>()
/** everything the document says, by the piece that says it */
export function factsIn(doc: Document): Facts {
  const had = known.get(doc)
  if (had) return had
  const byPiece = new Map<string, Fact[]>()
  const rows: Row[] = []
  const category = new Map<string, Fact>()
  // every file speaks for itself, and only about itself
  if (doc.kind === "markdown") {
    for (const piece of doc.pieces) {
      const own = piece.facts ?? []
      const written = piece.text.split("\n").flatMap((line) => labelled(line, piece.id)).filter((f) => !own.some((o) => o.field === f.field))
      byPiece.set(piece.id, [...own, ...written])
    }
    const made = { byPiece, rows, category }
    known.set(doc, made)
    return made
  }
  let left = NEAR
  let describing = false
  let above: { level: number; fact: Fact; flat: boolean } | undefined
  for (const piece of doc.pieces) {
    if (piece.kind === "heading") {
      const title = withoutNumber(clean(piece.text))
      const level = piece.level ?? 2
      describing = DESCRIPTION.test(title)
      left = SOLVING.test(title) ? 0 : NEAR
      const name = categoryNamed(title)
      if (name) above = { level, flat: false, fact: { field: "category", value: name, raw: title, sure: true, piece: piece.id } }
      else {
        // headings all of one size do not say what belongs under what
        if (above && level < above.level) above = undefined
        else if (above && level === above.level) above.flat = true
        if (above) category.set(piece.id, above.flat ? { ...above.fact, sure: false } : above.fact)
        const facts = heading(piece)
        if (facts.length) byPiece.set(piece.id, facts)
      }
      continue
    }
    if (above) category.set(piece.id, above.flat ? { ...above.fact, sure: false } : above.fact)
    if (piece.kind === "table") {
      const read = table(piece)
      rows.push(...read.rows)
      if (left > 0 && read.facts.length) byPiece.set(piece.id, read.facts)
    }
    if (piece.kind === "code" || piece.kind === "formula") left = 0
    if (left <= 0) continue
    left--
    if (!/^(text|list|quote|caption)$/.test(piece.kind)) continue
    const facts = piece.text.split("\n").flatMap((line) => labelled(line, piece.id))
    if (describing && !facts.length && piece.kind !== "caption") {
      facts.push(...factsOf("description", piece.text, piece.id))
      describing = false
    }
    if (facts.length) byPiece.set(piece.id, facts)
  }
  const made = { byPiece, rows, category }
  known.set(doc, made)
  return made
}

const same = (a: Value | undefined, b: Value | undefined) => JSON.stringify(a)?.toLowerCase() === JSON.stringify(b)?.toLowerCase()
const piecesOf = (s: Section) => [...(s.heading?.piece ? [s.heading.piece] : []), ...s.marks.map((m) => m.piece)]

/** "[Crypto] Paper Boat (100 pts)" is called "Paper Boat": the rest of it has its own fields */
export const withoutTags = (work: Work, doc: Document): Work => ({
  ...work,
  sections: work.sections.map((s) => {
    const facts = (s.heading?.piece && factsIn(doc).byPiece.get(s.heading.piece)) || []
    const title = facts.find((f) => f.field === "title")
    return title && facts.some((f) => f.sure && (f.field === "category" || f.field === "points")) ? { ...s, title: String(title.value) } : s
  }),
})

/** everything said about one section, nearest first */
export function saidAbout(section: Section, doc: Document): Fact[] {
  const { byPiece, rows, category } = factsIn(doc)
  const pieces = piecesOf(section)
  const own = pieces.flatMap((p) => byPiece.get(p) ?? [])
  const titles = [section.title, ...(section.heading ? [clean(section.heading.markdown)] : []), ...own.filter((f) => f.field === "title").map((f) => String(f.value))].map((t) => slugOf(withoutNumber(t))).filter(Boolean)
  const listed = rows.filter((r) => titles.includes(slugOf(withoutNumber(r.name))))
  const group = pieces.length ? category.get(pieces[0]) : undefined
  return [...own, ...(listed.length === 1 ? listed[0].facts : []), ...(group ? [group] : [])]
}

export type Option = { value: Value; from: "document" | "solve"; raw?: string; piece?: string }
export type Origin = "edited" | "solve" | "document" | "default" | "none"
export type Resolved = {
  value: Value | undefined
  origin: Origin
  /** the place in the document that says so */
  piece?: string
  /** what is open about it. it goes when you choose, or mark it as seen */
  review?: { key: string; message: string; options: Option[] }
}
export type Details = Record<Field, Resolved>

export type EventChoice = { slug: string; name: string; competition?: string; hasFolder?: boolean; stage?: string; start?: string; end?: string }
export type KnownSolve = { uid: string; event: string; eventSlug: string; name: string; category: string; day?: string; time?: string; points?: number; difficulty?: string; author?: string; tags?: string[]; writeup?: string }

const ofSolve = (s: KnownSolve | undefined): Partial<Record<Field, Value>> =>
  s ? { category: s.category, solved: s.day, solvedTime: s.time, points: s.points, difficulty: s.difficulty, challengeAuthor: s.author, tags: s.tags } : {}

const ORDER: Origin[] = ["edited", "solve", "document", "default", "none"]
const filled = (v: unknown): v is Value => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)
export const shown = (v: Value | undefined) => (Array.isArray(v) ? v.join(", ") : String(v ?? ""))
export const LABEL: Record<Field, string> = { category: "category", solved: "solved date", solvedTime: "solved time", written: "written date", challengeAuthor: "challenge author", difficulty: "difficulty", points: "points", tags: "tags", description: "description" }

/** which value each field has, and why: yours, then your solve record, then the document, then the defaults */
export function detailsOf(section: Section, work: Work, doc: Document, solve?: KnownSolve): Details {
  const said = saidAbout(section, doc)
  const recorded = ofSolve(solve)
  const zoneOf = (fact: Fact | undefined) => fact?.zone ?? work.defaults.zone
  const details = Object.fromEntries(FIELDS.map((field): [Field, Resolved] => {
    const facts = said.filter((f) => f.field === field || (field === "challengeAuthor" && f.field === "author") || (field === "solved" && f.field === "date"))
    const options: Option[] = []
    for (const f of facts) if (filled(f.value) && !options.some((o) => same(o.value, f.value))) options.push({ value: f.value, from: "document", raw: f.raw, piece: f.piece })
    // the label that says exactly this wins over one that only might
    const sure = facts.filter((f) => f.sure && f.field === field)
    const agreed = sure.length > 0 && sure.every((f) => same(f.value, sure[0].value)) ? sure[0] : undefined
    const review = (message: string, list: Option[]) => {
      const key = `field|${section.id}|${field}|${list.map((o) => shown(o.value)).join("|")}`
      return work.checked.includes(key) ? {} : { review: { key, message, options: list } }
    }
    const theirs = filled(recorded[field]) ? recorded[field] : undefined
    const mine = Object.hasOwn(section.meta, field) ? section.meta[field] : undefined

    if (mine !== undefined) {
      const value = filled(mine) ? mine : undefined
      const differs = theirs !== undefined && value !== undefined && !same(theirs, value)
      return [field, { value, origin: "edited", ...(differs && review(`your solve record says ${shown(theirs)}`, [{ value: theirs, from: "solve" }])) }]
    }
    if (theirs !== undefined) {
      const differs = agreed && !same(agreed.value, theirs)
      return [field, { value: theirs, origin: "solve", ...(differs && review(`your solve record says ${shown(theirs)}, the document says ${agreed.raw}`, [{ value: theirs, from: "solve" }, { value: agreed.value!, from: "document", raw: agreed.raw, piece: agreed.piece }])) }]
    }
    if (agreed) return [field, { value: agreed.value, origin: "document", piece: agreed.piece }]
    const fallback = field === "solved" || field === "solvedTime" || field === "written" ? work.defaults[field] : undefined
    const base: Resolved = filled(fallback) ? { value: fallback, origin: "default" } : { value: undefined, origin: "none" }
    if (options.length) {
      const why = sure.length > 1 ? "the document says more than one thing"
        : field === "challengeAuthor" ? "the document says “author”. that can be who made the challenge, or who wrote this"
        : field === "description" ? "the document has a description of the challenge. the public summary can be something else"
        : facts[0].field === "date" ? "the document has a date, but not what it is the date of"
        : "the document may say this. it can be read in more than one way"
      return [field, { ...base, piece: options[0].piece, ...review(why, options) }]
    }
    const unread = facts.find((f) => f.value === undefined)
    if (unread) return [field, { ...base, piece: unread.piece, ...review(`the document says “${unread.raw.slice(0, 80)}”, which studio cannot use as it is`, []) }]
    return [field, base]
  })) as Details

  // a time says nothing without its day, and belongs to the day it was given with
  const { solved, solvedTime } = details
  if (solvedTime.origin !== "edited" && filled(solvedTime.value) && (!filled(solved.value) || ORDER.indexOf(solvedTime.origin) > ORDER.indexOf(solved.origin))) details.solvedTime = { value: undefined, origin: "none" }
  else if (filled(solved.value) && filled(solvedTime.value) && [solved, solvedTime].every((r) => r.origin === "document" || r.origin === "default")) {
    const fact = solvedTime.origin === "document" ? said.find((f) => f.field === "solvedTime" && f.sure) : undefined
    const moved = toSiteZone(String(solved.value), String(solvedTime.value), zoneOf(fact))
    details.solved = { ...solved, value: moved.day }
    details.solvedTime = { ...solvedTime, value: moved.time }
  }
  return details
}

/** details the document or your solve list has something to say about */
export const fieldWarnings = (details: Details): Warning[] =>
  FIELDS.flatMap((f) => {
    const { review, piece } = details[f]
    return review ? [{ key: review.key, kind: "field", message: `${LABEL[f]}: ${review.message}`, piece }] : []
  })

/* dates that do not fit each other. only pointed at: none of them is ever changed for you */

export type Held = { name: string; start?: string; end?: string }
export function oddDates({ name, start, end }: Held, solved?: string): string[] {
  const odd: string[] = []
  const named = [...new Set(name.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g))]
  const held = [...new Set([start, end].filter((d) => d !== undefined).map((d) => d.slice(0, 4)))]
  if (named.length && held.length && !held.some((y) => named.includes(y))) odd.push(`“${name}” has ${named.join(" and ")} in its name, but its dates are in ${held.join(" and ")}`)
  if (!solved) return odd
  if ((start && solved < start) || (end && solved > end)) odd.push(`solved on ${solved}, but the competition was ${start && end ? `${start} to ${end}` : start ? `from ${start}` : `until ${end}`}`)
  else if (named.length && !held.length && !named.includes(solved.slice(0, 4))) odd.push(`solved on ${solved}, but “${name}” has ${named.join(" and ")} in its name`)
  return odd
}

/** is this the event that was given for the whole document? then its dates count for it too */
export const isShared = (event: { slug: string; name: string }, { defaults }: Work) => (defaults.eventName ? slugOf(defaults.eventName) === event.slug || defaults.eventName === event.name : Boolean(event.slug) && defaults.event === event.slug)

export function dateWarnings(section: Section, work: Work, doc: Document, details: Details, event: { slug: string; name: string }, events: EventChoice[]): Warning[] {
  const known = events.find((e) => e.slug === event.slug)
  const shared = isShared(event, work) ? work.defaults : {}
  const [solved, written] = [details.solved.value, details.written.value].map((v) => (typeof v === "string" ? v : undefined))
  const odd = oddDates({ name: event.name, start: known?.start ?? shared.start, end: known?.end ?? shared.end }, solved)
  if (solved && written && written < solved) odd.push(`written on ${written}, before it was solved on ${solved}`)
  const clock = details.solvedTime.origin === "document" && !work.defaults.zone ? saidAbout(section, doc).find((f) => f.field === "solvedTime" && f.sure) : undefined
  if (clock && !clock.zone) odd.push(`the document says “${clock.raw}” without a time zone. it is read as ${zoneLabel()}`)
  return odd.map((message) => ({ key: `date|${section.id}|${message}`, kind: "date", message, piece: details.solved.piece }))
}

/** what you type into a field. empty means "nothing here", also where something would be inherited */
export function withDetail(section: Section, field: string, value: unknown, below: (s: Section) => Details): Section {
  const { [field]: _, ...rest } = section.meta
  const without = { ...section, meta: rest }
  if (filled(value)) return { ...section, meta: { ...rest, [field]: value } }
  return Object.hasOwn(LABEL, field) && filled(below(without)[field as Field].value) ? { ...section, meta: { ...rest, [field]: null } } : without
}

/** a name you typed is the event you already have, when it is the same name */
export const eventCalled = (name: string, events: EventChoice[]) => {
  const slug = slugOf(name)
  return slug ? events.find((e) => slugOf(e.name) === slug || e.slug === slug) : undefined
}

export type ResolvedEvent = { slug: string; name: string; origin: Origin; piece?: string }
export function eventFor(section: Section, work: Work, doc: Document, events: EventChoice[], solve?: KnownSolve): ResolvedEvent {
  const pick = (slug: string | undefined, name: string | undefined, origin: Origin, piece?: string): ResolvedEvent | undefined => {
    if (name?.trim()) {
      const old = eventCalled(name, events)
      return { slug: old?.slug ?? slugOf(name), name: old?.name ?? name.trim(), origin, ...(piece && { piece }) }
    }
    return slug ? { slug, name: events.find((e) => e.slug === slug)?.name ?? "", origin } : undefined
  }
  const said = saidAbout(section, doc).filter((f) => f.field === "event" && f.sure)
  return pick(section.event, section.eventName, "edited")
    ?? pick(solve?.eventSlug, undefined, "solve")
    ?? (said.length && said.every((f) => same(f.value, said[0].value)) ? pick(undefined, String(said[0].value), "document", said[0].piece) : undefined)
    ?? pick(work.defaults.event, work.defaults.eventName, "default")
    ?? { slug: "", name: "", origin: "none" }
}

/** the details as a draft gets them */
export const valuesOf = (section: Section, details: Details): Record<string, unknown> => ({
  ...Object.fromEntries(FIELDS.flatMap((f) => (filled(details[f].value) ? [[f, details[f].value]] : []))),
  ...Object.fromEntries(["cover", "coverAlt", "also"].flatMap((f) => (filled(section.meta[f]) ? [[f, section.meta[f]]] : []))),
})

/* people. private: shown to you, and never put in a draft by themselves */

export const ROLES: Record<Role, string> = { challengeAuthor: "made the challenge", writer: "wrote the write-up", solver: "solved it", member: "team member", author: "“author”, not clear of what" }
export type Person = { name: string; role: Role; piece: string }

export function peopleIn(section: Section, doc: Document): Person[] {
  const found: Person[] = []
  for (const f of saidAbout(section, doc)) {
    if (!Object.hasOwn(ROLES, f.field)) continue
    for (const name of names(f.raw)) if (!found.some((p) => p.name === name && p.role === f.field)) found.push({ name, role: f.field as Role, piece: f.piece })
  }
  return found
}

/** names that are nobody else's business: who wrote, solved, or was in the team */
export const privatePeople = (doc: Document) =>
  [...new Set([...factsIn(doc).byPiece.values()].flat().filter((f) => f.field === "writer" || f.field === "solver" || f.field === "member" || f.field === "team").flatMap((f) => names(f.raw)))]

const words = (text: string) => ` ${text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `
/** does one of your own names stand next to this section? a suggestion, never a choice */
export function likelyYours(section: Section, doc: Document, aliases: string[]) {
  const mine = aliases.map(words).filter((a) => a.trim().length > 1)
  const people = peopleIn(section, doc)
  // having made a challenge is not having solved it
  const you = people.filter((p) => p.role !== "challengeAuthor" && p.role !== "member" && mine.some((a) => words(p.name).includes(a)))
  const others = people.filter((p) => !you.includes(p) && p.role !== "challengeAuthor" && p.role !== "member")
  return { likely: you.length > 0, you, others }
}

/** is this one of the names you go by? it only ever makes a suggestion */
export const isAlias = (name: string, aliases: string[]) => aliases.map(words).some((a) => a.trim().length > 1 && words(name).includes(a))

/* lines like "Points: 100" that a draft would now say twice, and lines that name people */

const PRIVATE: string[] = ["writer", "solver", "member", "team"]
export type Leftover = {
  key: string
  from: number
  to: number
  text: string
  /** what of it is in the details already */
  moved: string[]
  /** names someone who is nobody else's business */
  people: string[]
  /** what is in no field, so it would be gone */
  extra: string[]
}

/** a table that is only labels and their values */
const onlyFacts = (markdown: string) => {
  const lines = markdown.split("\n").filter((l) => l.trim().startsWith("|") && !/^[\s|:-]+$/.test(l)).map(cellsOf)
  const labels = (cells: string[]) => cells.length > 0 && cells.every((c) => labelOf(c))
  return lines.length > 0 && ((lines.length === 2 && labels(lines[0])) || lines.every((cells) => cells.length % 2 === 0 && labels(cells.filter((_, i) => i % 2 === 0))))
}

/**
 * Whole lines of the text that consist of labels and values. A sentence is never one
 * of these, and nothing is taken out here: that is for you to say, line by line.
 */
export function leftovers(section: Section, work: Work, doc: Document, details: Details, event: { slug: string; name: string }): Leftover[] {
  const { byPiece } = factsIn(doc)
  const found: Leftover[] = []
  const short = (f: Fact) => f.raw.length <= 80 && !/[.!?]\s+\S/.test(f.raw)
  const isMoved = (f: Fact) => {
    if (f.field === "title") return slugOf(String(f.value)) === slugOf(section.title)
    if (f.field === "event") return slugOf(String(f.value)) === event.slug || f.value === event.name
    if (f.field === "stage") return same(f.value, work.defaults.stage)
    if (f.field === "eventDate") return f.value === work.defaults.start
    if (f.field === "solved" || f.field === "solvedTime" || f.field === "written") return same(details[f.field].value, f.value) || details[f.field].origin === "document"
    const field = f.field === "author" ? "challengeAuthor" : f.field
    return Object.hasOwn(LABEL, field) && filled(f.value) && (f.sure || f.field === "author") && same(details[field as Field].value, f.value)
  }
  const look = (facts: Fact[], from: number, to: number) => {
    if (!facts.length || !facts.every(short) || facts.some((f) => f.field === "description")) return
    const text = section.text.slice(from, to)
    const people = facts.filter((f) => PRIVATE.includes(f.field) || (f.field === "author" && !isMoved(f)))
    const moved = facts.filter((f) => !people.includes(f) && isMoved(f))
    if (!people.length && !moved.length) return
    const says = (f: Fact) => LABEL[f.field as Field] ?? (f.field === "eventDate" ? "event date" : f.field)
    found.push({
      key: `twice|${section.id}|${text}`, from, to, text,
      moved: [...new Set(moved.map(says))],
      people: people.map((f) => `${f.raw} (${ROLES[f.field as Role] ?? "team"})`),
      extra: [...new Set(facts.filter((f) => !people.includes(f) && !moved.includes(f)).map(says))],
    })
  }
  for (const id of new Set(section.marks.map((m) => m.piece))) {
    const range = byPiece.has(id) && rangeOf(section, id)
    if (!range || range.to <= range.from) continue
    const text = section.text.slice(range.from, range.to)
    const kind = doc.pieces.find((p) => p.id === id)?.kind
    if (kind === "heading" || kind === "code") continue
    if (kind === "table") {
      if (onlyFacts(text)) look(table({ id, markdown: text } as Piece).facts, range.from, range.to)
      continue
    }
    let at = range.from
    for (const line of text.split("\n")) {
      look(labelled(line, id), at, at + line.length)
      at += line.length + 1
    }
  }
  return found.filter((f) => !work.checked.includes(f.key))
}

/** takes whole lines out, and leaves the ones around them as they were */
export function withoutLines<T extends { text: string; marks: Section["marks"] }>(section: T, spots: { from: number; to: number }[]): T {
  const runs: { from: number; to: number }[] = []
  for (const { from, to } of [...spots].sort((a, b) => a.from - b.from)) {
    const last = runs.at(-1)
    if (last && section.text.slice(last.to, from) === "\n") last.to = to
    else runs.push({ from, to })
  }
  const edit = (text: string, from: number, to: number): Edit => {
    const above = from > 0 && text[from - 1] === "\n" && from > 1 && text[from - 2] !== "\n"
    const below = text[to] === "\n" && to + 1 < text.length && text[to + 1] !== "\n"
    if (!above && !below) return removal(text, from, to)
    if (below) return { from, to: to + 1, insert: "" }
    // the line above is the last one now, so its line break means nothing any more
    const tail = text.slice(0, from - 1).match(/(?<!\\)\\$| {2,}$/)?.[0].length ?? 0
    return { from: from - 1 - tail, to, insert: "" }
  }
  return runs.reverse().reduce((s, { from, to }) => applyEdit(s, edit(s.text, from, to)), section)
}

/** lines that say who wrote, solved or was in the team, in any article */
export const peopleLines = (text: string) =>
  text.split("\n").flatMap((line, i) => labelled(line, "").filter((f) => PRIVATE.includes(f.field) && f.raw.length <= 80).map((f) => ({ line: i + 1, name: f.raw, role: ROLES[f.field as Role] ?? "team name" })))

/* the first step: what is the same for the whole document */

export type Suggestion = { value: string; why: string; piece?: string }
export type Suggested = Partial<Record<(typeof DEFAULTS)[number], Suggestion>> & { dates: { value: string; raw: string; piece: string; sure: boolean }[]; similar: EventChoice[] }

const STAGE = /\b(penyisihan|kualifikasi|qualifiers?|qualification|quals?|preliminary|semi-?finals?|grand final|finals?|elimination|warm-?up)\b/i

/** what the document says about the whole of itself. a suggestion to look at, never saved by itself */
export function suggest(doc: Document, events: EventChoice[], fileName: string): Suggested {
  const { byPiece } = factsIn(doc)
  const out: Suggested = { dates: [], similar: [] }
  // before the first challenge. a heading with something to solve under it ends the introduction
  const first = doc.sections.find((s) => s.looks === "section" && !/write-?up|laporan/i.test(s.title))
  const until = first ? doc.pieces.findIndex((p) => p.id === first.pieces[0]) : doc.pieces.length
  const intro = doc.pieces.slice(0, until < 0 ? 0 : until)
  const said = intro.flatMap((p) => byPiece.get(p.id) ?? [])
  const get = (field: Label) => {
    const all = said.filter((f) => f.field === field)
    return all.length && all.every((f) => same(f.value, all[0].value)) ? all[0] : undefined
  }

  const event = get("event")
  const named = event && eventCalled(String(event.value), events)
  const places = [...intro.map((p) => ({ text: p.text, piece: p.id as string | undefined, where: "the start of the document" })), ...doc.ignored.map((i) => ({ text: i.text, piece: undefined, where: "a line on every page" })), { text: fileName.replace(/\.\w+$/, ""), piece: undefined, where: "the file name" }]
  const mentioned = (e: EventChoice) => places.find((p) => words(p.text).includes(words(e.name)))
  const found = events.filter((e) => words(e.name).trim().length > 3 && mentioned(e))
  // "demo ctf" is also in "demo ctf 2026": the longer name says more
  const best = found.filter((e) => !found.some((o) => o !== e && words(o.name).includes(words(e.name))))
  if (named) out.event = { value: named.slug, why: `the document says “${event!.raw}”`, piece: event!.piece }
  else if (event) out.eventName = { value: String(event.value), why: `the document says “${event.raw}”`, piece: event.piece }
  else if (best.length === 1) {
    const at = mentioned(best[0])!
    out.event = { value: best[0].slug, why: `its name is in ${at.where}`, piece: at.piece }
  } else {
    const cover = intro.find((p) => /\bctf\b/i.test(p.text) && p.text.length < 120)
    const name = cover && clean(cover.text.split("\n").find((l) => /\bctf\b/i.test(l))!).replace(/\b(official\s+)?write-?ups?\b\s*(ctf(?=\s+\S*ctf))?/gi, "").replace(/^[\s:–—-]+|[\s:–—-]+$/g, "").trim()
    if (name && name.length > 3) out.eventName = { value: name, why: "a line at the start of the document", piece: cover.id }
  }
  if (!out.event) {
    const near = words(out.eventName?.value ?? "")
    out.similar = near.trim() ? events.filter((e) => words(e.name).trim() && (near.includes(words(e.name)) || words(e.name).includes(near))) : best
  }

  const stage = get("stage")
  const from = stage ? undefined : places.find((p) => STAGE.test(p.text) && p.text.length < 160)
  if (stage) out.stage = { value: String(stage.value), why: `the document says “${stage.raw}”`, piece: stage.piece }
  else if (from) out.stage = { value: from.text.match(STAGE)![0].toLowerCase(), why: `a word in ${from.where}`, piece: from.piece }

  const during = get("eventDate")
  if (during?.sure) {
    out.start = { value: String(during.value), why: `the document says “${during.raw}”`, piece: during.piece }
    if (during.end) out.end = { value: during.end, why: out.start.why, piece: during.piece }
  }
  for (const field of ["solved", "solvedTime", "written"] as const) {
    const fact = get(field)
    if (fact?.sure) out[field] = { value: String(fact.value), why: `the document says “${fact.raw}”`, piece: fact.piece }
  }
  const zone = get("solvedTime")?.zone
  if (zone) out.zone = { value: zone, why: "written next to the time" }
  // a date without a label is shown, and you say what it is
  const labels = new Set([during, get("solved"), get("written")].map((f) => f?.piece))
  for (const p of intro) {
    if (p.kind === "code" || labels.has(p.id)) continue
    for (const line of p.text.split("\n")) {
      const at = readDate(line)
      if (at.day && !out.dates.some((d) => d.value === at.day)) out.dates.push({ value: at.day, raw: clean(line).slice(0, 80), piece: p.id, sure: at.sure })
    }
  }
  return out
}
