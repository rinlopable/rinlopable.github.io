/*
  Rows of solves: read from pasted text, checked, and compared with what is
  recorded already. No files and no network, so the table on the screen and the
  server that saves it follow the same rules.
*/
import { looksLikeFlag } from "../../../src/lib/activity"
import { categoryNamed, CATEGORY_KEYS } from "../../../src/lib/categories"
import { type CtfSolve, isTime } from "../../../src/lib/ctfd"
import { readDate } from "../import/metadata"

/** one line of the table, as typed */
export type Row = { name: string; category: string; day: string; time: string; points: string; difficulty: string; author: string; tags: string }
export type Column = keyof Row
export const COLUMNS: Column[] = ["name", "category", "day", "time", "points", "difficulty", "author", "tags"]
export const emptyRow = (): Row => ({ name: "", category: "", day: "", time: "", points: "", difficulty: "", author: "", tags: "" })
export const isBlank = (row: Row) => COLUMNS.every((c) => !row[c].trim())

export const HEADERS: [Column, RegExp][] = [
  ["name", /^(challenge|chall|problem|name|title|soal|nama( soal| challenge)?|judul)( name)?$/i],
  ["category", /^(category|kategori|cat|type)$/i],
  ["day", /^(date|day|tanggal|solved?( (on|at|date))?|tanggal solve|hari)$/i],
  ["time", /^(time|jam|waktu|solved? time)$/i],
  ["points", /^(points?|pts|poin|score|skor|value|nilai)$/i],
  ["difficulty", /^(difficulty|level|kesulitan|tingkat kesulitan)$/i],
  ["author", /^((challenge )?(author|setter)|pembuat( soal)?)$/i],
  ["tags", /^tags?$/i],
]

/** one line of csv, with "quoted, values" */
function csv(line: string, by: string) {
  const cells: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') cell += line[++i]
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && !cell.trim()) [quoted, cell] = [true, ""]
    else if (c === by) {
      cells.push(cell)
      cell = ""
    } else cell += c
  }
  return [...cells, cell].map((x) => x.trim())
}

/** what separates the cells: the first of these that is in most of the lines */
function cut(lines: string[]) {
  const most = (test: (line: string) => boolean) => lines.filter(test).length > lines.length / 2
  if (lines.some((l) => l.includes("\t"))) return lines.map((l) => csv(l, "\t"))
  if (most((l) => l.includes("|"))) return lines.filter((l) => !/^[\s|:-]+$/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()))
  if (most((l) => l.includes(";"))) return lines.map((l) => csv(l, ";"))
  if (most((l) => l.includes(",") && csv(l, ",").length > 1)) return lines.map((l) => csv(l, ","))
  if (most((l) => /\S {2,}\S/.test(l))) return lines.map((l) => l.trim().split(/ {2,}/))
  return lines.map((l) => [l.trim()])
}

/** what a column holds, when no header says so. one mistyped cell is a row to correct, not a column to lose */
export function kindOf(cells: string[]): Column | undefined {
  const all = cells.filter(Boolean)
  if (!all.length) return undefined
  const most = (test: (cell: string) => unknown) => all.filter(test).length > all.length / 2
  if (most((c) => /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b/.test(c) || readDate(c).day)) return "day"
  if (most((c) => isTime(c.padStart(5, "0")))) return "time"
  if (most((c) => /^\d+$/.test(c))) return "points"
  if (most((c) => categoryNamed(c))) return "category"
  return undefined
}

/** pasted text as cells under the names of their columns, and what was left out of it */
export function tableOf<C extends string>(text: string, headers: [C, RegExp][], kind: (cells: string[]) => C | undefined): { rows: Partial<Record<C | "name" | "category", string>>[]; ignored: string[] } {
  type Column = C | "name" | "category"
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return { rows: [], ignored: [] }
  const table = cut(lines)
  const width = Math.max(...table.map((r) => r.length))
  const header = table[0].map((cell) => headers.find(([, pattern]) => pattern.test(cell))?.[0])
  const headed = header.filter(Boolean).length > 1 || (width === 1 && header[0] === "name")
  const body = headed ? table.slice(1) : table
  const columns: (Column | undefined)[] = Array.from({ length: width }, (_, i) => (headed ? header[i] : kind(body.map((r) => r[i] ?? ""))))
  if (!headed) {
    // a second date or number is not a second day or score
    columns.forEach((c, i) => { if (c && columns.indexOf(c) < i) columns[i] = undefined })
    if (!columns.includes("name")) columns[columns.indexOf(undefined)] = "name"
    // name, category, date: a category studio does not know is still in that place, for you to correct
    const at = columns.indexOf("name") + 1
    if (!columns.includes("category") && at < width && columns[at] === undefined) columns[at] = "category"
  }
  const rows = body.map((cells) => {
    const row: Partial<Record<Column, string>> = {}
    columns.forEach((c, i) => { if (c && !row[c]) row[c] = cells[i] ?? "" })
    return row
  })
  const ignored = columns.flatMap((c, i) => (c ? [] : [headed ? table[0][i] || `column ${i + 1}` : body.find((r) => r[i])?.[i] ?? ""])).filter(Boolean)
  return { rows, ignored }
}

