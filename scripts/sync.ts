/*
  bun run activity:sync [platform] [--fresh] [--review]

  One request per platform, a preview, then a question. Saved history is never
  removed. --review asks again about duplicates you already ruled on. No git.
*/
import "./zone"
import { join } from "node:path"
import { collect, dayIn, type Entry, type Overlap } from "../src/lib/activity"
import { parseDailyCounts } from "../src/lib/picoctf"
import { datesToCheck } from "../src/lib/solved"
import { decide, isMixed, mergeImported, overlapsOf, sameNameAs } from "../src/lib/sync"
import { askCryptoHack, askPwnCollege, CRYPTOHACK, PWNCOLLEGE, type Ask, type Reply } from "./fetch-solves"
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

type Fetched = {
  incoming: Entry[]
  /** private bookkeeping, written only once the records are accepted */
  commit: () => void
  notes: string[]
  failed?: string[]
}

type Importer = (account: Account, fresh: boolean, saved: Entry[]) => Promise<Fetched>

const ask = (account: Account, fresh: boolean, base: string): Ask => ({
  base,
  username: account.username,
  showNames: account.showNames !== false,
  fresh,
  say,
  cache: {
    read: (label) => readJson<Reply | null>(join(PRIVATE, "raw", `${label}.json`), null),
    write: (label, reply) => writeJson(join(PRIVATE, "raw", `${label}.json`), reply),
  },
})

const cryptohack: Importer = async (account, fresh) => ({
  ...(await askCryptoHack(ask(account, fresh, process.env.ACTIVITY_CRYPTOHACK_URL ?? CRYPTOHACK))),
  commit: () => {},
})

const pwncollege: Importer = async (account, fresh, saved) => {
  const override = process.env.ACTIVITY_PWNCOLLEGE_URL
  const file = join(PRIVATE, "pwncollege-ledger.json")
  const { ledger, ...found } = await askPwnCollege(
    { ...ask(account, fresh, override ?? PWNCOLLEGE), pause: override ? 0 : 1000 },
    account.dojos ?? [],
    readJson(file, {}),
    saved,
  )
  return { ...found, commit: () => writeJson(file, ledger) }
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
  if (fetched.failed?.length) process.exitCode = 1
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
    } else if (platform !== "picoctf" && isMixed(account)) {
      say(`\n${platform}: your saved solves belong to another account, so nothing is mixed in. see settings in studio.`)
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
