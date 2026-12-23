/*
  bun run temp            lists temporary folders left by this project. changes nothing.
  bun run temp --all      the same, with every folder on its own line.
  bun run temp --remove   removes the ones with this project's mark, and nothing else.
*/
import { existsSync, lstatSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { measure, readMark, removeTemp, sameFolder, whyKept } from "../studio/services/temp"

const ROOT = resolve(import.meta.dirname, "..")
/** only says what to look at. a name never proves who made a folder */
const LOOK = /^(rinverse-|studio-|rin-|activity-|comp-|ctfd-|frontmatter-|solved-cli-)/

function proof(folder: string) {
  const kept = whyKept(folder)
  if (kept) return { ok: false, why: kept }
  const owner = readMark(folder)!.owner
  if (owner && !sameFolder(owner, ROOT)) return { ok: false, why: "made by a copy of the project somewhere else" }
  return { ok: true, why: "carries rinverse's own mark" }
}

const size = (bytes: number) => (bytes < 1e6 ? `${(bytes / 1e3).toFixed(0)} KB` : `${(bytes / 1e6).toFixed(1)} MB`)
const remove = process.argv.includes("--remove")
const found = readdirSync(tmpdir())
  .filter((name) => LOOK.test(name) || existsSync(join(tmpdir(), name, ".rinverse-temp.json")))
  .map((name) => join(tmpdir(), name))
  .filter((folder) => {
    try {
      const info = lstatSync(folder)
      return info.isDirectory() && !info.isSymbolicLink()
    } catch {
      return false
    }
  })
  .map((folder) => {
    const what = measure(folder)
    return { folder, ...what, ...proof(folder) }
  })

console.log(`in ${tmpdir()}\n`)
// every folder with --all, otherwise the large ones and a summary of the rest
for (const f of process.argv.includes("--all") ? found : found.filter((f) => f.bytes > 20e6)) {
  console.log(`${f.ok ? "can go " : "keep   "} ${size(f.bytes).padStart(9)}  ${String(f.files).padStart(5)} files  ${f.folder.slice(tmpdir().length + 1)}  (${f.why}${f.links.length ? `, ${f.links.length} link` : ""})`)
}
const groups = new Map<string, { n: number; bytes: number }>()
for (const f of found) {
  const key = `${f.ok ? "can go" : "keep  "}  ${f.folder.slice(tmpdir().length + 1).replace(/-[^-]*$/, "-*")}`
  const g = groups.get(key) ?? { n: 0, bytes: 0 }
  groups.set(key, { n: g.n + 1, bytes: g.bytes + f.bytes })
}
console.log("\nby kind:")
for (const [key, g] of [...groups].sort((a, b) => b[1].bytes - a[1].bytes)) console.log(`  ${String(g.n).padStart(5)} x  ${size(g.bytes).padStart(9)}  ${key}`)
const sure = found.filter((f) => f.ok)
console.log(`\n${found.length} folders looked at. ${sure.length} can go, ${size(sure.reduce((n, f) => n + f.bytes, 0))} in all. sizes never count what a link points to.`)

if (!remove) console.log("nothing was changed. to remove the ones marked \"can go\": bun run temp --remove")
else {
  let done = 0
  for (const f of sure) {
    if (removeTemp(f.folder)) done++
    else console.log(`could not remove ${f.folder}`)
  }
  console.log(`removed ${done} of ${sure.length}.`)
}
