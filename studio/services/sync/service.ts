/*
  Asking the platforms, one check at a time each. A check only collects what a
  platform says, in memory. It is compared with your records whenever you look at
  it, and written only by `apply`, the same careful way as every other practice
  change: backup, earlier version, journal, and back to before if anything fails.
*/
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { type Ask, askCryptoHack, askPwnCollege, CRYPTOHACK, type Fetched, FetchError, PWNCOLLEGE, type Reply } from "../../../scripts/fetch-solves"
import { Conflict } from "../../server/store"
import { Invalid } from "../backup"
import { MANUAL, OWN, readFile, SYNCED, type Synced, syncedPath } from "../practice/files"
import { distinct, lastSync, readSynced, write } from "../practice/service"
import { type Account, accountInput, ACCOUNTS } from "../settings/connections"
import { accountMark, isMixed, askedAs } from "../../../src/lib/sync"
import { changesOf } from "./changes"
import { type Line, readSync, record, setStartup, prove } from "./history"
import { explain, type Get, onlyTo, Told } from "./net"
import { type Choices, type Found, LEDGER, planSync } from "./plan"
import { FACTS, nameOf } from "./platforms"

type Check = {
  id: string
  platform: Synced
  /** whose solves were asked for */
  who: string
  by: Line["by"]
  at: Date
  state: "asking" | "ready" | "same" | "failed" | "cancelled" | "applied"
  /** what is being asked right now */
  step?: string
  error?: string
  detail?: string
  /** questions that need you before anything can be saved */
  open?: number
  found?: Found
  line: Line
  stop: AbortController
}
/** only tests give these: another address, another clock */
export type Net = { get?: Get; bases?: Partial<Record<Synced | "ctftime", string>>; pause?: number; timeout?: number; local?: boolean; idle?: number }

/** an old answer is asked for again before it is saved */
const FRESH_MS = 60 * 60_000
/** the check when studio opens is not repeated sooner than this */
const REST_MS = 6 * 60 * 60_000
const BASES: Record<Synced, string> = { cryptohack: CRYPTOHACK, pwncollege: PWNCOLLEGE }

