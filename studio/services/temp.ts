/*
  Temporary folders, made and cleared in one place. A copy of the website links
  to the real node_modules, so clearing up never goes through a link: every link
  is taken off by itself first, and a node_modules that is a real folder stops it.
*/
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"

/** says who made a folder, so it is never guessed from its name */
export const MARK = ".rinverse-temp.json"
export type Mark = { tool: "rinverse"; pid: number; owner: string; made: string }

const live = new Set<string>()
const before = new Set<() => void>()
let hooked = false

const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b)
export const sameFolder = (a: string, b: string) => {
  try {
    return same(realpathSync.native(a), realpathSync.native(b))
  } catch {
    return same(resolve(a), resolve(b))
  }
}

const look = (path: string) => {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}

const real = (path: string) => {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}
/** is that path the folder itself, or somewhere under it */
const holds = (folder: string, path: string) => {
  const way = relative(real(folder), real(path))
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** takes a link away and leaves what it points to. anything that is not a link is left alone */
export function unlinkOnly(path: string) {
  const found = look(path)
  if (!found) return true
  if (!found.isSymbolicLink()) return false
  try {
    unlinkSync(path)
  } catch {
    // a junction on windows is removed as an empty folder
    try {
      rmdirSync(path)
    } catch {}
  }
  return !look(path)
}

/** takes every link under a folder off, without ever going into one */
function unlinkAll(folder: string): boolean {
  let clear = true
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    const found = look(path)
    if (!found) continue
    if (found.isSymbolicLink()) clear = unlinkOnly(path) && clear
    else if (found.isDirectory()) clear = unlinkAll(path) && clear
  }
  return clear
}

/** a checkout at any depth is someone's work. links are not gone into */
const holdsCheckout = (folder: string): boolean =>
  readdirSync(folder).some((name) => name === ".git" || (look(join(folder, name))?.isDirectory() === true && holdsCheckout(join(folder, name))))

/**
 * why a folder stays, or nothing when it may be removed. the one rule for
 * removing and for the list `bun run temp` shows before it does
 */
export function whyKept(folder: string): string | undefined {
  const found = look(folder)
  if (!found?.isDirectory() || found.isSymbolicLink()) return "not a plain folder"
  if (!sameFolder(dirname(resolve(folder)), tmpdir())) return "not directly in the temporary folder"
  // a name or what is inside never proves who made it: the mark does
  const mark = readMark(folder)
  if (!mark && !live.has(folder)) return "no ownership mark"
  if (mark && mark.pid !== process.pid && running(mark.pid)) return "in use right now"
  const modules = look(join(folder, "node_modules"))
  if (modules && !modules.isSymbolicLink()) return "holds a real node_modules"
  if (holds(folder, import.meta.path) || holds(folder, process.cwd())) return "this program runs from it"
  try {
    if (holdsCheckout(folder)) return "holds a git checkout"
  } catch {
    return "could not be read all the way"
  }
}

/** removes one folder that sits directly in the temporary folder. false when it is left as it was */
export function removeTemp(folder: string) {
  if (!look(folder)) {
    live.delete(folder)
    return true
  }
  // asked before anything is touched, so a folder that is kept is kept whole, links included
  if (whyKept(folder)) return false
  const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }
  try {
    if (!unlinkAll(folder)) return false
    // the mark goes last: a removal that stops halfway can still be finished later
    for (const name of readdirSync(folder)) if (name !== MARK) rmSync(join(folder, name), options)
    rmSync(folder, options)
  } catch {
    return false
  }
  live.delete(folder)
  return true
}

/** what runs before folders are cleared, such as stopping a build that still writes in one */
export const beforeClearing = (stop: () => void) => {
  before.add(stop)
  return () => void before.delete(stop)
}

export function clearTemp() {
  for (const stop of before) stop()
  // a program that was just ended lets go of its files a moment later
  const nap = new Int32Array(new SharedArrayBuffer(4))
  for (const folder of [...live]) for (let n = 0; !removeTemp(folder) && n < 20; n++) Atomics.wait(nap, 0, 0, 150)
}

export function makeTemp(prefix: string, owner = "") {
  const folder = mkdtempSync(join(tmpdir(), prefix))
  const mark: Mark = { tool: "rinverse", pid: process.pid, owner: owner && resolve(owner), made: new Date().toISOString() }
  writeFileSync(join(folder, MARK), JSON.stringify(mark))
  live.add(folder)
  if (!hooked) {
    hooked = true
    // also reached after a failure or process.exit()
    process.once("exit", clearTemp)
  }
  return folder
}

export function readMark(folder: string): Mark | undefined {
  try {
    const mark = JSON.parse(readFileSync(join(folder, MARK), "utf8"))
    if (mark?.tool === "rinverse" && Number.isInteger(mark.pid)) return mark
  } catch {}
}

export function running(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH"
  }
}

/** clears what an earlier run of this project could not: its own mark, and its maker is gone */
export function sweepTemp(owner: string, at = tmpdir()) {
  const gone: string[] = []
  for (const name of readdirSync(at)) {
    const folder = join(at, name)
    const mark = existsSync(join(folder, MARK)) ? readMark(folder) : undefined
    if (mark?.owner && sameFolder(mark.owner, owner) && !running(mark.pid) && removeTemp(folder)) gone.push(folder)
  }
  return gone
}

/** size and number of files, counting a link as a link and never what is behind it */
export function measure(folder: string): { bytes: number; files: number; links: { path: string; to: string }[] } {
  const total = { bytes: 0, files: 0, links: [] as { path: string; to: string }[] }
  const walk = (at: string) => {
    let names: string[] = []
    try {
      names = readdirSync(at)
    } catch {}
    for (const name of names) {
      const path = join(at, name)
      const found = look(path)
      if (!found) continue
      if (found.isSymbolicLink()) total.links.push({ path, to: readlinkSync(path) })
      else if (found.isDirectory()) walk(path)
      else {
        total.bytes += found.size
        total.files++
      }
    }
  }
  walk(folder)
  return total
}
