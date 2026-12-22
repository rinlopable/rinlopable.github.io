/* Where the activity files live, and careful reading and writing of them. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseEntries, type Entry } from "../src/lib/activity"

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
/** public, committed */
export const DATA = process.env.ACTIVITY_DIR ?? join(ROOT, "data/activity")
/** ignored by git: account names and raw replies */
export const PRIVATE = join(DATA, "private")

export const readJson = <T>(path: string, fallback: T): T =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : fallback

export function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  // write beside the file first, so an interrupted run cannot truncate it
  writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(`${path}.tmp`, path)
}

export const readEntries = (file: string) => parseEntries(readJson(join(DATA, file), []))

export const writeEntries = (file: string, entries: Entry[]) =>
  writeJson(join(DATA, file), parseEntries(entries))

/** every public file except the hand-written one */
export const importedFiles = () =>
  existsSync(DATA)
    ? readdirSync(DATA).filter((f) => f.endsWith(".json") && f !== "manual.json")
    : []

export const ACCOUNTS = join(PRIVATE, "accounts.json")

export const PLATFORMS = [
  "cryptohack", "pwncollege", "picoctf", "tryhackme", "htb", "rootme", "portswigger",
] as const
export type Platform = (typeof PLATFORMS)[number]

export type Account = { username: string; enabled: boolean; showNames?: boolean; dojos?: string[]
  /** the account the saved solves came from, when it is not this one */
  recordsOf?: string
}
export type Accounts = Record<Platform, Account>

export function readAccounts(): Accounts {
  const saved = readJson<Partial<Accounts>>(ACCOUNTS, {})
  return Object.fromEntries(
    PLATFORMS.map((p) => [p, { username: "", enabled: false, ...saved[p] }]),
  ) as Accounts
}

/** refuses to store anything private unless git is told to ignore that folder */
export function requireIgnored() {
  const ignore = join(ROOT, ".gitignore")
  const listed =
    existsSync(ignore) &&
    readFileSync(ignore, "utf8").split(/\r?\n/).includes("data/activity/private/")
  if (!listed) {
    throw new Error('add "data/activity/private/" to .gitignore first; nothing was saved')
  }
}
