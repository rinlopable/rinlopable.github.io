/*
  bun run activity:ctfd                     rebuild the public files and write-up links
  bun run activity:ctfd add [event]         record solves by hand, many at once
  bun run activity:ctfd edit <event>        change one solve, or link its write-up
  bun run activity:ctfd remove-solve <event>
  bun run activity:ctfd import "./zone"
import <file>       add the solves from a saved CTFd reply
  bun run activity:ctfd names <event>       publish or hide an event's challenge names
  bun run activity:ctfd list
  bun run activity:ctfd remove <event>

  Names and raw files stay in data/activity/private/. data/competitions.json and
  data/activity/ctf-solved.json get nameless records. No network, no git.
*/
import { existsSync, readFileSync } from "node:fs"
import { basename, isAbsolute, join, relative, resolve } from "node:path"
import { dayIn, eventSlug, looksLikeFlag, parseDay } from "../src/lib/activity"
import {
  addSolves,
  editSolve,
  folderFor,
  linkWriteups,
  looksAlike,
  mergeSolves,
  newEvent,
  newUid,
  parseBulk,
  parseCtfd,
  publicEvent,
  siteCategory,
  type CtfEvent,
  type CtfSolve,
} from "../src/lib/ctfd"
import { LIST, loadEvents, saveEvents } from "./competitions"
import { ask, Cancel, run, say, until, yes } from "./prompt"
import { PRIVATE, requireIgnored, ROOT } from "./store"
import { allWriteups, publishedWriteups } from "./writeups"

/** titles only suggest a link; you confirm it */
async function confirmLinks(events: CtfEvent[]) {
  let changed = false
  for (const event of events) {
    for (const { solve, writeup } of linkWriteups(event, publishedWriteups()).suggestions) {
      if (solve.writeup) continue
      if (await yes(`is ${writeup.id} about "${solve.name}" (${solve.category}) in ${event.name}?`, "n")) {
        solve.writeup = writeup.id
        changed = true
      }
    }
    for (const w of linkWriteups(event, publishedWriteups()).unmatched) {
      say(`! ${w.id} is linked to no solve of "${event.name}": it is counted as one of the recorded ones, if any`)
    }
  }
  return changed
}

async function save(events: CtfEvent[]) {
  await confirmLinks(events)
  say(saveEvents(events))
}

const find = (events: CtfEvent[], name: string) => {
  const found = events.find((e) => eventSlug(e.name) === eventSlug(name))
  if (!found) throw new Error(`no event "${name}". see: bun run activity:ctfd list`)
  return found
}

const describe = (s: CtfSolve) => `${s.day ?? "date unknown"}  ${s.category}  ${s.name}`

const askEventName = (fallback: string) =>
  until("event name (shown publicly)", fallback, (a) => (eventSlug(a) && !looksLikeFlag(a) ? a : undefined), "a name, not a flag")

async function pickSolve(event: CtfEvent) {
  event.solves.forEach((s, i) => say(`  ${i + 1}. ${describe(s)}${s.writeup ? `  → ${s.writeup}` : ""}`))
  return until("which one (number)", "", (a) => event.solves[Number(a) - 1], "pick a number")
}

