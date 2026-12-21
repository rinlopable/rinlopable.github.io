/*
  bun run activity:ctfd                     rebuild the public files and write-up links
  bun run activity:ctfd import <file>       add the solves from a saved CTFd reply
  bun run activity:ctfd names <event>       publish or hide an event's challenge names
  bun run activity:ctfd list
  bun run activity:ctfd remove <event>

  Raw files and names stay in data/activity/private/. data/competitions.json gets
  counts per event and data/activity/ctf-solved.json the dated records.
  No network, no git.
*/
import { existsSync, readFileSync, rmSync } from "node:fs"
import { basename, isAbsolute, join, relative, resolve } from "node:path"
import { dayIn, eventSlug, looksLikeFlag, parseEntries } from "../src/lib/activity"
import {
  ctfEntries,
  linkWriteups,
  mergeSolves,
  parseCtfd,
  publicEvent,
  type CtfEvent,
  type PublicEvent,
} from "../src/lib/ctfd"
import { ask, Cancel, run, say, until, yes } from "./prompt"
import { DATA, PRIVATE, readJson, requireIgnored, ROOT, writeJson } from "./store"
import { publishedWriteups } from "./writeups"

const LIST = join(PRIVATE, "ctfd.json")
const PUBLIC = process.env.COMPETITIONS_FILE ?? join(ROOT, "data/competitions.json")

/** a list that lacks something already published was lost or is old: build nothing on it */
function load() {
  const events = readJson<CtfEvent[]>(LIST, [])
  for (const published of readJson<PublicEvent[]>(PUBLIC, [])) {
    const local = events.find((e) => eventSlug(e.name) === eventSlug(published.name))
    if (!local || local.solves.length < published.total) {
      throw new Error(`${LIST} is missing solves of "${published.name}". restore it from your backup first`)
    }
  }
  return events
}

function publish(events: CtfEvent[]) {
  const writeups = publishedWriteups()
  const dated = parseEntries(ctfEntries(events, writeups))
  for (const event of events) {
    for (const w of linkWriteups(event, writeups).unmatched) {
      say(
        `! ${w.id} matches no solve of "${event.name}": use the challenge name as its title, ` +
          `or add uid: ctfd:${eventSlug(event.name)}/<id> (ids: activity:ctfd list)`,
      )
    }
  }
  if (events.length) writeJson(PUBLIC, events.map(publicEvent))
  else rmSync(PUBLIC, { force: true })
  writeJson(join(DATA, "ctf-solved.json"), dated)
  const total = events.reduce((sum, e) => sum + e.solves.length, 0)
  say(`competitions: ${total} solve(s) in ${events.length} event(s), ${dated.length} on the calendar`)
}

function save(events: CtfEvent[]) {
  requireIgnored()
  writeJson(LIST, events)
  publish(events)
}

const find = (events: CtfEvent[], name: string) => {
  const found = events.find((e) => eventSlug(e.name) === eventSlug(name))
  if (!found) throw new Error(`no event "${name}". see: bun run activity:ctfd list`)
  return found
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

  const events = load()
  events.forEach((e) => say(`  saved event: ${e.name}`))
  const name = await until(
    "event name (shown publicly)",
    basename(path, ".json"),
    (a) => (eventSlug(a) && !looksLikeFlag(a) ? a : undefined),
    "a name, not a flag",
  )
  const old = events.find((e) => eventSlug(e.name) === eventSlug(name))
  const { solves, added, dated } = mergeSolves(old?.solves ?? [], incoming)

  say(`\n${old?.name ?? name}: ${incoming.length} solve(s) in the file`)
  for (const s of added) say(`  + ${s.day ?? "date unknown"}  ${s.category}  ${s.name}`)
  say(`new: ${added.length}, already saved: ${incoming.length - added.length}, dates filled in: ${dated}`)
  if (!added.length && !dated) return say("already up to date.")
  say(`names: ${old?.showNames ? "published for this event" : "private"}`)
  say(`write-ups for this event go in src/content/writeups/${eventSlug(name)}/ so they count once`)
  if (!(await yes("save?", "n"))) throw new Cancel()

  const event = { name: old?.name ?? name, showNames: old?.showNames ?? false, solves }
  save(old ? events.map((e) => (e === old ? event : e)) : [...events, event])
}

async function names(name: string) {
  const events = load()
  const event = find(events, name)
  for (const s of event.solves) say(`  ${s.category}  ${s.name}`)
  say(`\nnames for "${event.name}" are ${event.showNames ? "published" : "private"}.`)
  const question = event.showNames
    ? "make them private again?"
    : "have you checked that the event's rules allow publishing these names?"
  if (!(await yes(question, "n"))) throw new Cancel()
  event.showNames = !event.showNames
  save(events)
}

async function remove(name: string) {
  const events = load()
  const event = find(events, name)
  if (!(await yes(`remove "${event.name}" and its ${event.solves.length} solve(s)?`, "n"))) {
    throw new Cancel()
  }
  save(events.filter((e) => e !== event))
}

const list = () => {
  for (const e of load()) {
    say(`${e.name}  ${e.solves.length} solve(s)  names ${e.showNames ? "published" : "private"}`)
    for (const s of e.solves) say(`  ${s.ref ?? "-"}  ${s.day ?? "date unknown"}  ${s.category}  ${s.name}`)
  }
}

const [command, ...rest] = process.argv.slice(2)
const argument = rest.join(" ") || ""

await run(async () => {
  if (!command) {
    // with no private list (a fresh clone) the public files are left as they are
    return existsSync(LIST) ? publish(load()) : say("nothing imported yet.")
  }
  if (command === "import") return importFile(argument)
  if (command === "list") return list()
  if (command === "names") return names(argument || (await ask("event")))
  if (command === "remove") return remove(argument || (await ask("event")))
  say("usage: bun run activity:ctfd [import <file> | names <event> | list | remove <event>]")
})
