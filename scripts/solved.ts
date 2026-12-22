/*
  bun run activity:solved                      rebuild the public counts and calendar
  bun run activity:solved add <platform>       add solves, one by one, with a date
  bun run activity:solved edit <platform>      fix a name, category, difficulty or date
  bun run activity:solved remove <platform>    take one back
  bun run activity:solved list <platform>      show the private list

  Names go to data/activity/private/ only. data/solved/ gets counts and
  data/activity/<platform>-solved.json gets nameless dated records. Both are
  rebuilt from the private list, so edits and removals carry over. No network, no git.
*/
import "./zone"
import { rmSync } from "node:fs"
import { join } from "node:path"
import { dayIn, parseDay, parseEntries } from "../src/lib/activity"
import {
  calendarEntries,
  LEVELS,
  platformStats,
  solveKey,
  summarize,
  type SolvedPlatform,
  type Stats,
} from "../src/lib/solved"
import { ask, Cancel, run, say, until, yes } from "./prompt"
import { publishedWriteups } from "./writeups"
import { DATA, PRIVATE, readJson, requireIgnored, ROOT, writeJson } from "./store"

type Item = { name: string; category: string; difficulty: string; day?: string; extra?: boolean }

const PUBLIC = process.env.SOLVED_DIR ?? join(ROOT, "data/solved")
const platforms = Object.keys(LEVELS) as SolvedPlatform[]
const listFile = (p: SolvedPlatform) => join(PRIVATE, `${p}-solved.json`)
/** the platform's own number, if studio has one */
const ownTotal = (p: SolvedPlatform) => readJson<{ platforms?: Record<string, { total?: number }> }>(join(PRIVATE, "practice.json"), {}).platforms?.[p]?.total
const statsOf = (p: SolvedPlatform, items: Item[]) => platformStats(items, LEVELS[p], ownTotal(p))
const load = (p: SolvedPlatform) => readJson<Item[]>(listFile(p), [])

/** a list shorter than what is published was lost or is old: build nothing on it */
function guard(p: SolvedPlatform, items: Item[]) {
  const have = statsOf(p, items).total
  const published = readJson<Stats | null>(join(PUBLIC, `${p}.json`), null)
  if (published && published.total > have) {
    throw new Error(
      `${listFile(p)} has ${have} solves, fewer than the published ${published.total}. restore it first`,
    )
  }
  return have
}

const today = dayIn(new Date())
const show = (i: Item) => `${i.day ?? "date unknown"}  ${i.name}  ${i.category}  ${i.difficulty ?? "unrated"}`
const categoriesOf = (items: Item[]) => [...new Set(items.map((i) => i.category))].sort()

/** writes counts and calendar for one list; an empty or missing list leaves them alone */
function publish(p: SolvedPlatform) {
  const items = load(p)
  const stats = statsOf(p, items)
  if (!stats.total) return say(`${p}: no private list, the public files are left alone`)
  // a solve points at its write-up only once that is published
  const live = new Set(publishedWriteups().flatMap((w) => (w.uid ? [w.id, w.uid] : [w.id])))
  const dated = parseEntries(calendarEntries(p, items, live))
  writeJson(join(PUBLIC, `${p}.json`), stats)
  writeJson(join(DATA, `${p}-solved.json`), dated)
  say(`${p}: ${stats.total} counted, ${dated.length} dated on the calendar`)
}

function save(p: SolvedPlatform, items: Item[]) {
  requireIgnored()
  // refuse to save a list the public files could not be built from
  summarize(items, LEVELS[p])
  calendarEntries(p, items)
  writeJson(listFile(p), items)
  publish(p)
}

async function askCategory(known: string[], fallback: string) {
  known.forEach((c, i) => say(`  ${i + 1}. ${c}`))
  for (;;) {
    const answer = await ask("category (number or name)", fallback)
    const found =
      known[Number(answer) - 1] ?? known.find((c) => c.toLowerCase() === answer.toLowerCase())
    if (found) return found
    if (answer && !/^\d+$/.test(answer) && (await yes(`  new category "${answer}"?`, "n"))) {
      return answer
    }
  }
}

const askDifficulty = (p: SolvedPlatform, fallback: string) =>
  until(
    `difficulty (${LEVELS[p].join(" / ")})`,
    fallback,
    (a) =>
      a ? LEVELS[p].find((level) => level.toLowerCase().startsWith(a.toLowerCase())) : undefined,
    "pick one of those",
  )

