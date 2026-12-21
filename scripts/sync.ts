/*
  bun run activity:sync [platform] [--fresh] [--review]

  One request per platform, a preview, then a question. Saved history is never
  removed. --review asks again about duplicates you already ruled on. No git.
*/
import { join } from "node:path"
import { collect, dayIn, type Entry, type Overlap } from "../src/lib/activity"
import { parseDailyCounts } from "../src/lib/picoctf"
import { parseModules, parseSolves, pwnEntries, type Names } from "../src/lib/pwncollege"
import { datesToCheck } from "../src/lib/solved"
import { decide, mergeImported, overlapsOf, parseCryptoHack, sameNameAs } from "../src/lib/sync"
import { Cancel, run, say, until, yes } from "./prompt"
import {
  PLATFORMS,
  PRIVATE,
  readAccounts,
  readEntries,
  readJson,
  requireIgnored,
  writeEntries,
  writeJson,
  type Account,
  type Platform,
} from "./store"

const HOUR = 3_600_000

type Fetched = {
  incoming: Entry[]
  /** private bookkeeping, written only once the records are accepted */
  commit: () => void
  notes: string[]
  failed?: boolean
}

type Importer = (account: Account, fresh: boolean, saved: Entry[]) => Promise<Fetched>

const WEEK = 7 * 24 * HOUR

/** reuses a young enough reply, so repeat runs do not hit the site again */
async function download(platform: Platform, url: string, fresh: boolean, label: string, maxAge = HOUR) {
  const cache = join(PRIVATE, "raw", `${label}.json`)
  const saved = readJson<{ url: string; at: number; body: unknown } | null>(cache, null)
  if (!fresh && saved?.url === url && Date.now() - saved.at < maxAge) {
    say(`using the ${label} reply fetched ${Math.round((Date.now() - saved.at) / 60_000)} min ago (--fresh to refetch)`)
    return { body: saved.body, cached: true, keep: () => {} }
  }
  let response: Response
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "rinverse-activity-sync" },
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    throw new Error(`could not reach ${platform}: ${(error as Error).message}. nothing changed.`)
  }
  if (!response.ok) {
    const detail = await response.json().then((b) => (b as { error?: string }).error, () => undefined)
    throw new Error(`${platform} answered ${response.status}${detail ? ` (${detail})` : ""}. nothing changed.`)
  }
  const body = await response.json().catch(() => {
    throw new Error(`${platform} did not send json. nothing changed.`)
  })
  // cached only once it has been understood
  return { body, cached: false, keep: () => writeJson(cache, { url, at: Date.now(), body }) }
}

const cryptohack: Importer = async (account, fresh) => {
  // documented in https://cryptohack.org/faq/
  const base = process.env.ACTIVITY_CRYPTOHACK_URL ?? "https://cryptohack.org/api/user"
  const url = `${base}/${encodeURIComponent(account.username)}/`
  const reply = await download("cryptohack", url, fresh, "cryptohack")
  const incoming = parseCryptoHack(reply.body, account.username, account.showNames !== false)
  reply.keep()
  return { incoming, commit: () => {}, notes: [] }
}

