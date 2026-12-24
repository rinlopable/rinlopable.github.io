/*
  The only way studio changes project files. Every change names the version it
  read, is written atomically, and nothing of yours is ever deleted outright.

  All of it is synchronous on purpose: between "is this still the version I
  read?" and the rename, no other studio request can run.
*/
import { createHash, randomBytes } from "node:crypto"
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { damaged, hasShape, textProblem } from "../../src/lib/shapes"
import { Damaged } from "../services/backup"
import { CAPTURES, isContent, linked, NotAllowed } from "./paths"
import { forget } from "./snapshot"

export class Conflict extends Error {}

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex")

/**
 * On Windows a virus scanner or indexer can hold a file it just saw for a moment,
 * and renaming it fails until it lets go. Worth a second of patience, no more.
 */
export function rename(from: string, to: string) {
  for (let wait = 10; ; wait *= 2) {
    try {
      return renameSync(from, to)
    } catch (error) {
      if (wait > 640 || !["EPERM", "EBUSY", "EACCES"].includes((error as { code?: string }).code ?? "")) throw error
      Bun.sleepSync(wait)
    }
  }
}

/** written beside the target and renamed over it: whole, or not at all */
export function writeAtomic(target: string, data: string | Uint8Array) {
  forget()
  mkdirSync(dirname(target), { recursive: true })
  const temp = `${target}.${randomBytes(6).toString("hex")}.studio-tmp`
  try {
    writeFileSync(temp, data, { flag: "wx" })
    const handle = openSync(temp, "r+")
    fsyncSync(handle)
    closeSync(handle)
    rename(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
}

/**
 * Studio's own notes (not your content) may be started over when damaged, but
 * what was there is kept beside it first. Does nothing while `fine` can read it.
 */
export function setAside(file: string, fine: (data: unknown) => boolean) {
  if (!existsSync(file)) return
  try {
    if (fine(JSON.parse(readFileSync(file, "utf8")))) return
  } catch {}
  rename(file, `${file}.damaged-${new Date().toISOString().replaceAll(/[:.]/g, "")}`)
}

const held = new Map<string, { ids: string[]; paths: Set<string> }>()

/**
 * While a build runs with approved files in place, only drafts and studio's own
 * notes change, and nothing of what is going out. Returns how to let go.
 */
export function hold(root: string, ids: string[], paths: string[]) {
  const base = resolve(root)
  held.set(base, { ids, paths: new Set(paths) })
  return () => void held.delete(base)
}
export const isHeld = (root: string) => held.has(resolve(root))
/** for recovery, which takes over from a publish that never finished */
export const letGo = (root: string) => void held.delete(resolve(root))

export function createStore(root: string) {
  const base = resolve(root)

  function locate(path: string) {
    if (!isContent(path) || linked(base, path)) throw new NotAllowed(path)
    return join(base, path)
  }

  /** where a change is about to be made */
  function changing(path: string) {
    forget()
    const going = held.get(base)
    if (!going || path === CAPTURES) return locate(path)
    const mine = path.startsWith("drafts/") && !going.paths.has(path) && !going.ids.some((id) => path === `drafts/${id}.md` || path.startsWith(`drafts/${id}/`) || path.startsWith(`drafts/_working/${id}/`))
    if (!mine) throw new Conflict("this is part of what is being published right now. try again when the build is done")
    return locate(path)
  }

  /** null when there is no such file */
  const hash = (path: string) => {
    const at = locate(path)
    return existsSync(at) ? sha256(readFileSync(at)) : null
  }

  function expectVersion(path: string, expect: string | null) {
    if (hash(path) !== expect) {
      throw new Conflict(`${path} changed since it was opened. nothing was written`)
    }
  }

  /** refuses to go on while a data file is damaged: writing would lose what is in it */
  function sound(path: string) {
    const at = locate(path)
    if (!hasShape(path) || !existsSync(at)) return
    const problem = textProblem(path, readFileSync(at, "utf8"))
    if (problem) throw new Damaged(damaged(path, problem))
  }

  const inStudio = (...parts: string[]) => join(base, ".studio", ...parts)

  return {
    hash,
    sound,
    read: (path: string) => readFileSync(locate(path)),

    /** `expect` is the hash you read, or null for a file that must not exist yet */
    write(path: string, data: string | Uint8Array, { expect, repair }: { expect: string | null; repair?: boolean }) {
      expectVersion(path, expect)
      if (!repair) sound(path)
      writeAtomic(changing(path), data)
      return sha256(data)
    },

    /** takes back a file that was only just added, and only while it is still the same */
    unwrite(path: string, expect: string) {
      expectVersion(path, expect)
      rmSync(changing(path), { maxRetries: 10, retryDelay: 50 })
    },

    /** moves a file to .studio/trash and returns what `untrash` needs */
    trash(path: string, expect: string, { repair }: { repair?: boolean } = {}) {
      expectVersion(path, expect)
      if (!repair) sound(path)
      changing(path)
      const id = `${Date.now()}-${randomBytes(4).toString("hex")}`
      mkdirSync(inStudio("trash", id), { recursive: true })
      writeFileSync(inStudio("trash", id, "path.txt"), path)
      rename(locate(path), inStudio("trash", id, "file"))
      return id
    },

    untrash(id: string) {
      if (!/^\d+-[0-9a-f]{8}$/.test(id)) throw new NotAllowed(id)
      const path = readFileSync(inStudio("trash", id, "path.txt"), "utf8")
      expectVersion(path, null)
      mkdirSync(dirname(changing(path)), { recursive: true })
      rename(inStudio("trash", id, "file"), locate(path))
      rmSync(inStudio("trash", id), { recursive: true })
    },

    /** renames a file; never onto another one */
    move(from: string, to: string) {
      if (hash(to) !== null) throw new Conflict(`${to} already exists`)
      mkdirSync(dirname(changing(to)), { recursive: true })
      rename(changing(from), locate(to))
    },

    /** where a trashed file came from */
    trashedPath(id: string) {
      if (!/^\d+-[0-9a-f]{8}$/.test(id)) throw new NotAllowed(id)
      return readFileSync(inStudio("trash", id, "path.txt"), "utf8")
    },

    /** keeps the current version, once per distinct content */
    snapshot(path: string, now: Date, kind?: string) {
      const data = readFileSync(locate(path))
      const short = sha256(data).slice(0, 12)
      const folder = inStudio("history", path)
      if (existsSync(folder) && readdirSync(folder).some((name) => name.split(".")[0].endsWith(`-${short}`))) return
      writeAtomic(join(folder, `${now.toISOString().replaceAll(/[:.]/g, "")}-${short}${kind ? `.${kind}` : ""}`), data)
    },

    snapshots(path: string) {
      locate(path)
      const folder = inStudio("history", path)
      return existsSync(folder) ? readdirSync(folder).filter((n) => !n.endsWith(".studio-tmp")).sort().reverse() : []
    },

    readSnapshot(path: string, name: string) {
      locate(path)
      if (!/^\d{4}-\d\d-\d\dT\d{9}Z-[0-9a-f]{12}(\.\w+)?$/.test(name)) throw new NotAllowed(name)
      return readFileSync(inStudio("history", path, name))
    },

    /** history follows a file to its new address */
    moveHistory(from: string, to: string) {
      locate(from)
      locate(to)
      const source = inStudio("history", from)
      const target = inStudio("history", to)
      if (!existsSync(source) || existsSync(target)) return
      mkdirSync(dirname(target), { recursive: true })
      rename(source, target)
    },
  }
}
