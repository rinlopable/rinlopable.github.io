/*
  When you last asked a platform, and what came of it. Kept in .studio/sync.json:
  ignored by git, in no backup, and never on the website. Counts and short words
  only: no replies, no names of challenges, no username and nothing you sign in with.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { writeAtomic } from "../../server/store"
import { requireIgnored } from "../backup"

const FILE = ".studio/sync.json"
const KEEP = 100

/** found: something to look at, not saved. discarded: you looked, and did not want it */
export type Result = "same" | "found" | "applied" | "failed" | "cancelled" | "discarded"
export type Line = {
  id: string
  at: string
  platform: string
  /** which competition, for ctfd */
  event?: string
  by: "you" | "startup"
  result: Result
  /** some of it could not be asked */
  partly?: true
  added?: number
  updated?: number
  before?: number
  after?: number
  /** days that change in the calendar */
  days?: number
  applied?: string
  error?: string
}
export type State = { startup: boolean; platforms: Record<string, { attempt?: string; success?: string }>; history: Line[] }

export function readSync(root: string): State {
  let saved: Partial<State> = {}
  // it is only a memory: a broken one starts over instead of blocking anything
  try {
    if (existsSync(join(root, FILE))) saved = JSON.parse(readFileSync(join(root, FILE), "utf8")) as Partial<State>
  } catch {}
  return { startup: saved.startup === true, platforms: saved.platforms ?? {}, history: Array.isArray(saved.history) ? saved.history : [] }
}
function change(root: string, edit: (state: State) => void) {
  requireIgnored(root, [FILE])
  const state = readSync(root)
  edit(state)
  writeAtomic(join(root, FILE), `${JSON.stringify(state, null, 2)}\n`)
}

export const setStartup = (root: string, on: boolean) => change(root, (s) => { s.startup = on })

/** one line per check. applying it later changes that line, so a check and its save stay together */
export const record = (root: string, line: Line) => change(root, (s) => {
  const at = s.history.findIndex((l) => l.id === line.id)
  if (at < 0) s.history.unshift(line)
  else s.history[at] = line
  s.history.length = Math.min(s.history.length, KEEP)
  const mine = (s.platforms[line.platform] ??= {})
  if (!mine.attempt || line.at > mine.attempt) mine.attempt = line.at
  // up to date with the platform: nothing was new, or what was new is saved
  if ((line.result === "same" || line.result === "applied") && !line.partly) mine.success = line.applied ?? line.at
})
