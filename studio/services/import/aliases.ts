/*
  The names you go by in write-ups, only to point at sections that may be yours.
  They stay in .studio/settings.json, which git ignores and backups, drafts and the
  website never get.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { writeAtomic } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"

const FILE = ".studio/settings.json"
const settings = (root: string) => (existsSync(join(root, FILE)) ? (JSON.parse(readFileSync(join(root, FILE), "utf8")) as Record<string, unknown>) : {})

export const readAliases = (root: string): string[] => {
  const { aliases } = settings(root)
  return Array.isArray(aliases) ? aliases.filter((a): a is string => typeof a === "string") : []
}

export function saveAliases(root: string, input: unknown) {
  if (!Array.isArray(input) || input.length > 20 || !input.every((a) => typeof a === "string" && a.length <= 80)) throw new Invalid("up to 20 names, each on its own")
  const aliases = [...new Set(input.map((a: string) => a.replace(/\s+/g, " ").trim()).filter(Boolean))]
  if (aliases.some((a) => a.length < 2)) throw new Invalid("one letter is not enough to recognise a name")
  requireIgnored(root, [FILE])
  const { aliases: _, ...rest } = settings(root)
  writeAtomic(join(root, FILE), `${JSON.stringify({ ...rest, ...(aliases.length && { aliases }) }, null, 2)}\n`)
  return aliases
}