/** a date with its time in one cell fills both */
export const withTime = <T extends { day: string; time: string }>(row: T): T => {
  const at = readDate(row.day)
  return at.day && at.time && !row.time ? { ...row, time: at.time } : row
}

export function parsePaste(text: string): { rows: Row[]; ignored: string[] } {
  const { rows, ignored } = tableOf(text, HEADERS, kindOf)
  return { rows: rows.map((r) => withTime({ ...emptyRow(), ...r })).filter((r) => !isBlank(r)), ignored }
}

export type Solve = Omit<CtfSolve, "uid" | "writeup">
export type Problems = Partial<Record<Column, string>>

/** a typed row as a solve, and what is wrong with it. `today` is the last day there is */
export function readRow(row: Row, today: string): { solve: Solve; problems: Problems } {
  const problems: Problems = {}
  const name = row.name.trim()
  if (!name) problems.name = "needs a name"
  else if (looksLikeFlag(name)) problems.name = "that looks like a flag"
  else if (name.length > 200) problems.name = "too long"

  const category = categoryNamed(row.category) ?? row.category.trim().toLowerCase()
  if (!category) problems.category = "needs a category"
  else if (!(CATEGORY_KEYS as string[]).includes(category) || category === "notes") problems.category = `“${row.category.trim()}” is not a category here`

  const text = row.day.trim()
  const unknown = !text || /^(u|unknown|\?|-)$/i.test(text)
  const { day, sure } = unknown ? { day: undefined, sure: true } : readDate(text)
  if (!unknown && !day) problems.day = "not a date"
  // 10/25/2026 only works the american way round. say it, do not turn it around
  else if (day && !sure && !readsAs(text, day)) problems.day = "write it as dd/mm/yyyy"
  else if (day && day > today) problems.day = "in the future"

  const time = row.time.trim() && row.time.trim().replace(".", ":").padStart(5, "0")
  if (time && !isTime(time)) problems.time = "like 14:05"
  else if (time && !day) problems.time = "a time needs its date"

  const points = row.points.trim() ? Number(row.points.trim()) : undefined
  if (points !== undefined && !(Number.isFinite(points) && points >= 0)) problems.points = "a number"
  const tags = [...new Set(row.tags.toLowerCase().split(/[,\s]+/).filter(Boolean))]
  if (!tags.every((t) => /^[a-z0-9][a-z0-9.+_-]*$/.test(t))) problems.tags = "letters, numbers and dashes"
  const difficulty = row.difficulty.trim()
  const author = row.author.trim()
  if (difficulty.length > 80) problems.difficulty = "too long"
  if (author.length > 120) problems.author = "too long"
  return {
    solve: { name, category, ...(day && { day }), ...(time && day && { time }), ...(points !== undefined && { points }), ...(difficulty && { difficulty }), ...(author && { author }), ...(tags.length && { tags }) },
    problems,
  }
}
const readsAs = (text: string, day: string) => {
  const m = text.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  return !m || `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` === day
}

export const rowOf = (s: Partial<CtfSolve>): Row => ({
  name: s.name ?? "", category: s.category ?? "", day: s.day?.split("-").reverse().join("/") ?? "", time: s.time ?? "",
  points: s.points === undefined ? "" : String(s.points), difficulty: s.difficulty ?? "", author: s.author ?? "", tags: (s.tags ?? []).join(", "),
})

export const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim()

export type Match<T> = { with: T; kind: "same" | "alike"; why: string }
/**
 * A recorded solve this may be. "same" leaves no doubt, and is skipped unless you
 * say otherwise. "alike" is for you to decide: a name and a category alone prove nothing.
 */
export function matchOf<T extends Solve>(solve: Solve, recorded: T[]): Match<T> | undefined {
  const id = solve.ref !== undefined && recorded.find((s) => s.ref === solve.ref)
  if (id) return { with: id, kind: "same", why: "the same challenge number" }
  const named = recorded.filter((s) => plain(s.name) === plain(solve.name) && (s.ref === undefined || solve.ref === undefined))
  const exact = named.find((s) => s.category === solve.category && s.day && s.day === solve.day)
  if (exact) return { with: exact, kind: "same", why: "same name, category and day" }
  const near = named.find((s) => s.category === solve.category) ?? named[0]
  if (!near) return undefined
  const why = near.category !== solve.category ? `recorded as ${near.category}` : near.day && solve.day ? "recorded on another day" : near.day ? "no date here, so it cannot be told apart" : "recorded without a date"
  return { with: near, kind: "alike", why: `same name, ${why}` }
}
