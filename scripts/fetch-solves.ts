/*
  Asking a platform what you solved. Shared by `bun run activity:sync` and studio:
  no prompts, no files, and nothing is saved here. Whoever calls it decides what
  to keep.

  Only two platforms can be asked at all. Both answer without a login, for the
  public profile you named in the setup.
*/
import type { Entry } from "../src/lib/activity"
import { type Ledger, type Names, parseModules, parseSolves, pwnEntries } from "../src/lib/pwncollege"
import { parseCryptoHack } from "../src/lib/sync"

export const HOUR = 3_600_000
const WEEK = 7 * 24 * HOUR

/** documented in https://cryptohack.org/faq/ */
export const CRYPTOHACK = "https://cryptohack.org/api/user"
/** not documented; see github.com/pwncollege/dojo, site/dojo/api/v1/dojos.py */
export const PWNCOLLEGE = "https://pwn.college/pwncollege_api/v1/dojos"

export type Reply = { url: string; at: number; body: unknown }
export type Ask = {
  base: string
  username: string
  showNames: boolean
  /** ask again even when a young enough reply is there */
  fresh: boolean
  cache: { read(label: string): Reply | null; write(label: string, reply: Reply): void }
  /** between requests, in ms */
  pause?: number
  say?: (text: string) => void
  signal?: AbortSignal
  timeout?: number
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}
export type Fetched = {
  incoming: Entry[]
  notes: string[]
  /** parts that did not answer. what they would have said is unknown, not zero */
  failed: string[]
  /** private bookkeeping, to be written only once the records are accepted */
  ledger?: Ledger
}

/** why a platform did not answer, so a screen can say what to do about it */
export class FetchError extends Error {
  constructor(message: string, readonly kind: "cancelled" | "timeout" | "network" | "status" | "reply", readonly status?: number, readonly retryAfter?: number) {
    super(message)
  }
}

/** reuses a young enough reply, so repeat runs do not hit the site again */
async function download(platform: string, url: string, label: string, ask: Ask, maxAge = HOUR, fresh = ask.fresh) {
  const saved = ask.cache.read(label)
  if (!fresh && saved?.url === url && Date.now() - saved.at < maxAge) {
    ask.say?.(`using the ${label} reply fetched ${Math.round((Date.now() - saved.at) / 60_000)} min ago (--fresh to refetch)`)
    return { body: saved.body, cached: true, keep: () => {} }
  }
  const timeout = AbortSignal.timeout(ask.timeout ?? 30_000)
  const stopped = () => ask.signal?.aborted ? new FetchError("cancelled", "cancelled") : undefined
  let response: Response
  try {
    response = await (ask.fetch ?? fetch)(url, {
      headers: { "User-Agent": "rinverse-activity-sync" },
      signal: ask.signal ? AbortSignal.any([ask.signal, timeout]) : timeout,
    })
  } catch (error) {
    throw stopped() ?? new FetchError(`could not reach ${platform}: ${(error as Error).message}. nothing changed.`, timeout.aborted ? "timeout" : "network")
  }
  if (!response.ok) {
    const detail = await response.json().then((b) => (b as { error?: string }).error, () => undefined)
    throw stopped() ?? new FetchError(`${platform} answered ${response.status}${detail ? ` (${detail})` : ""}. nothing changed.`, "status", response.status, Number(response.headers.get("retry-after")) || undefined)
  }
  const body = await response.json().catch(() => {
    throw stopped() ?? new FetchError(`${platform} did not send json. nothing changed.`, timeout.aborted ? "timeout" : "reply")
  })
  // cached only once it has been understood
  return { body, cached: false, keep: () => ask.cache.write(label, { url, at: Date.now(), body }) }
}

export async function askCryptoHack(ask: Ask): Promise<Fetched> {
  const reply = await download("cryptohack", `${ask.base}/${encodeURIComponent(ask.username)}/`, "cryptohack", ask)
  const incoming = parseCryptoHack(reply.body, ask.username, ask.showNames)
  reply.keep()
  return { incoming, notes: [], failed: [] }
}

export async function askPwnCollege(ask: Ask, dojos: string[], ledger: Ledger, saved: Entry[]): Promise<Fetched> {
  if (!dojos.length) throw new Error("no dojos yet. run: bun run activity:setup pwncollege add <dojo>")

  const get = async (path: string, label: string, maxAge: number, fresh: boolean) => {
    const reply = await download("pwncollege", `${ask.base}/${path}`, label, ask, maxAge, fresh)
    // one request a second is plenty for a personal sync
    if (!reply.cached && ask.pause) await new Promise((resolve) => setTimeout(resolve, ask.pause))
    return reply
  }

  const found: Parameters<typeof pwnEntries>[0] = []
  const notes: string[] = []
  const failed: string[] = []
  let problem: Error | undefined
  for (const dojo of dojos) {
    try {
      const listed = await get(`${dojo}/solves?username=${encodeURIComponent(ask.username)}`, `pwncollege-${dojo}-solves`, HOUR, ask.fresh)
      const solves = parseSolves(listed.body)
      listed.keep()
      let names = {}
      if (solves.length && ask.showNames) {
        const label = `pwncollege-${dojo}-modules`
        let modules = await get(`${dojo}/modules`, label, WEEK, ask.fresh)
        names = parseModules(modules.body)
        // a solve the cached list does not know: ask once more
        if (modules.cached && solves.some((s) => !(`${s.module}/${s.challenge}` in names))) {
          modules = await get(`${dojo}/modules`, label, WEEK, true)
          names = parseModules(modules.body)
        }
        modules.keep()
      }
      ask.say?.(`${dojo}: ${solves.length} solve(s)`)
      found.push({ dojo, solves, names })
    } catch (error) {
      if (ask.signal?.aborted) throw new FetchError("cancelled", "cancelled")
      problem = error as Error
      failed.push(dojo)
      ask.say?.(`${dojo}: ${problem.message}`)
    }
  }
  if (!found.length) throw problem!

  const result = pwnEntries(found, ledger, saved, ask.showNames)
  // per module, to compare with the progress shown on the site
  const moduleOf = new Map<string, string>()
  for (const { solves, names } of found) {
    for (const s of solves) {
      const listed = (names as Names)[`${s.module}/${s.challenge}`]
      if (!moduleOf.has(s.timestamp)) moduleOf.set(s.timestamp, listed?.module ?? s.module)
    }
  }
  const totals = new Map<string, number>()
  for (const module of moduleOf.values()) totals.set(module, (totals.get(module) ?? 0) + 1)
  if (totals.size) notes.push(`by module: ${[...totals].map(([m, n]) => `${m} ${n}`).join(", ")}`)
  if (result.repeats) notes.push(`${result.repeats} listed in more than one dojo, counted once`)
  return { incoming: result.entries, notes, failed, ledger: result.ledger }
}