const pwncollege: Importer = async (account, fresh, saved) => {
  // not documented; see github.com/pwncollege/dojo, site/dojo/api/v1/dojos.py
  const override = process.env.ACTIVITY_PWNCOLLEGE_URL
  const base = override ?? "https://pwn.college/pwncollege_api/v1/dojos"
  const dojos = account.dojos ?? []
  if (!dojos.length) throw new Error("no dojos yet. run: bun run activity:setup pwncollege add <dojo>")

  const get = async (path: string, label: string, maxAge: number, skipCache: boolean) => {
    const reply = await download("pwncollege", `${base}/${path}`, skipCache, label, maxAge)
    // one request a second is plenty for a personal sync
    if (!reply.cached && !override) await new Promise((resolve) => setTimeout(resolve, 1000))
    return reply
  }

  const found: Parameters<typeof pwnEntries>[0] = []
  const notes: string[] = []
  let failed: Error | undefined
  for (const dojo of dojos) {
    try {
      const listed = await get(
        `${dojo}/solves?username=${encodeURIComponent(account.username)}`,
        `pwncollege-${dojo}-solves`,
        HOUR,
        fresh,
      )
      const solves = parseSolves(listed.body)
      listed.keep()
      let names = {}
      if (solves.length && account.showNames !== false) {
        const label = `pwncollege-${dojo}-modules`
        let modules = await get(`${dojo}/modules`, label, WEEK, fresh)
        names = parseModules(modules.body)
        // a solve the cached list does not know: ask once more
        if (modules.cached && solves.some((s) => !(`${s.module}/${s.challenge}` in names))) {
          modules = await get(`${dojo}/modules`, label, WEEK, true)
          names = parseModules(modules.body)
        }
        modules.keep()
      }
      say(`${dojo}: ${solves.length} solve(s)`)
      found.push({ dojo, solves, names })
    } catch (error) {
      failed = error as Error
      say(`${dojo}: ${failed.message}`)
    }
  }
  if (!found.length) throw failed!

  const ledgerFile = join(PRIVATE, "pwncollege-ledger.json")
  const result = pwnEntries(found, readJson(ledgerFile, {}), saved, account.showNames !== false)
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
  return {
    incoming: result.entries,
    commit: () => writeJson(ledgerFile, result.ledger),
    notes,
    failed: Boolean(failed),
  }
}

// no request: the daily numbers are read from a file you put there
const picoctf: Importer = async (_account, _fresh, saved) => {
  const path = join(PRIVATE, "exports", "picoctf.json")
  const data = readJson<unknown>(path, undefined)
  if (data === undefined) {
    throw new Error(`no file at ${path}. see "picoctf" in the readme.`)
  }
  const incoming = parseDailyCounts(data, saved)
  const before = new Map(saved.map((e) => [e.id, e.count]))
  const notes = incoming
    .filter((e) => before.has(e.id) && before.get(e.id) !== e.count)
    .map((e) => `${e.day}: ${before.get(e.id)} → ${e.count}`)
  for (const { day, dated, shown } of datesToCheck(readEntries("picoctf-solved.json"), incoming)) {
    notes.push(
      `check ${day}: ${dated} solve(s) dated by you, picoCTF shows ${shown}. ` +
        "if the date is off: bun run activity:solved edit picoctf",
    )
  }
  return { incoming, commit: () => {}, notes }
}

const IMPORTERS: Partial<Record<Platform, Importer>> = { cryptohack, pwncollege, picoctf }

const solves = (count: number) => `${count} solve${count === 1 ? "" : "s"}`
const sum = (entries: Entry[]) => entries.reduce((total, e) => total + e.count, 0)
const name = (e: Entry) => `${e.day}  ${e.title ?? solves(e.count)}`

const list = (label: string, items: string[], max = 15) => {
  say(`\n${label}: ${items.length}`)
  for (const item of items.slice(0, max)) say(`  ${item}`)
  if (items.length > max) say(`  … and ${items.length - max} more`)
}

const CHOICES: Record<string, Overlap | "later" | "each"> = {
  "1": "included",
  "2": "additional",
  "3": "later",
  "4": "each",
}

const askChoice = (question: string, each: boolean) =>
  until(
    question,
    "3",
    (a) => (a === "4" && !each ? undefined : CHOICES[a]),
    each ? "1, 2, 3 or 4" : "1, 2 or 3",
  )

/** you decide whether imported solves are already in a count you typed */
async function reconcile(manual: Entry[], entries: Entry[]) {
  let result = entries
  for (const group of overlapsOf(manual, entries)) {
    say(`\n${group.day}: you logged ${group.unnamed} unnamed, and the import has ${group.records.length}:`)
    for (const record of group.records) say(`  - ${record.title ?? solves(record.count)}`)
    say("1 already included  2 additional  3 review later  4 one by one")
    const choice = await askChoice("these are", true)
    if (choice === "included" || choice === "additional") {
      result = decide(result, group.records.map((r) => r.id), choice)
    }
    if (choice !== "each") continue
    for (const record of group.records) {
      const one = await askChoice(`${record.title ?? record.id} (1 included, 2 additional, 3 later)`, false)
      if (one === "included" || one === "additional") result = decide(result, [record.id], one)
    }
  }
  return result
}

