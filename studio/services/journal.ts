/*
  A set of file changes that is written whole or not at all. The old and the new
  contents are kept in .studio/journal/<name>/ before the first file is touched,
  so a stop in the middle can be finished or undone. A file you edited in the
  meantime is left alone either way.
*/
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Conflict, createStore, writeAtomic } from "../server/store"
import { prune, PUBLISHED } from "./writeups"

/** path → new content, or null for a file that goes away */
export type Changes = Map<string, Buffer | null>
export type Op = { path: string; before: string | null; after: string | null }

/** everything that writes several files at once. only one of them at a time, and never over half of another */
const WRITERS = {
  import: "making drafts was interrupted. finish or undo that first, in the import center",
  competitions: "saving your competitions was interrupted. open that page and finish or undo it first",
  practice: "saving your practice was interrupted. open that page and finish or undo it first",
  media: "changing your images was interrupted. open the media page and finish or undo it first",
  publish: "publishing was interrupted. finish or undo that first, on the dashboard",
  site: "a change to your website was interrupted. open the site page and finish or undo it first",
}
export type Writer = keyof typeof WRITERS
export const interruptedIn = (root: string, ...except: Writer[]) =>
  (Object.keys(WRITERS) as Writer[]).find((name) => !except.includes(name) && existsSync(join(root, ".studio/journal", `${name}.json`))) ?? null
export function requireQuiet(root: string, me: Writer) {
  const other = interruptedIn(root, me)
  if (other) throw new Conflict(WRITERS[other])
}

export function createJournal<Note extends object>(root: string, name: string) {
  type Entry = Note & { started: string; ops: Op[] }
  const dir = join(root, ".studio/journal", name)
  const file = `${dir}.json`

  const clear = () => {
    rmSync(file, { force: true })
    rmSync(dir, { recursive: true, force: true })
  }

  return {
    clear,
    pending: (): Entry | null => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Entry) : null),

    /** `files` say which version each change was worked out from */
    start(files: Op[], changes: Changes, note: Note, now: Date): Entry {
      for (const { path } of files) createStore(root).sound(path)
      clear()
      mkdirSync(dir, { recursive: true })
      const store = createStore(root)
      const ops = files.map(({ path, before, after }, i) => {
        if (before !== null) writeAtomic(join(dir, `${i}.before`), store.read(path))
        if (after !== null) writeAtomic(join(dir, `${i}.after`), changes.get(path)!)
        return { path, before, after }
      })
      const entry = { ...note, started: now.toISOString(), ops }
      writeAtomic(file, JSON.stringify(entry, null, 2))
      return entry
    },

    /** puts each file in its before or after state */
    apply({ ops }: { ops: Op[] }, direction: "after" | "before", onFile?: (path: string) => void) {
      const store = createStore(root)
      const skipped: string[] = []
      ops.forEach((op, i) => {
        const goal = op[direction]
        const other = op[direction === "after" ? "before" : "after"]
        const current = store.hash(op.path)
        if (current === goal) return
        if (current !== other) return void skipped.push(op.path)
        onFile?.(op.path)
        if (goal === null) store.trash(op.path, current!)
        else store.write(op.path, readFileSync(join(dir, `${i}.${direction}`)), { expect: current })
      })
      // folders a removal left empty
      for (const op of ops) {
        const folder = op.path.slice(0, op.path.lastIndexOf("/")).replace(/\/assets$/, "")
        if (store.hash(op.path) === null && (folder.startsWith("drafts/") || folder.startsWith(`${PUBLISHED}/`) || folder.startsWith("src/content/projects/"))) prune(root, folder)
      }
      return skipped
    },
  }
}