async function add(name: string) {
  const events = loadEvents()
  events.forEach((e) => say(`  saved event: ${e.name}`))
  const eventName = name || (await askEventName(""))
  const old = events.find((e) => eventSlug(e.name) === eventSlug(eventName))

  say('\none solve per line:  name | category | date    (date "u" or nothing = unknown)')
  say("an empty line ends the list.")
  const lines: string[] = []
  for (;;) {
    const line = await ask(">")
    if (!line) break
    lines.push(line)
  }
  const { solves, problems } = parseBulk(lines, dayIn(new Date()), parseDay)
  if (problems.length) throw new Error(`nothing added.\n  ${problems.join("\n  ")}`)

  const added: CtfSolve[] = []
  const folder = old ? folderFor(old) : eventSlug(eventName)
  const here = allWriteups().filter((w) => w.id.split("/")[0] === folder)
  for (const solve of solves) {
    const twin = [...(old?.solves ?? []), ...added].find((s) => looksAlike(s, solve))
    if (twin && !(await yes(`already listed: ${describe(twin)}. is this a different challenge?`, "n"))) continue
    const used = [...(old?.solves ?? []), ...added].map((s) => s.writeup)
    const match = here.find((w) => !used.includes(w.id) && w.title.toLowerCase() === solve.name.toLowerCase())
    const link =
      match && (await yes(`link "${solve.name}" to the ${match.draft ? "draft " : ""}write-up ${match.id}?`, "n"))
    added.push({ uid: newUid(), ...solve, ...(link && { writeup: match.id }) })
  }
  if (!added.length) return say("nothing to add.")

  const next = addSolves(events, eventName, added)
  const event = find(next, eventName)
  say(`\n${event.name}: about to add ${added.length}, ${event.solves.length} in total`)
  for (const s of added) say(`  + ${describe(s)}${s.writeup ? `  → ${s.writeup}` : ""}`)
  say(`names: ${event.showNames ? "published" : "private"}. what becomes public:`)
  say(JSON.stringify(publicEvent(event, publishedWriteups())))
  if (!(await yes("save?", "n"))) throw new Cancel()
  await save(next)
}

async function edit(name: string) {
  const events = loadEvents()
  const event = find(events, name)
  const old = await pickSolve(event)
  const challenge = await ask("name", old.name)
  const category = siteCategory(await ask("category", old.category))
  const answer = await until(
    "date (YYYY-MM-DD, or u for unknown)",
    old.day ?? "u",
    (a) => (/^(u|unknown)$/i.test(a) ? { day: undefined } : parseDay(a, dayIn(new Date())) ? { day: parseDay(a, dayIn(new Date())) } : undefined),
    "a past or present date, or u",
  )
  const here = allWriteups().filter((w) => w.id.split("/")[0] === folderFor(event))
  here.forEach((w, i) => say(`  ${i + 1}. ${w.id}${w.draft ? "  (draft)" : ""}`))
  const writeup = here.length
    ? await until(
        "its write-up (number, - for none)",
        old.writeup ?? "-",
        (a) => (a === "-" ? "" : (here[Number(a) - 1]?.id ?? here.find((w) => w.id === a)?.id)),
        "pick a number from the list",
      )
    : (old.writeup ?? "")
  if (looksLikeFlag(challenge)) throw new Error("that name looks like a flag. nothing saved")

  const { day: _, writeup: __, time, ...rest } = old
  // the time belongs to its day
  const kept = { ...rest, ...(time && answer.day === old.day && { time }) }
  const next = { ...kept, name: challenge, category, ...(answer.day && { day: answer.day }), ...(writeup && { writeup }) }
  say(`\nbefore: ${describe(old)}\nafter:  ${describe(next)}${writeup ? `  → ${writeup}` : ""}`)
  if (!(await yes("save?", "n"))) throw new Cancel()
  await save(editSolve(events, event.name, old.uid!, next))
}

async function removeSolve(name: string) {
  const events = loadEvents()
  const event = find(events, name)
  const doomed = await pickSolve(event)
  if (!(await yes(`remove "${doomed.name}"?`, "n"))) throw new Cancel()
  await save(editSolve(events, event.name, doomed.uid!))
}

/** a bare file name is looked for in private/exports/ */
function locate(file: string) {
  const exported = join(PRIVATE, "exports", file)
  const path = isAbsolute(file) || existsSync(file) ? resolve(file) : exported
  if (!existsSync(path)) throw new Error(`no file at ${path}`)
  return path
}

