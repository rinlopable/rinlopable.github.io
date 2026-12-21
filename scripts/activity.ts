/*
  bun run activity:add [platform] [count] [date]
  bun run activity:list | activity:edit <id> | activity:remove <id...>

  Only ever writes data/activity/manual.json. No network, no git.
*/
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import {
  dayIn,
  KINDS,
  parseDay,
  parseEntries,
  problemWith,
  SOURCES,
  type Entry,
  type Kind,
  type Source,
} from "../src/lib/activity"
import { CATEGORY_KEYS } from "../src/lib/categories"
import { ask, Cancel, run, say, until, yes } from "./prompt"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const FILE = process.env.ACTIVITY_FILE ?? join(ROOT, "data/activity/manual.json")
const WRITEUPS = join(ROOT, "src/content/writeups")
const TODAY = dayIn(new Date())
const PLATFORMS = (Object.keys(SOURCES) as Source[]).filter((s) => s !== "writeups")

const pick = <T extends string>(options: readonly T[], answer: string) =>
  options[Number(answer) - 1] ??
  options.find((o) => o === answer.toLowerCase().replaceAll(/[ .-]/g, ""))

const load = (): Entry[] =>
  existsSync(FILE) ? parseEntries(JSON.parse(readFileSync(FILE, "utf8"))) : []

function save(entries: Entry[]) {
  const sorted = [...entries].sort((a, b) => a.day.localeCompare(b.day))
  parseEntries(sorted)
  // write beside the file first, so an interrupted run cannot truncate it
  writeFileSync(`${FILE}.tmp`, `${JSON.stringify(sorted, null, 2)}\n`)
  renameSync(`${FILE}.tmp`, FILE)
}

/** published (non-draft) write-ups, as content ids */
function writeupIds(dir = WRITEUPS): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name)
    if (item.name.startsWith("_")) return []
    if (item.isDirectory()) return writeupIds(path)
    if (!item.name.endsWith(".md")) return []
    if (/^draft:\s*true/m.test(readFileSync(path, "utf8"))) return []
    return [
      relative(WRITEUPS, path)
        .replaceAll("\\", "/")
        .replace(/\.md$/, "")
        .replace(/\/index$/, "")
        .toLowerCase(),
    ]
  })
}

const newId = (taken: Entry[]) => {
  for (;;) {
    const id = `m${Math.random().toString(36).slice(2, 7)}`
    if (!taken.some((e) => e.id === id)) return id
  }
}

const line = (e: Entry) =>
  [
    e.id.padEnd(7),
    e.day,
    SOURCES[e.source].padEnd(12),
    e.kind.padEnd(6),
    `×${e.count}`,
    e.title,
    e.event && `@ ${e.event}`,
    e.category,
    e.uid,
    e.writeup && `→ ${e.writeup}`,
  ]
    .filter(Boolean)
    .join("  ")

function duplicatesOf(entry: Entry, existing: Entry[]) {
  return existing.filter((e) => {
    if (e.id === entry.id) return false
    if (entry.uid && e.uid === entry.uid) return true
    if (entry.writeup && e.writeup === entry.writeup) return true
    if (e.day !== entry.day || e.source !== entry.source || e.kind !== entry.kind) return false
    if (e.title && entry.title) return e.title.toLowerCase() === entry.title.toLowerCase()
    return !e.title && !entry.title
  })
}

const optional = async (question: string, current = "") => {
  const answer = await ask(current ? `${question} (- to clear)` : question, current)
  return answer === "-" ? undefined : answer || undefined
}

async function askDetails(entry: Entry) {
  entry.category =
    (await until(
      `category (${CATEGORY_KEYS.join(", ")})`,
      entry.category ?? "",
      (a) => (a === "" || a === "-" ? "" : pick(CATEGORY_KEYS, a)),
      "not a known category",
    )) || undefined
  entry.event = await optional("event name", entry.event)
  if (entry.count !== 1) return
  entry.uid = await optional("stable identifier, e.g. htb:machine-name", entry.uid)
  const ids = writeupIds()
  if (!ids.length) return
  ids.forEach((id, i) => say(`  ${i + 1}. ${id}`))
  entry.writeup =
    (await until(
      "write-up about it (number)",
      entry.writeup ?? "",
      (a) => (a === "" || a === "-" ? "" : (ids[Number(a) - 1] ?? ids.find((id) => id === a))),
      "pick a number from the list",
    )) || undefined
}

const askDay = (fallback: string) =>
  until(
    "date (YYYY-MM-DD, yesterday, -3)",
    fallback,
    (a) => parseDay(a, TODAY),
    "that is not a past or present date",
  )

const asCount = (a: string) => (/^[1-9]\d{0,3}$/.test(a) ? Number(a) : undefined)

const askCount = (fallback: string) =>
  until("how many", fallback, asCount, "a whole number, 1 or more")

