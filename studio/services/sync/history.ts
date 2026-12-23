/*
  When you last asked a platform, and what came of it. Kept in .studio/sync.json:
  ignored by git, in no backup, and never on the website. Counts and short words
  only: no replies, no names of challenges, no username and nothing you sign in with.
  Which solves a save was about is read from the private earlier versions when you
  ask for it, and never copied to here.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { setAside, writeAtomic } from "../../server/store"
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
  /** the longer story of an error */
  detail?: string
  /** which versions of the list were before and after a save: the start of a hash, "" for no file */
  versions?: [before: string, after: string]
  /** what else that save touched */
  also?: string[]
}
/** what an account showed when it was last asked: when it answered, and when it last did not */
export type Proof = { ok?: string; failed?: { at: string; error: string } }
export type State = { startup: boolean; platforms: Record<string, { attempt?: string; success?: string; who?: string; proofs?: Record<string, Proof> }>; history: Line[] }
const ACCOUNTS_KEPT = 5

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
  setAside(join(root, FILE), (s) => Array.isArray((s as State | null)?.history) && typeof (s as State).platforms === "object")
  const state = readSync(root)
  edit(state)
  writeAtomic(join(root, FILE), `${JSON.stringify(state, null, 2)}\n`)
}

/** kept per account, by its fingerprint, so one account never vouches for another */
export const prove = (root: string, platform: string, who: string, at: string, error?: string) => change(root, (s) => {
  const mine = (s.platforms[platform] ??= {})
  const proofs = (mine.proofs ??= {})
  const proof = proofs[who] ?? {}
  delete proofs[who]
  proofs[who] = error === undefined ? { ok: at } : { ...proof, failed: { at, error } }
  for (const old of Object.keys(proofs).slice(0, -ACCOUNTS_KEPT)) delete proofs[old]
})

export const setStartup = (root: string, on: boolean) => change(root, (s) => { s.startup = on })

/** one line per check. applying it later changes that line, so a check and its save stay together */
export const record = (root: string, line: Line, who?: string) => change(root, (s) => {
  const at = s.history.findIndex((l) => l.id === line.id)
  if (at < 0) s.history.unshift(line)
  else s.history[at] = line
  s.history.length = Math.min(s.history.length, KEEP)
  const mine = (s.platforms[line.platform] ??= {})
  if (!mine.attempt || line.at > mine.attempt) mine.attempt = line.at
  // up to date with the platform: nothing was new, or what was new is saved
  if ((line.result === "same" || line.result === "applied") && !line.partly) {
    mine.success = line.applied ?? line.at
    if (who) mine.who = who
  }
})
