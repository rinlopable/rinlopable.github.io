/*
  What each of your data files has to look like before anything is worked out from
  it. Valid JSON of the wrong shape is treated like a broken file: it is left alone
  and said, never read as "empty" and written over.

  Only what the code leans on is checked. A field nobody here knows stays.
*/
import { parseEntries } from "./activity"

type Is = (value: unknown, at: string) => string | undefined

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

const text: Is = (v, at) => (typeof v === "string" ? undefined : `${at} should be text`)
const number: Is = (v, at) => (typeof v === "number" ? undefined : `${at} should be a number`)
const optional = (is: Is): Is => (v, at) => (v === undefined ? undefined : is(v, at))
const first = (problems: Iterable<string | undefined>) => {
  for (const p of problems) if (p) return p
}
const list = (is: Is): Is => (v, at) => (Array.isArray(v) ? first(v.map((item, i) => is(item, `${at}[${i}]`))) : `${at} should be a list`)
const named = (is: Is): Is => (v, at) => (isObject(v) ? first(Object.entries(v).map(([k, item]) => is(item, `${at}.${k}`))) : `${at} should be an object`)
const object = (fields: Record<string, Is> = {}): Is => (v, at) =>
  isObject(v) ? first(Object.entries(fields).map(([k, is]) => is(v[k], `${at}.${k}`))) : `${at} should be an object`

const entries: Is = (v) => {
  try {
    parseEntries(v)
  } catch (error) {
    return (error as Error).message
  }
}

const solve = object({ name: text, category: text, day: optional(text) })
const stats = object({ total: number, categories: list(() => undefined), difficulty: list(() => undefined) })

const SHAPES: [RegExp, Is][] = [
  [/^data\/activity\/private\/ctfd\.json$/, list(object({ name: text, solves: list(solve) }))],
  [/^data\/activity\/private\/practice\.json$/, object({
    platforms: optional(named(object({ items: optional(list(solve)) }))),
    about: optional(named(object())),
    backlog: optional(list(object({ uid: text, name: text }))),
  })],
  [/^data\/activity\/private\/[a-z]+-solved\.json$/, list(solve)],
  [/^data\/activity\/private\/accounts\.json$/, named(object())],
  [/^data\/activity\/private\/pwncollege-ledger\.json$/, named(text)],
  [/^data\/activity\/private\/upcoming\.json$/, object({ events: list(object({ id: text, name: text })), done: optional(named(text)) })],
  [/^data\/activity\/[a-z-]+\.json$/, entries],
  [/^data\/solved\/[a-z]+\.json$/, stats],
  [/^data\/competitions\.json$/, list(object({ name: text, total: number, categories: list(() => undefined), solves: list(object()) }))],
  [/^data\/practice\.json$/, list(object({ name: text, total: number, categories: list(() => undefined) }))],
  [/^data\/site\.json$/, object({ timeZone: optional(text), earlier: optional(list(text)) })],
]

/** nothing when the file is fine, or not one of these */
export function shapeProblem(path: string, data: unknown): string | undefined {
  return SHAPES.find(([name]) => name.test(path))?.[1](data, "the file")
}

export const hasShape = (path: string) => SHAPES.some(([name]) => name.test(path))

const CUT = "it is not complete json"

/** the same, from the file as it is on disk */
export function textProblem(path: string, content: string): string | undefined {
  if (!hasShape(path)) return
  let data: unknown
  try {
    data = JSON.parse(content.replace(/^\uFEFF/, ""))
  } catch {
    return CUT
  }
  return shapeProblem(path, data)
}

export const damaged = (path: string, problem: string) =>
  `${path} ${problem === CUT ? "is not complete json" : `is not what studio expects (${problem})`}. the file was left exactly as it is, and nothing was changed. bring back a good copy from backups, or fix it in your editor.`
