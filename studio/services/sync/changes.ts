/*
  What an earlier save was about, for whoever opens its line in the history.

  The history itself has no names. They are read from the private earlier versions
  of the list, which studio keeps anyway to take things back. When one of the two
  versions is not there any more, only the numbers are left, and that is said.
*/
import { type Entry, parseEntries } from "../../../src/lib/activity"
import type { CtfEvent } from "../../../src/lib/ctfd"
import { createStore } from "../../server/store"
import { SYNCED, type Synced, syncedPath } from "../practice/files"
import { distinct, keyOf, says, syncedItem } from "../practice/service"
import type { Line } from "./history"

const CTFD = "data/activity/private/ctfd.json"
/** one solve: what it is, how it reads, and its day */
type Row = { key: string; text: string; day?: string }
export type Changes = {
  /** kept: nothing more is known than the numbers */
  known: boolean
  added: string[]
  changed: { before: string; after: string }[]
  removed: string[]
  days: { day: string; before: number; after: number }[]
  /** the list is again what it was before this save */
  undone?: true
}

export function changesOf(root: string, line: Line): Changes {
  const out: Changes = { known: false, added: [], changed: [], removed: [], days: [] }
  const synced = SYNCED.includes(line.platform as Synced) ? (line.platform as Synced) : undefined
  if (!line.versions || (!synced && line.platform !== "ctfd")) return out
  const path = synced ? syncedPath(synced) : CTFD
  const store = createStore(root)
  const now = store.hash(path) ?? ""

  const rows = (version: string): Row[] | undefined => {
    if (version === "") return []
    const name = now.startsWith(version) ? undefined : store.snapshots(path).find((n) => n.split(".")[0].endsWith(`-${version}`))
    if (!name && !now.startsWith(version)) return undefined
    try {
      const list = JSON.parse((name ? store.readSnapshot(path, name) : store.read(path)).toString("utf8")) as unknown
      if (synced) return distinct(parseEntries(list)).map((e: Entry) => ({ key: keyOf(e), text: says(syncedItem(synced, e)), day: e.day }))
      return (list as CtfEvent[]).filter((e) => e.name === line.event).flatMap((e) => e.solves).map((s) => ({ key: s.uid ?? `${s.category}/${s.name}`, text: says(s), day: s.day }))
    } catch {
      return undefined
    }
  }
  const [before, after] = line.versions.map(rows)
  if (!before || !after) return out

  after.sort((a, b) => (b.day ?? "").localeCompare(a.day ?? "") || a.text.localeCompare(b.text))
  const [was, is] = [before, after].map((list) => new Map(list.map((r) => [r.key, r])))
  out.known = true
  let [fresh, gone] = [after.filter((r) => !was.has(r.key)), before.filter((r) => !is.has(r.key))]
  // a new name gives a solve another key. it is told as one change, where only one can be meant
  const renamed: Changes["changed"] = []
  for (const r of synced ? [...fresh] : []) {
    const [old, ...more] = gone.filter((g) => g.day === r.day)
    if (fresh.length <= (line.added ?? 0) || !old || more.length || fresh.filter((f) => f.day === r.day).length > 1) continue
    renamed.push({ before: old.text, after: r.text })
    fresh = fresh.filter((f) => f !== r)
    gone = gone.filter((g) => g !== old)
  }
  out.added = fresh.map((r) => r.text)
  out.removed = gone.map((r) => r.text)
  out.changed = after.flatMap((r) => (was.has(r.key) && was.get(r.key)!.text !== r.text ? [{ before: was.get(r.key)!.text, after: r.text }] : [])).concat(renamed)
  const per = (list: Row[], day: string) => list.filter((r) => r.day === day).length
  out.days = [...new Set([...before, ...after].flatMap((r) => r.day ?? []))].sort()
    .map((day) => ({ day, before: per(before, day), after: per(after, day) })).filter((d) => d.before !== d.after)
  if (line.versions[0] !== line.versions[1] && (line.versions[0] ? now.startsWith(line.versions[0]) : !now)) out.undone = true
  return out
}
