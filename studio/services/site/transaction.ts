/*
  Every change the site page makes to the website goes through here: a backup, the
  old versions kept, all files written together, a build to prove the site still
  works, and everything put back if it does not.
*/
import { createBackup, Invalid, resolveBackupDir } from "../backup"
import { Conflict, createStore, sha256 } from "../../server/store"
import { createJournal, requireQuiet, type Changes } from "../journal"
import { explain } from "../failure"
import type { Build } from "../publish"

type Note = { title: string }
const journalOf = (root: string) => createJournal<Note>(root, "site")

export const pendingSite = (root: string) => {
  const entry = journalOf(root).pending()
  return entry && { title: entry.title, started: entry.started, files: entry.ops.map((o) => o.path) }
}

/** what the person looked at: these files, as they were, becoming this */
export const tokenOf = (root: string, changes: Changes) => {
  const store = createStore(root)
  return sha256(JSON.stringify([...changes].map(([path, data]) => [path, store.hash(path), data && sha256(data)]).sort()))
}

type Apply = { root: string; backupDir: string; changes: Changes; token: string; title: string; now: Date; build: Build }

export async function applyChanges({ root, backupDir, changes, token, title, now, build }: Apply) {
  requireQuiet(root, "site")
  const journals = journalOf(root)
  if (journals.pending()) throw new Conflict("an earlier change to the site was interrupted. finish it or undo it first")
  if (!changes.size) throw new Invalid("there is nothing to change")
  if (tokenOf(root, changes) !== token) throw new Conflict("files changed since the review. look at it again")

  createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-site", now })
  const store = createStore(root)
  const files = [...changes].map(([path, data]) => {
    const before = store.hash(path)
    if (before !== null) store.snapshot(path, now, "site")
    return { path, before, after: data && sha256(data) }
  })
  const journal = journals.start(files, changes, { title }, now)
  try {
    journals.apply(journal, "after")
  } catch (error) {
    journals.apply(journal, "before")
    journals.clear()
    throw error
  }
  return settle(root, build)
}

async function settle(root: string, build: Build) {
  const journals = journalOf(root)
  const journal = journals.pending()!
  let result: Awaited<ReturnType<Build>>
  try {
    result = await build(root)
  } catch (error) {
    result = { ok: false, log: (error as Error).message }
  }
  if (!result.ok) {
    const skipped = journals.apply(journal, "before")
    journals.clear()
    return { ok: false as const, ...explain(result.log, root), skipped, files: [] as string[] }
  }
  journals.clear()
  return { ok: true as const, skipped: [] as string[], files: journal.ops.map((o) => o.path) }
}

export async function recoverSite(root: string, direction: "finish" | "undo", build: Build) {
  const journals = journalOf(root)
  const journal = journals.pending()
  if (!journal) throw new Invalid("there is nothing to recover")
  if (direction === "undo") {
    const skipped = journals.apply(journal, "before")
    journals.clear()
    return { ok: true as const, skipped, files: [] as string[] }
  }
  const skipped = journals.apply(journal, "after")
  if (skipped.length) {
    journals.apply(journal, "before")
    journals.clear()
    return { ok: false as const, problem: "files were edited since, so it was undone instead", skipped, files: [] as string[] }
  }
  return settle(root, build)
}