export function createSync(root: string, backupDir: string, now: () => Date, net: Net = {}) {
  const checks = new Map<Synced, Check>()
  /** lists of challenge names hardly change, so they are asked once per start */
  const kept = new Map<string, Reply>()

  const accountOf = (p: Synced) => readFile<Record<string, Account>>(root, ACCOUNTS, {})[p] ?? {}
  /** why this platform cannot be asked, if so */
  const unready = (p: Synced) => {
    const account = accountOf(p)
    if (isMixed(account)) return "your saved solves belong to another account, so nothing is mixed in. see settings, connections"
    if (!account.username || !account.enabled) return "not set up yet. do that under settings, connections"
    if (p === "pwncollege" && !account.dojos?.length) return "no dojos to look at yet. add them under settings, connections"
  }
  const must = (id: unknown): Synced => {
    if (!SYNCED.includes(id as Synced)) throw new Invalid("that platform cannot be synced")
    return id as Synced
  }
  const note = (check: Check, more: Partial<Line>) => record(root, (check.line = { ...check.line, ...more }), check.who)
  const asked = (platform: Synced, { username = "", dojos = [] }: Account) => askedAs(username, platform === "pwncollege" ? dojos : [])

  async function ask(check: Pick<Check, "platform" | "stop" | "step">, account: Account): Promise<Fetched> {
    const { platform } = check
    const { username = "", showNames, dojos = [] } = account
    const base = net.bases?.[platform] ?? BASES[platform]
    const file = (label: string) => join(root, "data/activity/private/raw", `${label}.json`)
    const options: Ask = {
      base, username, showNames: showNames !== false, fresh: false, pause: net.pause ?? 1000, timeout: net.timeout, signal: check.stop.signal,
      fetch: onlyTo(new URL(base).origin, 3, net.get),
      say: (text) => { check.step = text },
      cache: {
        // your solves are always asked for. names may come from here, or from what the terminal kept
        read: (label) => {
          if (!label.endsWith("-modules")) return null
          try {
            return kept.get(label) ?? (existsSync(file(label)) ? (JSON.parse(readFileSync(file(label), "utf8")) as Reply) : null)
          } catch {
            return null
          }
        },
        write: (label, reply) => { if (label.endsWith("-modules")) kept.set(label, reply) },
      },
    }
    return platform === "cryptohack" ? askCryptoHack(options) : askPwnCollege(options, dojos, readFile(root, LEDGER, {}), readSynced(root)[platform])
  }

  async function run(check: Check) {
    const { platform } = check
    const account = accountOf(platform)
    const saved = distinct(readSynced(root)[platform]).length
    try {
      const { incoming, failed, ledger } = await ask(check, account)
      if (check.stop.signal.aborted) throw new FetchError("cancelled", "cancelled")
      // an empty answer is no proof of zero solves
      if (!incoming.length && saved) throw new Told("sent an empty list", `you have ${saved} saved. an empty answer is not a zero, so it is not used.`)
      if (!incoming.length && failed.length) throw new Told("did not answer", `asked for: ${failed.join(", ")}`)
      prove(root, platform, asked(platform, account), now().toISOString())
      const found = { platform, incoming, failed, ledger }
      const { preview, empty } = planSync(root, found, {}, now())
      check.found = found
      check.state = empty && !preview.questions.length ? "same" : "ready"
      check.open = preview.questions.filter((q) => q.must && !q.answer).length
      note(check, {
        // only things you may want to look at, like a solve that is not listed there any more, are not news
        result: empty && !preview.errors.length ? "same" : "found", ...(failed.length > 0 && { partly: true }),
        added: preview.added.length, updated: preview.changed.length, before: preview.counts.before, after: preview.counts.after, days: preview.days.length,
      })
    } catch (error) {
      const cancelled = check.stop.signal.aborted
      check.state = cancelled ? "cancelled" : "failed"
      const told = cancelled ? {} : explain(error, [account.username ?? ""])
      Object.assign(check, told)
      try {
        if (!cancelled) prove(root, platform, asked(platform, account), now().toISOString(), (told as { error?: string }).error ?? "did not answer")
        note(check, { result: cancelled ? "cancelled" : "failed", ...told })
      } catch {}
    }
    check.step = undefined
  }

  /** starts asking, and does not wait. each platform on its own: one failing stops no other */
  function start(platforms: unknown, by: Line["by"]) {
    if (!Array.isArray(platforms) || !platforms.length) throw new Invalid("choose a platform")
    const wanted = [...new Set(platforms.map(must))]
    for (const p of wanted) {
      const why = unready(p)
      if (why && wanted.length === 1) throw new Invalid(`${nameOf(p)}: ${why}`)
      if (why || checks.get(p)?.state === "asking") continue
      const id = randomBytes(9).toString("base64url")
      const at = now()
      const check: Check = { id, platform: p, who: accountMark(accountOf(p).username ?? ""), by, at, state: "asking", stop: new AbortController(), line: { id, at: at.toISOString(), platform: p, by, result: "failed" } }
      checks.set(p, check)
      void run(check)
    }
  }

  /** the check you are looking at, as long as it is still the one that counts */
  function current(platform: unknown, id: unknown) {
    const check = checks.get(must(platform))
    if (!check || check.id !== id) throw new Conflict("there is a newer check. look at that one")
    if (check.state === "applied") throw new Conflict("this one is saved already")
    if (check.who !== accountMark(accountOf(check.platform).username ?? "") || isMixed(accountOf(check.platform))) throw new Conflict("the username changed since this check, so it is not used. check again")
    if (!check.found) throw new Conflict("there is nothing to look at in this check")
    if (now().getTime() - check.at.getTime() > FRESH_MS) throw new Conflict("this check is more than an hour old. check again first")
    return check as Check & { found: Found }
  }
  const answers = (choices: unknown) => (typeof choices === "object" && choices !== null ? choices : {}) as Choices

  let testing = false
  return {
    start,
    /** does this username answer? one look, with what you typed. nothing is saved, not even that you asked */
    async test(input: Record<string, unknown>) {
      const platform = must(input.platform)
      const { username, dojos } = accountInput(platform, input)
      if (platform === "pwncollege" && !dojos.length) throw new Invalid("add a dojo first: pwn.college is asked per dojo")
      if (testing || checks.get(platform)?.state === "asking") throw new Conflict("it is being asked right now. wait for that")
      testing = true
      try {
        // without names it is the fewest requests
        const { incoming, failed } = await ask({ platform, stop: new AbortController() }, { username, dojos, showNames: false })
        // the same rule as a check: an empty answer is no proof
        if (!incoming.length && failed.length) throw new Told("did not answer", `asked for: ${failed.join(", ")}`)
        prove(root, platform, asked(platform, { username, dojos }), now().toISOString())
        return { ok: true, solves: distinct(incoming).length, failed }
      } catch (error) {
        const told = explain(error, [username])
        prove(root, platform, asked(platform, { username, dojos }), now().toISOString(), told.error)
        return { ok: false, ...told }
      } finally {
        testing = false
      }
    },
    cancel(platform: unknown) {
      const check = checks.get(must(platform))
      if (check?.state !== "asking") return
      check.stop.abort()
      check.state = "cancelled"
    },
    /** you looked, and do not want it now. the next check finds it again */
    discard(platform: unknown, id: unknown) {
      const check = current(platform, id)
      if (check.line.result === "found") note(check, { result: "discarded" })
      checks.delete(check.platform)
    },
    plan(platform: unknown, id: unknown, choices: unknown) {
      const { preview, token, empty } = planSync(root, current(platform, id).found, answers(choices), now())
      return { preview, token, empty }
    },
    apply(platform: unknown, id: unknown, choices: unknown, token: string) {
      const check = current(platform, id)
      let done: ReturnType<typeof planSync> | undefined
      try {
        const result = write({ root, backupDir, now: now() }, "sync", token, () => (done = planSync(root, check.found, answers(choices), now())))
        const { preview, files } = done!
        const list = files.find((f) => f.path === syncedPath(check.platform))
        const also = [files.some((f) => f.path === OWN) && "your notes or backlog", files.some((f) => f.path === MANUAL) && "what you logged by hand", files.some((f) => f.path.startsWith("drafts/")) && "the link in a draft"].filter((x) => x !== false)
        check.state = "applied"
        note(check, { result: "applied", applied: now().toISOString(), added: preview.added.length, updated: preview.changed.length, before: preview.counts.before, after: preview.counts.after, days: preview.days.length,
          ...(list && { versions: [(list.before ?? "").slice(0, 12), (list.after ?? "").slice(0, 12)] as [string, string] }), ...(also.length > 0 && { also }),
        })
        return result
      } catch (error) {
        // a question or a newer version is no failure. a write that broke is, and it was put back
        if (!(error instanceof Conflict || error instanceof Invalid)) note(check, { result: "failed", error: "could not be saved", detail: "writing the files did not work. everything was put back." })
        throw error
      }
    },
    /** what one earlier save was about */
    changes(id: unknown) {
      const line = readSync(root).history.find((l) => l.id === id)
      if (!line) throw new Invalid("that entry is not there any more")
      return changesOf(root, line)
    },
    setStartup: (on: boolean) => setStartup(root, on),
    /** studio was opened. only when you asked for it, and not again and again */
    opened() {
      const { startup, platforms } = readSync(root)
      const due = startup ? SYNCED.filter((p) => !unready(p) && !checks.has(p) && now().getTime() - Date.parse(platforms[p]?.attempt ?? "2000-01-01") > REST_MS) : []
      if (due.length) start(due, "startup")
      return { checking: due }
    },
    view() {
      const { startup, platforms, history: lines } = readSync(root)
      // which versions belong to a save stays here. the page only needs to know that there are some
      const history = lines.map(({ versions, ...l }) => ({ ...l, ...(versions && { more: true }) }))
      const synced = readSynced(root)
      return {
        startup,
        history,
        facts: FACTS,
        platforms: SYNCED.map((p) => {
          const check = checks.get(p)
          const { result, added, updated, before, after, partly } = check?.line ?? {}
          return {
            id: p,
            name: nameOf(p),
            saved: distinct(synced[p]).length,
            problem: unready(p),
            attempt: platforms[p]?.attempt,
            // what was up to date for the username before says nothing about this one
            success: platforms[p]?.who && platforms[p].who !== accountMark(accountOf(p).username ?? "") ? undefined : lastSync(root, p),
            check: check && { id: check.id, state: check.state, at: check.at.toISOString(), step: check.step, error: check.error, detail: check.detail, open: check.open, result, added, updated, before, after, partly },
          }
        }),
      }
    },
  }
}
export type Sync = ReturnType<typeof createSync>