async function sync(platform: Platform, account: Account, fresh: boolean, review: boolean) {
  say(`\n=== ${platform} ===`)
  const file = `${platform}.json`
  const saved = readEntries(file)
  const fetched = await IMPORTERS[platform]!(account, fresh, saved)
  if (fetched.failed) process.exitCode = 1
  const today = dayIn(new Date())
  const incoming = fetched.incoming.filter((e) => e.day <= today)
  if (!incoming.length) {
    return say(`no solves in the reply. your ${saved.length} saved record(s) are untouched.`)
  }
  const manual = readEntries("manual.json")
  const merged = mergeImported(saved, incoming)
  if (review) merged.entries = merged.entries.map(({ overlap: _, ...entry }) => entry)

  const days = incoming.map((e) => e.day).sort()
  say(`coverage: ${days[0]} to ${days.at(-1)}, ${sum(incoming)} solves on ${new Set(days).size} days`)
  for (const note of fetched.notes) say(note)
  list("new", merged.added.map(name))
  list("already saved", merged.existing.map(name), 5)
  if (merged.missing.length) list("saved earlier, not in this reply (kept)", merged.missing.map(name))
  if (merged.redated.length) {
    list("date differs (saved date kept)", merged.redated.map((r) => `${name(r.saved)} → reply says ${r.day}`))
  }
  list(
    "possible duplicates of named manual entries (both counted)",
    sameNameAs(manual, merged.entries).map((d) => `${name(d.record)}  ~ manual ${d.typed.id}`),
  )
  const open = overlapsOf(manual, merged.entries)
  list("days to reconcile with unnamed counts", open.map((g) => `${g.day}: ${g.unnamed} unnamed, ${g.records.length} imported`))

  const entries = await reconcile(manual, merged.entries)
  const unresolved = overlapsOf(manual, entries).reduce((sum, g) => sum + g.records.length, 0)
  if (unresolved) say(`\n${unresolved} left to review: counted as part of your unnamed number until you decide.`)

  if (JSON.stringify(entries) === JSON.stringify(saved)) {
    fetched.commit()
    return say("\nalready up to date.")
  }
  // solves you dated with activity:solved are already part of picoCTF's daily totals
  const dated = platform === "picoctf" ? readEntries("picoctf-solved.json") : []
  const count = (list: Entry[]) =>
    collect([...manual, ...dated, ...list], [], today).records
      .filter((r) => r.source === platform)
      .reduce((sum, r) => sum + r.count, 0)
  say(`\n${platform} activities on the calendar: ${count(saved)} → ${count(entries)}`)
  if (!(await yes("save?", "n"))) return say("nothing saved.")
  writeEntries(file, entries)
  fetched.commit()
  say(`saved data/activity/${file}. check it locally, then commit when happy.`)
}

await run(async () => {
  requireIgnored()
  const args = process.argv.slice(2)
  const fresh = args.includes("--fresh")
  const review = args.includes("--review")
  const only = args.find((a) => !a.startsWith("--"))
  if (only && !PLATFORMS.includes(only as Platform)) {
    return say(`unknown platform. choose from: ${PLATFORMS.join(", ")}`)
  }
  const accounts = readAccounts()
  const chosen = PLATFORMS.filter((p) => (only ? p === only : accounts[p].enabled))
  if (!chosen.length) return say("nothing is enabled. run: bun run activity:setup")

  let failed = false
  for (const platform of chosen) {
    const account = accounts[platform]
    if (!IMPORTERS[platform]) {
      say(`\n${platform}: sync is not available yet.`)
    } else if (platform !== "picoctf" && (!account.enabled || !account.username)) {
      say(`\n${platform}: not set up. run: bun run activity:setup ${platform}`)
    } else {
      // one platform failing does not stop the others
      try {
        await sync(platform, account, fresh, review)
      } catch (error) {
        if (error instanceof Cancel) throw error
        say(`${platform} failed: ${(error as Error).message}`)
        failed = true
      }
    }
  }
  if (failed) process.exitCode = 1
})
