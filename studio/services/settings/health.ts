/*
  Reads everything once and says what does not add up. It changes nothing but its own
  last result, .studio/check.json: when it ran, and what it found.
*/
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { frontmatter } from "../../../scripts/writeups"
import { parseEntries } from "../../../src/lib/activity"
import { withUids } from "../../../src/lib/ctfd"
import { CONTENT_ROOTS, isContent } from "../../server/paths"
import { writeAtomic } from "../../server/store"
import { listBackups, pendingRecovery, requireIgnored, resolveBackupDir, verifyBackup } from "../backup"
import { interruptedIn } from "../journal"
import { practiceOf } from "../practice/service"
import { lostFrom } from "../publish"
import { ctfEvents } from "../writeups"
import { prefsOf } from "./preferences"
import { readSettings } from "./store"

const FILE = ".studio/check.json"
export type Finding = { what: string; looked: string; problems: string[] }
export type Health = { at: string; findings: Finding[] }

const walk = (root: string, path: string): string[] => existsSync(join(root, path))
  ? readdirSync(join(root, path), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(root, `${path}/${f.name}`) : f.isFile() ? [`${path}/${f.name}`] : [])) : []
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const why = (error: unknown) => (error as Error).message.split("\n")[0].slice(0, 200)

export function lastHealth(root: string): Health | null {
  try {
    const saved = JSON.parse(readFileSync(join(root, FILE), "utf8")) as Health
    return typeof saved.at === "string" && Array.isArray(saved.findings) ? saved : null
  } catch {
    return null
  }
}

export function checkHealth(root: string, backupDir: string, now: Date): Health {
  const findings: Finding[] = []
  const look = (what: string, run: (problems: string[]) => string) => {
    const problems: string[] = []
    let looked = ""
    try {
      looked = run(problems)
    } catch (error) {
      problems.push(why(error))
    }
    findings.push({ what, looked, problems })
  }
  const files = CONTENT_ROOTS.flatMap((top) => walk(root, top)).filter(isContent)
  const read = (path: string) => readFileSync(join(root, path), "utf8")

  look("data files", (problems) => {
    const list = files.filter((f) => f.startsWith("data/") && f.endsWith(".json"))
    for (const path of list) {
      try {
        const data: unknown = JSON.parse(read(path))
        if (!/^data\/activity\/[^/]+\.json$/.test(path)) continue
        const ids = parseEntries(data).map((e) => e.id)
        const twice = ids.filter((id, i) => ids.indexOf(id) !== i)
        if (twice.length) problems.push(`${path}: ${count(twice.length, "id")} used twice, like ${twice[0]}`)
      } catch (error) {
        problems.push(`${path}: ${why(error)}`)
      }
    }
    return count(list.length, "file")
  })
  look("write-ups", (problems) => {
    const list = files.filter((f) => /^(drafts|src\/content\/writeups)\/.*\.md$/.test(f) && !f.split("/").some((p) => p.startsWith("_")))
    for (const path of list) {
      try {
        const head = frontmatter(read(path))
        if (typeof head?.title !== "string" || !head.title) problems.push(`${path}: no title`)
      } catch (error) {
        problems.push(`${path}: ${why(error)}`)
      }
    }
    return count(list.length, "file")
  })
  look("private lists and what the site counts", (problems) => {
    const { platforms } = practiceOf(root, now)
    for (const p of platforms) if (p.lost) problems.push(`${p.name}: the site counts ${p.lost}, and your private list has fewer`)
    const lost = lostFrom(root, withUids(ctfEvents(root)))
    if (lost) problems.push(`solves of “${lost.name}” are on the site, and not in your private list`)
    return `${count(platforms.length, "platform")} and your competitions`
  })
  look("settings", (problems) => {
    const { data, problem } = readSettings(root)
    if (problem) problems.push(problem)
    problems.push(...prefsOf(data).wrong)
    return "1 file"
  })
  look("interrupted saves", (problems) => {
    if (pendingRecovery(root)) problems.push("a restore was interrupted. finish or undo it on the dashboard")
    const other = interruptedIn(root)
    if (other) problems.push(`something was interrupted: ${other}`)
    return "every kind of save"
  })
  look("newest backup", (problems) => {
    const dir = resolveBackupDir(root, backupDir)
    const [last] = listBackups(dir)
    if (!last) {
      problems.push("there is no backup yet")
      return "none"
    }
    return `${count(verifyBackup(dir, last.id).files.length, "copy")}, compared with their checksums`.replace("copys", "copies")
  })

  const result = { at: now.toISOString(), findings }
  requireIgnored(root, [FILE])
  writeAtomic(join(root, FILE), `${JSON.stringify(result, null, 2)}\n`)
  return result
}

/** how much room things take on this computer */
export function storageOf(root: string, backupDir: string) {
  const weigh = (list: string[], of = root) => ({ files: list.length, bytes: list.reduce((n, f) => n + statSync(join(of, f)).size, 0) })
  const backups = listBackups(resolveBackupDir(root, backupDir))
  return {
    drafts: weigh(walk(root, "drafts")),
    published: weigh(walk(root, "src/content/writeups")),
    data: weigh(walk(root, "data")),
    studio: weigh(walk(root, ".studio")),
    backups: { files: backups.length, bytes: backups.reduce((n, b) => n + b.bytes, 0), last: backups.at(0)?.created, first: backups.at(-1)?.created },
  }
}