/** one round may give several entries: named ones, plus the unnamed rest */
async function askBatch(args: string[], taken: Entry[], last: Source) {
  const [argSource = "", argCount = "", argDate] = args
  let source = pick(PLATFORMS, argSource)
  if (!source) {
    say(PLATFORMS.map((s, i) => `${i + 1} ${SOURCES[s]}`).join(" · "))
    source = await until(
      "platform",
      last,
      (a) => pick(PLATFORMS, a),
      "pick a number or a name from the list",
    )
  }

  const usual: Kind = source === "tryhackme" ? "room" : source === "ctf" ? "event" : "solve"
  // the shortcut form takes the usual type for that platform
  const kind = argSource
    ? usual
    : await until(`type (${KINDS.join(" / ")})`, usual, (a) => pick(KINDS, a), "solve, room or event")
  const given = argDate === undefined ? undefined : parseDay(argDate, TODAY)
  const day = given ?? (await askDay(TODAY))
  const count = asCount(argCount) ?? (await askCount("1"))

  const names = await until(
    "names, comma separated (enter to skip)",
    "",
    (a) => {
      const list = a.split(",").map((n) => n.trim()).filter(Boolean)
      return list.length <= count ? list : undefined
    },
    `at most ${count} name(s)`,
  )
  if (source === "htb" && names.length) say("  note: only name retired hack the box content")
  if (["picoctf", "portswigger", "tryhackme", "htb"].includes(source) && names.length) {
    say("  note: names typed here show up on the public calendar. leave them empty to keep them private,")
    say(`  or use: bun run activity:solved add ${source} (updates the statistics too)`)
  }

  const base = { day, source, kind }
  const batch: Entry[] = names.map((title) => ({ id: "", ...base, count: 1, title }))
  if (count > names.length) batch.push({ id: "", ...base, count: count - names.length })
  for (const entry of batch) entry.id = newId([...taken, ...batch])

  if (await yes("more details? (category, event, id, write-up)", "n")) {
    for (const entry of batch) {
      if (batch.length > 1) say(`details for ${entry.title ?? `the ${entry.count} unnamed`}`)
      await askDetails(entry)
    }
  }
  return batch
}

async function add(args: string[]) {
  const existing = load()
  const added: Entry[] = []
  let last: Source = existing.at(-1)?.source ?? "picoctf"

  for (;;) {
    const batch = await askBatch(added.length ? [] : args, [...existing, ...added], last)
    const problem = batch.map((e) => problemWith(e)).find(Boolean)
    if (problem) {
      say(`  not added: ${problem}`)
    } else {
      added.push(...batch)
      last = batch[0].source
    }
    if (!(await yes("add another?", "n"))) break
  }
  if (!added.length) return say("nothing to save.")

  say("\nabout to add:")
  for (const entry of added) {
    say(`  ${line(entry)}`)
    for (const other of duplicatesOf(entry, [...existing, ...added])) {
      say(`    ! possible duplicate of ${line(other)}`)
    }
  }
  if (!(await yes("save?", "y"))) throw new Cancel()
  save([...existing, ...added])
  say(`saved ${added.length} entr${added.length === 1 ? "y" : "ies"} to ${relative(ROOT, FILE)}`)
}

function list([filter]: string[]) {
  const entries = load().filter(
    (e) => !filter || line(e).toLowerCase().includes(filter.toLowerCase()),
  )
  if (!entries.length) return say("no entries yet.")
  for (const entry of entries.reverse()) say(line(entry))
}

async function edit([id]: string[]) {
  const entries = load()
  const entry = entries.find((e) => e.id === id)
  if (!entry) return say(`no entry with id "${id ?? ""}". see: bun run activity:list`)
  const next = { ...entry }
  next.source = await until("platform", next.source, (a) => pick(PLATFORMS, a), "unknown platform")
  next.kind = await until("type", next.kind, (a) => pick(KINDS, a), "solve, room or event")
  next.day = await askDay(next.day)
  next.count = await askCount(String(next.count))
  next.title = next.count === 1 ? await optional("name", next.title) : undefined
  await askDetails(next)
  if (next.count !== 1) {
    next.uid = undefined
    next.writeup = undefined
  }

  // drops the cleared (undefined) fields
  const clean = JSON.parse(JSON.stringify(next)) as Entry
  const problem = problemWith(clean)
  if (problem) return say(`not saved: ${problem}`)
  say(`\nbefore: ${line(entry)}\nafter:  ${line(clean)}`)
  if (!(await yes("save?", "y"))) throw new Cancel()
  save(entries.map((e) => (e.id === id ? clean : e)))
  say("saved.")
}

async function remove(ids: string[]) {
  const entries = load()
  const doomed = entries.filter((e) => ids.includes(e.id))
  if (!doomed.length) return say("nothing matches. see: bun run activity:list")
  for (const entry of doomed) say(`  ${line(entry)}`)
  if (!(await yes(`remove ${doomed.length}?`, "n"))) throw new Cancel()
  save(entries.filter((e) => !doomed.includes(e)))
  say("removed.")
}

const commands = { add, list, edit, remove }
const [name, ...args] = process.argv.slice(2)

await run(async () => {
  const command = commands[name as keyof typeof commands]
  if (command) await command(args)
  else say("usage: activity.ts add | list | edit <id> | remove <id...>")
})
