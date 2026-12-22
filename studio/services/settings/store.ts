/*
  .studio/settings.json: ignored by git, in no backup, never on the website. This is
  the only code that reads or writes it. What studio does not know in it stays there.

  A file that cannot be read never stops studio and is never written over: studio
  works with the defaults, says so, and you decide on the settings page.
*/
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Conflict, rename, sha256, writeAtomic } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"

export const SETTINGS = ".studio/settings.json"
const EARLIER = ".studio/settings-earlier"
export type Raw = Record<string, unknown>
export const isObject = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value)

export function readSettings(root: string): { data: Raw; hash: string | null; problem?: string } {
  const file = join(root, SETTINGS)
  if (!existsSync(file)) return { data: {}, hash: null }
  const text = readFileSync(file, "utf8")
  const hash = sha256(text)
  try {
    const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ""))
    if (isObject(data)) return { data, hash }
  } catch {}
  return { data: {}, hash, problem: "the settings file is damaged, so studio uses the defaults for now" }
}

const stamp = (now: Date) => now.toISOString().replaceAll(/[:.]/g, "")
const NAME = /^\d{4}-\d\d-\d\dT\d{9}Z-[0-9a-f]{12}\.json$/
/** earlier versions, newest first */
export const earlier = (root: string) => existsSync(join(root, EARLIER)) ? readdirSync(join(root, EARLIER)).filter((n) => NAME.test(n)).sort().reverse() : []

/** `expect` is the hash you read. returns what brings the version before back */
export function changeSettings(root: string, expect: string | null, edit: (data: Raw) => Raw, now: Date) {
  const { data, hash, problem } = readSettings(root)
  if (problem) throw new Invalid(`${problem}. open settings to fix that first`)
  if (hash !== expect) throw new Conflict("the settings changed in another tab or program. nothing was saved")
  requireIgnored(root, [SETTINGS])
  let undo = ""
  if (hash) {
    undo = `${stamp(now)}-${hash.slice(0, 12)}.json`
    writeAtomic(join(root, EARLIER, undo), readFileSync(join(root, SETTINGS)))
  }
  writeAtomic(join(root, SETTINGS), `${JSON.stringify(edit(data), null, 2)}\n`)
  return { hash: readSettings(root).hash, undo }
}

export function earlierSettings(root: string, name: string): Raw {
  if (name === "") return {}
  if (!NAME.test(name) || !earlier(root).includes(name)) throw new Invalid("that version is not there any more")
  return JSON.parse(readFileSync(join(root, EARLIER, name), "utf8")) as Raw
}

/** puts a damaged file aside, and goes on with the last good version or with nothing */
export function repairSettings(root: string, how: "earlier" | "fresh", now: Date) {
  if (!readSettings(root).problem) throw new Invalid("the settings file is fine")
  const [last] = earlier(root)
  if (how === "earlier" && !last) throw new Invalid("there is no earlier version")
  requireIgnored(root, [SETTINGS])
  const next = how === "earlier" ? earlierSettings(root, last) : {}
  const aside = `${EARLIER}/damaged-${stamp(now)}.txt`
  mkdirSync(join(root, EARLIER), { recursive: true })
  rename(join(root, SETTINGS), join(root, aside))
  writeAtomic(join(root, SETTINGS), `${JSON.stringify(next, null, 2)}\n`)
  return { aside }
}
