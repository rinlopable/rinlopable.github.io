/*
  Practice solves as rows of a table: read from pasted text, checked, and compared
  with what is there. No files and no network, so the screen and the server follow
  the same rules. The reading itself is the one competitions use.
*/
import { type Column as CtfColumn, emptyRow as emptyCtf, HEADERS as CTF_HEADERS, kindOf, plain, readRow as readCtf, tableOf, withTime } from "../competitions/rows"

export type Row = { name: string; category: string; difficulty: string; day: string; time: string; url: string; tags: string; notes: string }
export type Column = keyof Row
export const COLUMNS: Column[] = ["name", "category", "difficulty", "day", "time", "url", "tags", "notes"]
export const emptyRow = (): Row => ({ name: "", category: "", difficulty: "", day: "", time: "", url: "", tags: "", notes: "" })
export const isBlank = (row: Row) => COLUMNS.every((c) => !row[c].trim())
export type Problems = Partial<Record<Column, string>>

/** what nobody wrote a category down for */
export const OTHER = "Other"

type Known = { name: string; category: string; difficulty?: string; day?: string; time?: string; url?: string; tags?: string[]; notes?: string }
export type Read = Omit<Known, "notes">

const shared = (c: CtfColumn): c is Exclude<CtfColumn, "points" | "author"> => c !== "points" && c !== "author"
const HEADERS: [Column, RegExp][] = [
  ...CTF_HEADERS.flatMap(([c, pattern]) => (shared(c) ? [[c, pattern] as [Column, RegExp]] : [])),
  ["name", /^(lab|room|machine|box|module|task)( name)?$/i],
  ["category", /^(topic|topik)$/i],
  ["url", /^(url|link|tautan)$/i],
  ["notes", /^(notes?|catatan)$/i],
]
const LEVEL = /^(info|beginner|very easy|easy|medium|intermediate|hard|insane|expert|apprentice|practitioner|mudah|sedang|sulit)$/i

export function parsePractice(text: string): { rows: Row[]; ignored: string[] } {
  const { rows, ignored } = tableOf<Column>(text, HEADERS, (cells) => {
    const all = cells.filter(Boolean)
    const most = (test: RegExp) => all.length > 0 && all.filter((c) => test.test(c)).length > all.length / 2
    if (most(/^https?:\/\//i)) return "url"
    if (most(LEVEL)) return "difficulty"
    const kind = kindOf(cells)
    return kind && shared(kind) ? kind : undefined
  })
  return { rows: rows.map((r) => withTime({ ...emptyRow(), ...r })).filter((r) => !isBlank(r)), ignored }
}

/** an address you can open, and nothing in it that signs somebody in */
export function urlProblem(text: string) {
  if (!text) return undefined
  try {
    const url = new URL(text)
    if (!/^https?:$/.test(url.protocol)) return "a web address, starting with https://"
    if (url.username || url.password || /(^|[?&#])(token|key|session|auth|password|code)=/i.test(url.search + url.hash)) return "this address carries something secret. use the plain one"
    return text.length > 500 ? "too long" : undefined
  } catch {
    return "a web address, starting with https://"
  }
}

/** a typed row as a solve. only a name is needed: what you do not know stays empty */
export function readRow(row: Row, { today, levels, categories }: { today: string; levels?: readonly string[]; categories: string[] }): { item: Read; problems: Problems } {
  const { solve, problems: found } = readCtf({ ...emptyCtf(), name: row.name, category: "misc", day: row.day, time: row.time, tags: row.tags }, today)
  const problems: Problems = { ...(found as Problems) }
  // written the way this platform already has it
  const typed = row.category.trim()
  const category = categories.find((c) => plain(c) === plain(typed)) ?? typed
  if (category.length > 80) problems.category = "too long"
  const level = row.difficulty.trim()
  const difficulty = level && levels ? levels.find((l) => plain(l) === plain(level)) : level
  if (level && !difficulty) problems.difficulty = `one of ${levels!.join(", ").toLowerCase()}, or empty`
  else if (level.length > 80) problems.difficulty = "too long"
  const url = row.url.trim()
  const wrong = urlProblem(url)
  if (wrong) problems.url = wrong
  const { name, day, time, tags } = solve
  return { item: { name, category: category || OTHER, ...(difficulty && { difficulty }), ...(day && { day }), ...(time && { time }), ...(url && { url }), ...(tags && { tags }) }, problems }
}

export const rowOf = (s: Partial<Known>): Row => ({
  name: s.name ?? "", category: s.category ?? "", difficulty: s.difficulty ?? "", day: s.day?.split("-").reverse().join("/") ?? "",
  time: s.time ?? "", url: s.url ?? "", tags: (s.tags ?? []).join(", "), notes: s.notes ?? "",
})

export type Match<T> = { with: T; kind: "same" | "alike"; why: string }
/** "same" is one challenge on one platform. "alike" shares only a name, so you decide */
export function matchOf<T extends { name: string; category?: string; url?: string }>(item: { name: string; category?: string; url?: string }, known: T[]): Match<T> | undefined {
  const link = item.url && known.find((k) => k.url === item.url)
  if (link) return { with: link, kind: "same", why: "the same address" }
  const named = known.filter((k) => plain(k.name) === plain(item.name))
  const given = (c?: string) => (c && c !== OTHER ? plain(c) : "")
  const exact = named.find((k) => given(k.category) === given(item.category))
  if (exact) return { with: exact, kind: "same", why: given(exact.category) ? "same name and category" : "same name" }
  const [near] = named
  return near && { with: near, kind: "alike", why: given(near.category) && given(item.category) ? `same name, listed under ${near.category}` : "same name, and one of them has no category" }
}
