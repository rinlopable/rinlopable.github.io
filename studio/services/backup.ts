/*
  Backups are plain folders outside the repository:

    rinverse-backups/2026-12-22_101500/manifest.json   what is in it, with checksums
    rinverse-backups/2026-12-22_101500/files/...       copies, laid out like the project

  One is built under a ".partial" name and renamed only when complete, so a
  failed one can never be mistaken for, or damage, a good one. Nothing here
  deletes a finished backup.
*/
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { CAPTURES, CONTENT_ROOTS, isContent, linked, NotAllowed, PRIVATE_DIR } from "../server/paths"
import { Conflict, createStore, rename, sha256, writeAtomic } from "../server/store"
import { readSettings } from "./settings/store"

export class Invalid extends Error {}
/** one of your files is damaged: the answer points at backups */
export class Damaged extends Invalid {
  backups = true
}

export type Kind = "manual" | "auto" | "before-restore" | "before-delete" | "before-publish" | "before-competitions" | "before-practice" | "before-media" | "before-site"
export type Manifest = {
  version: 1
  id: string
  created: string
  kind: Kind
  count: number
  bytes: number
  files: { path: string; size: number; sha256: string }[]
  /** found but deliberately left out */
  excluded: string[]
}

const ID = /^\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?$/

/** STUDIO_BACKUP_DIR, then .studio/settings.json, then Documents */
export function backupDirSetting(root: string) {
  if (process.env.STUDIO_BACKUP_DIR) return process.env.STUDIO_BACKUP_DIR
  const { backupDir } = readSettings(root).data
  if (typeof backupDir === "string" && backupDir) return backupDir
  return join(process.env.USERPROFILE ?? homedir(), "Documents", "rinverse-backups")
}

/** where a path really is, following links in whatever part of it already exists */
function real(path: string): string {
  if (existsSync(path)) return realpathSync.native(path)
  const parent = dirname(path)
  return parent === path ? path : join(real(parent), path.slice(parent.length).replace(/^[\\/]+/, ""))
}

export function resolveBackupDir(root: string, dir: string) {
  if (!isAbsolute(dir)) throw new Invalid("the backup folder must be an absolute path")
  const from = relative(real(resolve(root)), real(resolve(dir)))
  if (from === "" || (from.split(/[\\/]/)[0] !== ".." && !isAbsolute(from))) {
    throw new Invalid("the backup folder must be outside the project")
  }
  return resolve(dir)
}

/** every content file in the project, and what was skipped */
function contentFiles(root: string) {
  const files: string[] = []
  const excluded: string[] = []
  const walk = (path: string) => {
    for (const item of readdirSync(join(root, path), { withFileTypes: true })) {
      const at = `${path}/${item.name}`
      if (item.isSymbolicLink()) excluded.push(at)
      else if (item.isDirectory()) walk(at)
      else if (isContent(at)) files.push(at)
      else excluded.push(at)
    }
  }
  for (const top of CONTENT_ROOTS) if (existsSync(join(root, top)) && !linked(root, top)) walk(top)
  if (existsSync(join(root, CAPTURES)) && !linked(root, CAPTURES)) files.push(CAPTURES)
  return { files: files.sort(), excluded: excluded.sort() }
}

const stamp = (d: Date) => {
  const two = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
}

type Create = { root: string; dir: string; kind: Kind; now: Date; onFile?: (path: string) => void }

