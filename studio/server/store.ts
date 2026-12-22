/*
  The only way studio changes project files. Every change names the version it
  read, is written atomically, and nothing is ever deleted outright.

  All of it is synchronous on purpose: between "is this still the version I
  read?" and the rename, no other studio request can run.
*/
import { createHash, randomBytes } from "node:crypto"
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { isContent, linked, NotAllowed } from "./paths"

export class Conflict extends Error {}

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex")

/** written beside the target and renamed over it: whole, or not at all */
export function writeAtomic(target: string, data: string | Uint8Array) {
  mkdirSync(dirname(target), { recursive: true })
  const temp = `${target}.${randomBytes(6).toString("hex")}.studio-tmp`
  try {
    writeFileSync(temp, data, { flag: "wx" })
    const handle = openSync(temp, "r+")
    fsyncSync(handle)
    closeSync(handle)
    renameSync(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function createStore(root: string) {
  const base = resolve(root)

  function locate(path: string) {
    if (!isContent(path) || linked(base, path)) throw new NotAllowed(path)
    return join(base, path)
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

  const inStudio = (...parts: string[]) => join(base, ".studio", ...parts)

  return {
    hash,
    read: (path: string) => readFileSync(locate(path)),

    /** `expect` is the hash you read, or null for a file that must not exist yet */
    write(path: string, data: string | Uint8Array, { expect }: { expect: string | null }) {
      expectVersion(path, expect)
      writeAtomic(locate(path), data)
      return sha256(data)
    },

    /** moves a file to .studio/trash and returns what `untrash` needs */
    trash(path: string, expect: string) {
      expectVersion(path, expect)
      const id = `${Date.now()}-${randomBytes(4).toString("hex")}`
      mkdirSync(inStudio("trash", id), { recursive: true })
      writeFileSync(inStudio("trash", id, "path.txt"), path)
      renameSync(locate(path), inStudio("trash", id, "file"))
      return id
    },

    untrash(id: string) {
      if (!/^\d+-[0-9a-f]{8}$/.test(id)) throw new NotAllowed(id)
      const path = readFileSync(inStudio("trash", id, "path.txt"), "utf8")
      expectVersion(path, null)
      mkdirSync(dirname(locate(path)), { recursive: true })
      renameSync(inStudio("trash", id, "file"), locate(path))
      rmSync(inStudio("trash", id), { recursive: true })
    },

    /** renames a file; never onto another one */
    move(from: string, to: string) {
      if (hash(to) !== null) throw new Conflict(`${to} already exists`)
      mkdirSync(dirname(locate(to)), { recursive: true })
      renameSync(locate(from), locate(to))
    },

    /** where a trashed file came from */
    trashedPath(id: string) {
      if (!/^\d+-[0-9a-f]{8}$/.test(id)) throw new NotAllowed(id)
      return readFileSync(inStudio("trash", id, "path.txt"), "utf8")
    },

    /** keeps the current version, once per distinct content */
    snapshot(path: string, now: Date) {
      const data = readFileSync(locate(path))
      const short = sha256(data).slice(0, 12)
      const folder = inStudio("history", path)
      if (existsSync(folder) && readdirSync(folder).some((name) => name.endsWith(`-${short}`))) return
      writeAtomic(join(folder, `${now.toISOString().replaceAll(/[:.]/g, "")}-${short}`), data)
    },

    snapshots(path: string) {
      locate(path)
      const folder = inStudio("history", path)
      return existsSync(folder) ? readdirSync(folder).sort().reverse() : []
    },
  }
}