const askDay = (fallback: string) =>
  until(
    "completion date (YYYY-MM-DD, yesterday, -3, u for unknown)",
    fallback,
    (a) => {
      if (/^(u|unknown)$/i.test(a)) return { day: undefined }
      const day = parseDay(a, today)
      return day ? { day } : undefined
    },
    "a past or present date, or u",
  )

async function add(p: SolvedPlatform) {
  const existing = load(p)
  const before = guard(p, existing)
  const added: Item[] = []
  let category = ""
  let difficulty = ""

  for (;;) {
    const name = await ask("name (enter when done)")
    if (!name) break
    const all = [...existing, ...added]
    const same = all.find((i) => i.name.toLowerCase() === name.toLowerCase())
    if (same) {
      say(`  already listed: ${show(same)}  (to change it: activity:solved edit ${p})`)
      if (!(await yes("  a different one with the same name?", "n"))) continue
    }

    category = await askCategory(categoriesOf(all), category)
    difficulty = await askDifficulty(p, difficulty)
    if (all.some((i) => solveKey(i.name, i.category) === solveKey(name, category))) {
      say("  already counted, skipped")
      continue
    }
    const { day } = await askDay("today")
    added.push({ name, category, difficulty, ...(day && { day }) })
  }

  if (!added.length) return say("nothing to add.")
  say("\nabout to add:")
  for (const i of added) say(`  ${show(i)}`)
  say(`total: ${before} → ${statsOf(p, [...existing, ...added]).total}`)
  say(`dated, so also on the calendar: ${added.filter((i) => i.day).length}`)
  if (!(await yes("save?", "y"))) throw new Cancel()
  save(p, [...existing, ...added])
}

/** finds one entry by name, asking which when several share it */
async function choose(p: SolvedPlatform, items: Item[], question: string) {
  const wanted = (await ask(question)).toLowerCase()
  const matches = items.filter((i) => i.name.toLowerCase() === wanted)
  if (!matches.length) return say(`nothing matches. see: bun run activity:solved list ${p}`)
  if (matches.length === 1) return matches[0]
  matches.forEach((i, n) => say(`  ${n + 1}. ${show(i)}`))
  return until("which one (number)", "", (a) => matches[Number(a) - 1], "pick a number")
}

async function edit(p: SolvedPlatform) {
  const items = load(p)
  if (items.length) guard(p, items)
  const old = await choose(p, items, "name to edit")
  if (!old) return
  say(`  ${show(old)}`)

  const name = await ask("name", old.name)
  const category = await askCategory(categoriesOf(items), old.category)
  const difficulty = await askDifficulty(p, old.difficulty)
  const { day } = await askDay(old.day ?? "u")
  const { day: _, ...kept } = old
  const next = { ...kept, name, category, difficulty, ...(day && { day }) }

  const taken = items.some(
    (i) => i !== old && solveKey(i.name, i.category) === solveKey(name, category),
  )
  if (taken) return say("not saved: that challenge is already listed.")
  say(`\nbefore: ${show(old)}\nafter:  ${show(next)}`)
  if (!(await yes("save?", "y"))) throw new Cancel()
  save(p, items.map((i) => (i === old ? next : i)))
}

async function remove(p: SolvedPlatform) {
  const items = load(p)
  if (items.length) guard(p, items)
  const doomed = await choose(p, items, "name to remove")
  if (!doomed) return
  say(`  ${show(doomed)}`)
  const last = items.length === 1
  if (!(await yes(last ? "remove it? this empties the list" : "remove it?", "n"))) throw new Cancel()
  if (!last || ownTotal(p)) return save(p, items.filter((i) => i !== doomed))
  requireIgnored()
  writeJson(listFile(p), [])
  writeJson(join(DATA, `${p}-solved.json`), [])
  rmSync(join(PUBLIC, `${p}.json`), { force: true })
  say(`${p}: nothing counted now`)
}

const list = (p: SolvedPlatform) => {
  for (const i of load(p)) say(show(i))
}

const commands = { add, edit, remove, list }
const [name, platform] = process.argv.slice(2)

await run(async () => {
  if (!name) {
    return platforms.forEach((p) => {
      if (load(p).length) guard(p, load(p))
      publish(p)
    })
  }
  const command = commands[name as keyof typeof commands]
  if (!command || !platforms.includes(platform as SolvedPlatform)) {
    return say(`usage: bun run activity:solved [add|edit|remove|list <${platforms.join("|")}>]`)
  }
  await command(platform as SolvedPlatform)
})