export function createBackup({ root, dir, kind, now, onFile }: Create): Manifest {
  const target = resolveBackupDir(root, dir)
  mkdirSync(target, { recursive: true })

  let id = stamp(now)
  for (let n = 2; existsSync(join(target, id)) || existsSync(join(target, `${id}.partial`)); n++) id = `${stamp(now)}-${n}`
  const partial = join(target, `${id}.partial`)

  try {
    const { files, excluded } = contentFiles(root)
    mkdirSync(join(partial, "files"), { recursive: true })
    const made = new Set<string>()
    const copied = files.map((path) => {
      // the walk above met no link on the way to it, so it is read straight
      const data = readFileSync(join(root, path))
      const copy = join(partial, "files", path)
      const folder = dirname(copy)
      if (!made.has(folder)) made.add((mkdirSync(folder, { recursive: true }), folder))
      writeFileSync(copy, data)
      const hash = sha256(data)
      if (sha256(readFileSync(copy)) !== hash) throw new Error(`the copy of ${path} does not match`)
      onFile?.(path)
      return { path, size: data.length, sha256: hash }
    })
    const manifest: Manifest = {
      version: 1,
      id,
      created: now.toISOString(),
      kind,
      count: copied.length,
      bytes: copied.reduce((sum, f) => sum + f.size, 0),
      files: copied,
      excluded,
    }
    writeAtomic(join(partial, "manifest.json"), JSON.stringify(manifest, null, 2))
    rename(partial, join(target, id))
    return manifest
  } catch (error) {
    // only ever this run's own unfinished folder
    rmSync(partial, { recursive: true, force: true })
    throw error
  }
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** the first time studio is opened on a day with unsaved changes */
export function dailyBackup({ root, dir, now }: { root: string; dir: string; now: Date }) {
  const { last, changed } = backupStatus(root, dir)
  if (changed === 0 || (last && sameDay(new Date(last), now))) return null
  return createBackup({ root, dir, kind: "auto", now })
}

function readManifest(dir: string, id: string): Manifest {
  const file = join(dir, id, "manifest.json")
  if (!ID.test(id) || !existsSync(file)) throw new Invalid(`no such backup: ${id}`)
  const data = JSON.parse(readFileSync(file, "utf8")) as Manifest
  if (data.version !== 1 || !Array.isArray(data.files)) throw new Invalid(`${id} has a manifest studio cannot read`)
  return data
}

/** finished backups, newest first; anything else in the folder is ignored */
export function listBackups(dir: string) {
  if (!existsSync(dir)) return []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    // a file where the folder should be, or a drive that says no: the page still opens,
    // and says nothing has a copy. backing up is where the reason is told
    return []
  }
  return names
    .filter((id) => ID.test(id))
    .flatMap((id) => {
      try {
        const { created, kind, count, bytes } = readManifest(dir, id)
        return [{ id, created, kind, count, bytes }]
      } catch {
        return []
      }
    })
    .sort((a, b) => b.created.localeCompare(a.created) || b.id.localeCompare(a.id))
}

/** every listed file is allowed, present and unchanged */
export function verifyBackup(dir: string, id: string) {
  const manifest = readManifest(dir, id)
  for (const { path, sha256: hash } of manifest.files) {
    if (typeof path !== "string" || !isContent(path)) throw new NotAllowed(String(path))
    const inside = join(dir, id, "files")
    if (linked(inside, path)) throw new NotAllowed(path)
    if (!existsSync(join(inside, path)) || sha256(readFileSync(join(inside, path))) !== hash) {
      throw new Invalid(`checksum mismatch: ${path} in backup ${id} is damaged or missing`)
    }
  }
  return manifest
}

export function backupStatus(root: string, dir: string) {
  const latest = listBackups(resolveBackupDir(root, dir)).at(0)
  const saved = new Map(latest ? readManifest(dir, latest.id).files.map((f) => [f.path, f.sha256]) : [])
  const store = createStore(root)
  const changed = contentFiles(root).files.filter((path) => store.hash(path) !== saved.get(path)).length
  return { last: latest?.created ?? null, changed }
}

export function planRestore(root: string, dir: string, id: string) {
  const manifest = verifyBackup(resolveBackupDir(root, dir), id)
  const store = createStore(root)
  const add: string[] = []
  const replace: string[] = []
  const versions: [string, string | null][] = []
  let same = 0
  for (const file of manifest.files) {
    const current = store.hash(file.path)
    if (current === file.sha256) same++
    else {
      ;(current === null ? add : replace).push(file.path)
      versions.push([file.path, current])
    }
  }
  const inBackup = new Set(manifest.files.map((f) => f.path))
  return {
    id,
    created: manifest.created,
    add,
    replace,
    same,
    // a restore never removes anything
    untouched: contentFiles(root).files.filter((path) => !inBackup.has(path)),
    token: sha256(JSON.stringify([id, manifest.files, versions])),
  }
}

type Journal = { backup: string; safety: string; add: string[]; replace: string[]; started: string }

