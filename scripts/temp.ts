/*
  bun run temp            lists temporary folders left by this project. changes nothing.
  bun run temp --all      the same, with every folder on its own line.
  bun run temp --remove   removes the ones that are proved to be this project's.
*/
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { PREVIEW_CONFIG } from "../studio/services/site/preview"
import { measure, readMark, removeTemp, running, sameFolder } from "../studio/services/temp"

const ROOT = resolve(import.meta.dirname, "..")
/** only says what to look at. a name never proves who made a folder */
const LOOK = /^(rinverse-|studio-|rin-|activity-|comp-|ctfd-|frontmatter-|solved-cli-)/

/*
  folders from before the mark. a name only picks which test to ask about: the
  proof is a made-up value that only that test writes into its files.
*/
const FIXTURES: [RegExp, string, string][] = [
  [/^activity-pwn-/, "private/accounts.json", '"somebody"'],
  [/^activity-sync-/, "private/accounts.json", '"secretname"'],
  [/^(ctfd|comp)-/, "competitions.json", '"Demo CTF"'],
  [/^solved-cli-/, "private/picoctf-solved.json", '"Old One"'],
  [/^frontmatter-/, "ctf/c0/index.md", "title: T0"],
]

/** a copy of this website has its cat in it, and nothing else does */
const hasCopy = (folder: string) =>
  ["", ...readdirSync(folder)].some((sub) => existsSync(join(folder, sub, "src/components/CatArt.astro")))

function fixture(folder: string) {
  const name = folder.slice(tmpdir().length + 1)
  for (const [prefix, file, marker] of FIXTURES) {
    const at = join(folder, file)
    if (prefix.test(name) && existsSync(at) && readFileSync(at, "utf8").includes(marker)) return "holds this project's made-up test data"
  }
  if (/^(studio|rin|rinverse)-/.test(name) && hasCopy(folder)) return "holds a test copy of this website"
}

function proof(folder: string, links: { path: string; to: string }[]) {
  const mark = readMark(folder)
  if (mark) {
    if (running(mark.pid)) return { ok: false, why: "in use right now" }
    if (!mark.owner || sameFolder(mark.owner, ROOT)) return { ok: true, why: "carries rinverse's own mark" }
    return { ok: false, why: "made by a copy of the project somewhere else" }
  }
  if (links.some((l) => l.path === join(folder, "node_modules") && sameFolder(l.to, join(ROOT, "node_modules")))) {
    return { ok: true, why: "links to this project's node_modules" }
  }
  const config = join(folder, "preview.config.mjs")
  if (existsSync(config) && readFileSync(config, "utf8") === PREVIEW_CONFIG) return { ok: true, why: "holds studio's preview config" }
  const known = fixture(folder)
  if (known) return { ok: true, why: known }
  return { ok: false, why: "nothing proves it is from this project" }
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
    return { folder, ...what, ...proof(folder, what.links) }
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
