/*
  A way back for saves that touch more than one kind of file: drafts together with
  solve lists, or a solve that moves between competitions and practice.

  Before such a save the old bytes of every file are kept in .studio/undo/. Going
  back is all or nothing: if one of those files changed since, nothing is touched
  and you are told which, so later work is never written over.
*/
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Conflict, createStore, sha256, writeAtomic } from "../server/store"
import { Invalid, pendingRecovery } from "./backup"
import { type Changes, createJournal, interruptedIn, type Op, type Writer } from "./journal"
import { keptSolves } from "./practice/archive"
import { OWN } from "./practice/files"
import { measure, unmeasured } from "./preview"

type Receipt = { id: string; writer: Writer; what: string; at: string; ops: Op[]; undone?: string }

const folder = (root: string) => join(root, ".studio/undo")
const ID = /^\d{8}T\d{9}Z-[0-9a-f]{8}$/
const read = (root: string, id: string): Receipt => {
  const file = join(folder(root), `${id}.json`)
  if (typeof id !== "string" || !ID.test(id) || !existsSync(file)) throw new Invalid("that change cannot be found any more")
  return JSON.parse(readFileSync(file, "utf8")) as Receipt
}
const write = (root: string, receipt: Receipt) => writeAtomic(join(folder(root), `${receipt.id}.json`), JSON.stringify(receipt, null, 2))

/** call before the first file is written. `drop` takes the receipt back when the save fails */
export function keepForUndo(root: string, writer: Writer, what: string, ops: Op[], now: Date) {
  const id = `${now.toISOString().replace(/[-:.]/g, "")}-${sha256(JSON.stringify([writer, what, ops])).slice(0, 8)}`
  const at = join(folder(root), id)
  mkdirSync(at, { recursive: true })
  const store = createStore(root)
  ops.forEach((op, i) => { if (op.before !== null) writeAtomic(join(at, String(i)), store.read(op.path)) })
  write(root, { id, writer, what, at: now.toISOString(), ops })
  return {
    id,
    drop: () => {
      rmSync(join(folder(root), `${id}.json`), { force: true })
      rmSync(at, { recursive: true, force: true })
    },
  }
}

const changedSince = (root: string, { ops }: Receipt) => {
  const store = createStore(root)
  return ops.filter((op) => store.hash(op.path) !== op.after).map((op) => op.path)
}

const why = (id: string, changed: string[]) =>
  `this cannot be undone as one step, because these changed since: ${changed.join(", ")}. nothing was touched. the files from before are kept in .studio/undo/${id}/ on this computer, and the backups page has a copy from just before the save`

const WHAT: Record<string, string> = {
  import: "import", classify: "moving a solve", reclassify: "reclassifying an article", link: "linking a write-up", unlink: "unlinking a write-up",
  draft: "a new draft", add: "adding solves", archive: "an archived solve", create: "a new competition",
}

/** the latest changes that can be looked at again, newest first */
export function recentUndo(root: string) {
  if (!existsSync(folder(root))) return []
  return readdirSync(folder(root)).filter((name) => name.endsWith(".json")).sort().reverse().slice(0, 20).map((name) => {
    const receipt = read(root, name.slice(0, -5))
    const changed = receipt.undone ? [] : changedSince(root, receipt)
    // every file as it was before: taken back by recovering from a stop halfway
    const back = receipt.undone || receipt.ops.every((op) => createStore(root).hash(op.path) === op.before)
    return {
      id: receipt.id, at: receipt.at, what: WHAT[receipt.what] ?? receipt.what, files: receipt.ops.map((o) => o.path),
      state: back ? "undone" as const : changed.length ? "blocked" as const : "ready" as const,
      ...(!back && changed.length && { why: why(receipt.id, changed) }),
    }
  })
}

export function planUndo(root: string, id: string, now: Date) {
  const receipt = read(root, id)
  if (receipt.undone) throw new Invalid("that one was undone already")
  const changed = changedSince(root, receipt)
  const changes: Changes = new Map(receipt.ops.map((op, i) => [op.path, op.before === null ? null : readFileSync(join(folder(root), id, String(i)))]))
  const out = { rows: [], errors: [] as string[], warnings: [] as string[], infos: [] as string[], added: [], changed: [], removed: [] as string[], links: [], ...unmeasured() }
  if (changed.length) out.errors.push(why(id, changed))
  const files = measure(root, changes, now, out)
  // archived solves studio counts and the website does not
  const count = (data: Buffer | null | undefined) => (data ? keptSolves({ about: {}, backlog: [], platforms: {}, ...JSON.parse(data.toString("utf8")) }) : 0)
  const store = createStore(root)
  const current = store.hash(OWN) === null ? null : store.read(OWN)
  const kept: [number, number] = [count(current), count(changes.has(OWN) ? changes.get(OWN) : current)]
  out.infos.push(`${files.length} ${files.length === 1 ? "file goes" : "files go"} back to how ${files.length === 1 ? "it was" : "they were"} before`)
  out.removed.push(...receipt.ops.filter((op) => op.before === null && op.path.startsWith("drafts/")).map((op) => op.path))
  if (out.visible) out.warnings.push("public files go back too. the website changes only after you commit and push")
  return { preview: { ...out, kept }, token: sha256(JSON.stringify([id, files])), files, changes, empty: !files.length, receipt }
}

export function saveUndo(root: string, id: string, token: string, now: Date) {
  if (interruptedIn(root)) throw new Conflict("something was interrupted. finish or undo that first")
  if (pendingRecovery(root)) throw new Conflict("a restore was interrupted. finish or undo that first, on the dashboard")
  const work = planUndo(root, id, now)
  if (work.preview.errors.length) throw new Conflict(work.preview.errors.join(" "))
  if (work.token !== token) throw new Conflict("something changed since you looked at this. look at it again")
  // files only: the practice recovery finishes or undoes it, whatever made the change
  const journals = createJournal<{ what: string }>(root, "practice")
  const journal = journals.start(work.files, work.changes, { what: "undo" }, now)
  const skipped = journals.apply(journal, "after")
  if (skipped.length) {
    journals.apply(journal, "before")
    journals.clear()
    throw new Conflict(why(id, skipped))
  }
  journals.clear()
  write(root, { ...work.receipt, undone: now.toISOString() })
  return {}
}
