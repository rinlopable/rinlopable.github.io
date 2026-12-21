/*
  pwn.college replies to activity records. Pure functions; the network and the
  files live in scripts/. The formats follow github.com/pwncollege/dojo.
*/
import { createHash } from "node:crypto"
import { dayIn, problemWith, type Entry } from "./activity"

export type Solve = { timestamp: string; module: string; challenge: string }
/** "module/challenge" to the names shown on the site */
export type Names = Record<string, { module: string; challenge: string }>
/** private: solve time to public record id */
export type Ledger = Record<string, string>

/** accepts a dojo id or a pwn.college url; undefined when it is neither */
export function dojoId(input: string) {
  const text = input.trim().replace(/^(https?:\/\/)?(www\.)?pwn\.college\/(dojo\/)?/i, "")
  const [id] = text.split(/[/?#]/)
  return /^[a-z0-9][a-z0-9_~-]{0,127}$/i.test(id) ? id.toLowerCase() : undefined
}

const unexpected = () => new Error("unexpected reply: the pwn.college api may have changed")

export function parseSolves(data: unknown): Solve[] {
  const reply = data as { success?: unknown; solves?: unknown }
  if (reply?.success !== true || !Array.isArray(reply.solves)) throw unexpected()
  return reply.solves.map((item: Record<string, unknown>) => {
    const { timestamp, module_id, challenge_id } = item
    if (typeof timestamp !== "string" || typeof module_id !== "string" || typeof challenge_id !== "string") {
      throw unexpected()
    }
    // without an offset the day could not be converted reliably
    if (!/(Z|[+-]\d\d:\d\d)$/.test(timestamp) || Number.isNaN(Date.parse(timestamp))) throw unexpected()
    return { timestamp, module: module_id, challenge: challenge_id }
  })
}

export function parseModules(data: unknown): Names {
  const reply = data as { success?: unknown; modules?: unknown }
  if (reply?.success !== true || !Array.isArray(reply.modules)) throw unexpected()
  const names: Names = {}
  for (const module of reply.modules) {
    for (const challenge of module.challenges ?? []) {
      names[`${module.id}/${challenge.id}`] = {
        module: String(module.name ?? module.id),
        challenge: String(challenge.name ?? challenge.id),
      }
    }
  }
  return names
}

const CATEGORY: [RegExp, string][] = [
  [/crypto/, "crypto"],
  [/web/, "web"],
  [/revers/, "rev"],
  [/binary|exploitation|shellcod/, "pwn"],
  [/forensic/, "forensics"],
]

const words = (slug: string) => slug.replaceAll(/[-_]+/g, " ")

/**
 * One record per solve. The same solve listed by several dojos carries the same
 * timestamp, so the ledger gives it the same id, today or in a later sync.
 * Ids are made from the challenge, never from the time.
 */
export function pwnEntries(
  dojos: { dojo: string; solves: Solve[]; names: Names }[],
  ledger: Ledger,
  saved: Entry[],
  showNames: boolean,
) {
  const next: Ledger = { ...ledger }
  const records = new Map<string, Entry>()
  const named = new Set<string>()
  const before = new Map(saved.map((e) => [e.id, e.title]))
  let repeats = 0

  for (const { dojo, solves, names } of dojos) {
    for (const { timestamp, module, challenge } of solves) {
      const key = `${module}/${challenge}`
      const id =
        next[timestamp] ?? `pw-${createHash("sha256").update(`${dojo}/${key}`).digest("hex").slice(0, 12)}`
      next[timestamp] = id

      const found = names[key]
      if (records.has(id)) {
        repeats++
        // prefer the listing that knows the real names
        if (named.has(id) || !found) continue
      }
      if (found) named.add(id)

      const title = found
        ? `${found.module}: ${found.challenge}`
        : (before.get(id) ?? `${words(module)}: ${words(challenge)}`)
      const category = CATEGORY.find(([pattern]) => pattern.test(module))?.[1]
      const entry: Entry = {
        id,
        day: records.get(id)?.day ?? dayIn(new Date(timestamp)),
        source: "pwncollege",
        kind: "solve",
        count: 1,
        ...(category ? { category } : {}),
        ...(showNames ? { title } : {}),
        origin: "import",
      }
      // a name that looks like a flag is left out rather than published
      if (problemWith(entry)) delete entry.title
      records.set(id, entry)
    }
  }
  return { entries: [...records.values()], ledger: next, repeats }
}