async function importFile(file: string) {
  if (!file) return say("usage: bun run activity:ctfd import <file>")
  requireIgnored()
  const path = locate(file)
  const inside = !relative(ROOT, path).startsWith("..") && !isAbsolute(relative(ROOT, path))
  if (inside && relative(PRIVATE, path).startsWith("..")) {
    say("! this file holds your username and sits outside data/activity/private/. move it before committing")
  }
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, "utf8"))
  } catch {
    throw new Error("not json. if the page showed a login form, log in first and save again")
  }
  const incoming = parseCtfd(data, dayIn(new Date()))
  if (!incoming.length) return say("no solves in that file. nothing changed.")

  const events = loadEvents()
  events.forEach((e) => say(`  saved event: ${e.name}`))
  const name = await askEventName(basename(path, ".json"))
  const old = events.find((e) => eventSlug(e.name) === eventSlug(name))

  // the same ids on every pass, so an answer stays attached to its pair
  const rows = incoming.map((s) => ({ ...s, uid: newUid() }))
  const answers = new Map<string, boolean>()
  const merge = () => mergeSolves(old?.solves ?? [], rows, (a, b) => answers.get(`${a.uid}|${b.uid}`))
  let merged = merge()
  while (merged.ambiguous.length) {
    const { saved, incoming } = merged.ambiguous[0]
    answers.set(
      `${saved.uid}|${incoming.uid}`,
      await yes(`same challenge?\n  saved: ${describe(saved)}\n  file:  ${describe(incoming)}\n`, "n"),
    )
    merged = merge()
  }
  const { solves, added, dated } = merged

  say(`\n${old?.name ?? name}: ${incoming.length} solve(s) in the file`)
  for (const s of added) say(`  + ${s.day ?? "date unknown"}  ${s.category}  ${s.name}`)
  say(`new: ${added.length}, already saved: ${incoming.length - added.length}, dates filled in: ${dated}`)
  if (!added.length && !dated) return say("already up to date.")
  say(`names: ${old?.showNames ? "published for this event" : "private"}`)
  say(`write-ups for this event go in src/content/writeups/${old ? folderFor(old) : eventSlug(name)}/ so they count once`)
  if (!(await yes("save?", "n"))) throw new Cancel()

  const event = { ...(old ?? newEvent(events, name)), name: old?.name ?? name, showNames: old?.showNames ?? false, solves }
  await save(old ? events.map((e) => (e === old ? event : e)) : [...events, event])
}

async function names(name: string) {
  const events = loadEvents()
  const event = find(events, name)
  for (const s of event.solves) say(`  ${s.category}  ${s.name}`)
  say(`\nnames for "${event.name}" are ${event.showNames ? "published" : "private"}.`)
  const question = event.showNames
    ? "make them private again?"
    : "have you checked that the event's rules allow publishing these names?"
  if (!(await yes(question, "n"))) throw new Cancel()
  event.showNames = !event.showNames
  await save(events)
}

async function remove(name: string) {
  const events = loadEvents()
  const event = find(events, name)
  if (!(await yes(`remove "${event.name}" and its ${event.solves.length} solve(s)?`, "n"))) {
    throw new Cancel()
  }
  await save(events.filter((e) => e !== event))
}

const list = () => {
  for (const e of loadEvents()) {
    say(`${e.name}  ${e.solves.length} solve(s)  names ${e.showNames ? "published" : "private"}`)
    for (const s of e.solves) say(`  ${s.ref ?? "-"}  ${s.day ?? "date unknown"}  ${s.category}  ${s.name}`)
  }
}

const [command, ...rest] = process.argv.slice(2)
const argument = rest.join(" ") || ""

await run(async () => {
  if (!command) {
    // with no private list (a fresh clone) the public files are left as they are
    if (!existsSync(LIST)) return say("nothing recorded yet.")
    // also keeps any new link you confirm
    return save(loadEvents())
  }
  if (command === "add") return add(argument)
  if (command === "edit") return edit(argument || (await ask("event")))
  if (command === "remove-solve") return removeSolve(argument || (await ask("event")))
  if (command === "import") return importFile(argument)
  if (command === "list") return list()
  if (command === "names") return names(argument || (await ask("event")))
  if (command === "remove") return remove(argument || (await ask("event")))
  say("usage: bun run activity:ctfd [add [event] | edit <event> | remove-solve <event> | import <file> | names <event> | list | remove <event>]")
})