const journalFile = (root: string) => join(root, ".studio", "journal", "restore.json")

/** a restore that started and never finished */
export const pendingRecovery = (root: string): Journal | null =>
  existsSync(journalFile(root)) ? (JSON.parse(readFileSync(journalFile(root), "utf8")) as Journal) : null

/** private and draft files are only written where git is told to look away */
export function requireIgnored(root: string, paths: string[]) {
  const file = join(root, ".gitignore")
  const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : []
  for (const [prefix, rule] of [[PRIVATE_DIR, PRIVATE_DIR], ["drafts/", "/drafts/"], [".studio/", "/.studio/"]]) {
    if (paths.some((p) => p.startsWith(prefix)) && !lines.includes(rule)) {
      throw new Invalid(`add "${rule}" to .gitignore first; nothing was written`)
    }
  }
}

/**
 * A restore never removes a draft, so what was captured after the backup was made
 * stays on the list too. Done once everything is in place: stopped before that, the
 * longer list is still in the safety backup.
 */
function keepLaterCaptures(root: string, dir: string, safety: string) {
  const list = (file: string): { key: string }[] => {
    try {
      const found = JSON.parse(readFileSync(file, "utf8"))
      return Array.isArray(found) ? found : []
    } catch {
      return []
    }
  }
  const before = list(join(dir, safety, "files", CAPTURES))
  const restored = list(join(root, CAPTURES))
  const later = before.filter((c) => !restored.some((r) => r.key === c.key))
  if (later.length) writeAtomic(join(root, CAPTURES), `${JSON.stringify([...restored, ...later], null, 1)}\n`)
}

type Restore = { root: string; dir: string; id: string; token: string; now: Date; onFile?: (path: string) => void }

export function restore({ root, dir, id, token, now, onFile }: Restore) {
  if (pendingRecovery(root)) throw new Conflict("an earlier restore was interrupted. finish or undo it first")
  const plan = planRestore(root, dir, id)
  if (plan.token !== token) throw new Conflict("files changed since the preview. look at it again")
  const paths = [...plan.replace, ...plan.add]
  requireIgnored(root, paths)

  const safety = createBackup({ root, dir, kind: "before-restore", now })
  const before = new Map(safety.files.map((f) => [f.path, f.sha256]))
  const journal: Journal = { backup: id, safety: safety.id, add: plan.add, replace: plan.replace, started: now.toISOString() }
  writeAtomic(journalFile(root), JSON.stringify(journal))

  const store = createStore(root)
  try {
    for (const path of paths) {
      store.write(path, readFileSync(join(dir, id, "files", path)), { expect: before.get(path) ?? null, repair: true })
      onFile?.(path)
    }
  } catch (error) {
    recover(root, dir, "undo")
    throw error
  }
  rmSync(journalFile(root))
  keepLaterCaptures(root, dir, safety.id)
  return { restored: paths.length, safety: safety.id }
}

/** completes or reverses an interrupted restore, leaving alone anything edited since */
export function recover(root: string, dir: string, action: "finish" | "undo") {
  const journal = pendingRecovery(root)
  if (!journal) throw new Invalid("there is nothing to recover")
  const hashes = (id: string) => new Map(verifyBackup(dir, id).files.map((f) => [f.path, f.sha256]))
  const wanted = hashes(journal.backup)
  const original = hashes(journal.safety)
  const [goal, other, source] = action === "finish" ? [wanted, original, journal.backup] : [original, wanted, journal.safety]

  const store = createStore(root)
  const skipped: string[] = []
  for (const path of [...journal.replace, ...journal.add]) {
    const current = store.hash(path)
    const target = goal.get(path) ?? null
    if (current === target) continue
    // neither side of the restore wrote this: someone edited it, so it stays
    if (current !== (other.get(path) ?? null)) skipped.push(path)
    else if (target === null) store.trash(path, current!, { repair: true })
    else store.write(path, readFileSync(join(dir, source, "files", path)), { expect: current, repair: true })
  }
  rmSync(journalFile(root))
  if (action === "finish") keepLaterCaptures(root, dir, journal.safety)
  return { action, skipped, safety: journal.safety }
}
