/*
  Where competition solves are kept and what gets published from them. No
  prompts: the command asks the questions.
*/
import { rmSync } from "node:fs"
import { join } from "node:path"
import { eventSlug, parseEntries } from "../src/lib/activity"
import { ctfEntries, publicEvent, withUids, type CtfEvent, type PublicEvent } from "../src/lib/ctfd"
import { DATA, PRIVATE, readJson, requireIgnored, ROOT, writeJson } from "./store"
import { publishedWriteups } from "./writeups"

export const LIST = join(PRIVATE, "ctfd.json")
const PUBLIC = process.env.COMPETITIONS_FILE ?? join(ROOT, "data/competitions.json")

/** a list that lacks something already published was lost or is old: build nothing on it */
export function loadEvents(): CtfEvent[] {
  const events = withUids(readJson<CtfEvent[]>(LIST, []))
  for (const published of readJson<PublicEvent[]>(PUBLIC, [])) {
    const local = events.find((e) => eventSlug(e.name) === eventSlug(published.name))
    if (!local || local.solves.length < published.total) {
      throw new Error(`${LIST} is missing solves of "${published.name}". restore it from your backup first`)
    }
  }
  return events
}

/** rebuilds the public files; drafts and private names never reach them */
export function publishEvents(events: CtfEvent[]) {
  const writeups = publishedWriteups()
  const dated = parseEntries(ctfEntries(events, writeups))
  if (events.length) writeJson(PUBLIC, events.map((e) => publicEvent(e, writeups)))
  else rmSync(PUBLIC, { force: true })
  writeJson(join(DATA, "ctf-solved.json"), dated)
  const total = events.reduce((sum, e) => sum + e.solves.length, 0)
  return `competitions: ${total} solve(s) in ${events.length} event(s), ${dated.length} on the calendar`
}

export function saveEvents(events: CtfEvent[]) {
  requireIgnored()
  writeJson(LIST, events)
  return publishEvents(events)
}
