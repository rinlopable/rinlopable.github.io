/*
  Where your work is: still private, written here, waiting for you to commit and
  push, or seen on the live website. Studio never reads or runs git. It remembers
  what the public files looked like when you last said you had pushed, and says
  what differs since. "Verified live" only ever comes from asking the website.
*/
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import config from "../../astro.config"
import { writeupVersion } from "../../src/lib/writeup-version"
import { isContent, isTemporary, PRIVATE_DIR } from "../server/paths"
import { createSafeFs, type SafeFs } from "../server/safe-fs"
import { sha256, writeAtomic } from "../server/store"
import { type Get, onlyTo } from "./sync/net"
import { Invalid } from "./backup"
import { readBody } from "./checks"
import { statistics } from "./dashboard"
import { pathOf, usesIn } from "./media/refs"
import { listWriteups, PUBLISHED, solveList } from "./writeups"
import { snapshot } from "../server/snapshot"

/** the only folders a commit is ever suggested from */
const PUBLIC = ["src/content", "data", "public"]
const STATE = ".studio/publishing.json"
const VERSIONS = "writeups-version.json"

export type Pending = { path: string; change: "add" | "change" | "remove"; sha: string | null }
export type LiveState = "same" | "different" | "missing" | "online" | "gone" | "unknown" | "unreachable"
export type Checked = { state: LiveState; at: string; local: string | null; liveTitle?: string }
type State = { since: string; base: Record<string, string>; pushed: { at: string; paths: string[]; by?: "studio" }[]; checks: Record<string, Checked> }

/** what studio itself sent, newest first. read only: autopublish writes these */
type Sent = { pushed?: boolean; stage: string; at?: string; articles?: { id: string; version: string | null }[] }
function sentByStudio(root: string): Sent[] {
  const read = (path: string): unknown => {
    try {
      return JSON.parse(readFileSync(join(root, path), "utf8"))
    } catch {
      return undefined
    }
  }
  const current = read(".studio/publish-job.json") as Sent | undefined
  const earlier = read(".studio/publish-history.json")
  return [...(current ? [current] : []), ...(Array.isArray(earlier) ? (earlier as Sent[]) : [])].filter((j) => j.pushed)
}

function files(root: string, folder: string): string[] {
  if (!existsSync(join(root, folder))) return []
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((item) => {
    const path = `${folder}/${item.name}`
    if (item.name.startsWith(".") || path.toLowerCase().startsWith(PRIVATE_DIR.slice(0, -1))) return []
    if (item.isDirectory()) return files(root, path)
    // backups, temporary files and half-written ones are nobody's to commit
    // public/ is yours to fill, so anything finished in it counts
    return item.isFile() && (folder === "public" || folder.startsWith("public/") ? !isTemporary(item.name) : isContent(path)) ? [path] : []
  })
}

const current = (root: string) => Object.fromEntries(PUBLIC.flatMap((f) => files(root, f)).map((path) => [path, sha256(readFileSync(join(root, path)))]))

const save = (root: string, state: State) => writeAtomic(join(root, STATE), `${JSON.stringify(state, null, 1)}\n`)

export const publishingState = (...args: Parameters<typeof publishingStateNow>) => snapshot(() => publishingStateNow(...args))

/** the first time, what is there counts as where watching began, and studio says so */
function publishingStateNow(root: string, now: Date): State {
  if (existsSync(join(root, STATE))) {
    let kept: State | undefined
    try {
      kept = JSON.parse(readFileSync(join(root, STATE), "utf8")) as State
    } catch {}
    if (kept && typeof kept.base === "object" && kept.base && typeof kept.since === "string" && Array.isArray(kept.pushed ?? [])) {
      return { ...kept, pushed: kept.pushed ?? [], checks: kept.checks ?? {} }
    }
    throw new Invalid(`${STATE} is damaged, and was left as it is. move or delete it and studio starts watching again`)
  }
  const fresh = { since: now.toISOString(), base: current(root), pushed: [], checks: {} }
  save(root, fresh)
  return fresh
}

function pendingOf(state: State, now: Record<string, string>): Pending[] {
  return [...new Set([...Object.keys(state.base), ...Object.keys(now)])]
    .filter((path) => state.base[path] !== now[path])
    .sort()
    .map((path) => ({ path, change: now[path] === undefined ? "remove" : state.base[path] === undefined ? "add" : "change", sha: now[path] ?? null }))
}

/** a path inside PowerShell's single quotes, which also ends at the curly ones */
const quoted = (path: string) => `'${path.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`

export function commandsFor(pending: Pending[], message: string) {
  if (!pending.length) return []
  const paths = pending.map((p) => quoted(p.path)).join(" ")
  // git reads [ ] * ? in a name as a pattern unless it is told not to
  const literal = pending.some((p) => /[*?[\]]/.test(p.path)) ? "--literal-pathspecs " : ""
  return [
    "git status",
    `git ${literal}add -- ${paths}`,
    // naming the files again leaves anything you had staged before out of this commit
    `git ${literal}commit -m "${message.replace(/["`$\\\u201c\u201d\u201e]/g, "")}" -- ${paths}`,
    "git push",
  ]
}

/** a draft kept beside the published articles is never suggested */
const isDraft = (root: string, p: Pending) =>
  p.change !== "remove" && p.path.startsWith("src/content/") && p.path.endsWith(".md") && /^---\r?\n(?:(?!---).*\r?\n)*?draft:\s*true\b/.test(readFileSync(join(root, p.path), "utf8"))

const PICTURE = /\.(png|jpe?g|gif|webp|svg|avif)$/i

/**
 * Which of these pictures, among the public write-ups, no published text shows or
 * links to. `changes` is what is about to be written, so the answer is about the
 * text as it will be. A text that cannot be read shows nothing.
 */
export function unusedImages(root: string, paths: string[], changes: Map<string, Buffer | null> = new Map()) {
  const asked = paths.filter((p) => p.startsWith(`${PUBLISHED}/`) && PICTURE.test(p))
  if (!asked.length) return new Set<string>()
  const used = new Set<string>()
  for (const path of new Set([...files(root, PUBLISHED), ...changes.keys()])) {
    if (!path.startsWith(`${PUBLISHED}/`) || !path.endsWith(".md")) continue
    const content = changes.has(path) ? changes.get(path) : existsSync(join(root, path)) ? readFileSync(join(root, path)) : null
    const text = content?.toString("utf8")
    if (!text || /^\uFEFF?---\r?\n(?:(?!---).*\r?\n)*?draft:\s*true\b/.test(text)) continue
    try {
      for (const use of usesIn(text)) used.add(pathOf(path.slice(0, path.lastIndexOf("/")), use.target).toLowerCase())
    } catch {}
  }
  return new Set(asked.filter((p) => !used.has(p.toLowerCase())))
}

const folderOf = (path: string) => (path.endsWith("/index.md") ? path.slice(0, -"index.md".length) : null)
const belongs = (article: string, path: string) => path === article || (folderOf(article) !== null && path.startsWith(folderOf(article)!))

export const publishingView = (...args: Parameters<typeof publishingViewNow>) => snapshot(() => publishingViewNow(...args))

function publishingViewNow(root: string, now: Date) {
  const state = publishingState(root, now)
  const differs = pendingOf(state, current(root))
  const held = differs.filter((p) => isDraft(root, p)).map((p) => p.path)
  // a picture that was pasted and taken out again, or dropped there by hand
  const unused = [...unusedImages(root, differs.filter((p) => p.change !== "remove").map((p) => p.path))]
  const pending = differs.filter((p) => !held.includes(p.path) && !unused.includes(p.path))
  const writeups = listWriteups(root)
  const taken = new Set<string>()
  const sent = sentByStudio(root)
  const linked = new Map(solveList(root).filter((s) => s.writeup).map((s) => [s.writeup!, s.name]))

  const articles = writeups.map((w) => {
    const inSite = w.path.startsWith(`${PUBLISHED}/`)
    // an unpublished one still has its old address waiting to leave
    const gone = !inSite ? pending.filter((p) => p.change === "remove" && (p.path === `${PUBLISHED}/${w.id}.md` || p.path.startsWith(`${PUBLISHED}/${w.id}/`))) : []
    const waiting = inSite ? pending.filter((p) => belongs(w.path, p.path)) : gone
    waiting.forEach((p) => taken.add(p.path))
    const published = inSite && !w.draft
    const local = published ? writeupVersion(root, w.path) : null
    const check = state.checks[w.id]
    // the newest deployment of exactly what is here now
    const last = sent.find((j) => j.articles?.some((a) => a.id === w.id))
    const about = last?.articles!.find((a) => a.id === w.id)!.version === local
    const batch = state.pushed.findLast((b) => b.paths.includes(w.path))
    return {
      id: w.id,
      title: w.title,
      event: w.group.name,
      category: w.category,
      edited: w.edited,
      published: w.published,
      solve: linked.get(w.id),
      state: !published ? (gone.length ? "unpublishing" : "draft") : waiting.length ? "waiting" : "here",
      changes: w.working,
      waiting: waiting.length,
      /** the files as they are now went out: by studio, or by your word */
      pushedBy: published && !waiting.length && batch ? (batch.by ?? "you") : undefined,
      deploy: !about || waiting.length ? undefined : last!.stage === "deploying" ? ("deploying" as const) : last!.stage === "failed" ? ("failed" as const) : undefined,
      /** only about the version on disk now */
      live: check && check.local === local ? check : undefined,
    }
  })

  const others = pending.filter((p) => !taken.has(p.path))
  const kind = (path: string) => (path.startsWith("src/content/projects/") ? "projects" : path.startsWith("src/content/writeups/") ? "write-up folders" : path === "data/site-content.json" || path.startsWith("data/site-media/") ? "website words" : path.startsWith("data/") ? "solves and activity" : path.startsWith("public/") ? "website files" : "other content")
  const changed = articles.filter((a) => a.waiting)
  const message = changed.length === 1 ? `${changed[0].state === "unpublishing" ? "unpublish" : "writeup"}: ${changed[0].title.toLowerCase()}` : changed.length ? `writeups: ${changed.length} updates` : "site: update content"

  const noted = pending.filter((p) => p.change !== "remove" && p.path.startsWith("src/content/") && /\.mdx?$/.test(p.path))
    .filter((p) => readBody(readFileSync(join(root, p.path), "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---/, "")).comments.length > 0)
    .map((p) => p.path)

  return {
    noted,
    since: state.since,
    lastPushed: state.pushed.at(-1)?.at ?? null,
    pending: pending.map((p) => ({ ...p, article: articles.find((a) => a.waiting && (p.path.startsWith(`${PUBLISHED}/${a.id}/`) || p.path === `${PUBLISHED}/${a.id}.md`))?.title })),
    others: [...Map.groupBy(others, (p) => kind(p.path))].map(([label, list]) => ({ label, n: list.length })),
    commands: commandsFor(pending, message),
    held,
    unused,
    articles,
    site: config.site!,
  }
}

/** only what is still exactly as you were shown it */
export function markPushed(root: string, now: Date, shown: { path: string; sha: string | null }[], by?: "studio") {
  const state = publishingState(root, now)
  const disk = current(root)
  const paths: string[] = []
  for (const { path, sha } of shown) {
    if ((disk[path] ?? null) !== sha || (state.base[path] ?? null) === sha) continue
    if (sha === null) delete state.base[path]
    else state.base[path] = sha
    paths.push(path)
  }
  if (paths.length) {
    state.pushed = [...state.pushed, { at: now.toISOString(), paths, ...(by && { by }) }].slice(-50)
    save(root, state)
  }
  return { marked: paths.length, left: shown.length - paths.length }
}

/* the live website */


/** reads public pages of your own website. nothing about your files is sent */
export async function checkLive(root: string, now: Date, ids: string[], get: Get) {
  publishingState(root, now)
  const writeups = listWriteups(root)
  const site = new URL(config.site!)
  // your website and nothing else, however it answers
  const only = onlyTo(site.origin, 0, get)
  const ask = (path: string) => only(new URL(path, site).href, { cache: "no-store", signal: AbortSignal.timeout(10_000) })

  type Listed = Record<string, { version?: unknown; title?: unknown }>
  let listed = null as Listed | null
  let reached = true
  try {
    const response = await ask(`/${VERSIONS}`)
    if (response.ok) {
      const found = (await response.json()) as unknown
      if (found && typeof found === "object" && !Array.isArray(found)) listed = found as Listed
    } else if (response.status !== 404) reached = false
  } catch (error) {
    // an answer that is not json still means the site is there
    if (!(error instanceof SyntaxError)) reached = false
  }

  const results: Record<string, Checked> = {}
  for (const id of ids) {
    const w = writeups.find((x) => x.id === id)
    if (!w) continue
    const published = w.path.startsWith(`${PUBLISHED}/`) && !w.draft
    const local = published ? writeupVersion(root, w.path) : null
    const found = listed?.[id]
    let result: LiveState
    if (!reached) result = "unreachable"
    else if (listed) result = published ? (!found ? "missing" : found.version === local ? "same" : "different") : found ? "online" : "gone"
    else if (!published) result = "unknown"
    else {
      // the site cannot say which version it has. a page that answers proves nothing
      try {
        result = (await ask(`/writeups/${id}/`)).status === 404 ? "missing" : "unknown"
      } catch {
        result = "unreachable"
      }
    }
    results[id] = { state: result, at: now.toISOString(), local, ...(result === "different" && typeof found?.title === "string" && found.title !== w.title && { liveTitle: found.title }) }
  }
  // read again: something else may have been saved while the site was asked
  const state = publishingState(root, now)
  Object.assign(state.checks, results)
  save(root, state)
  return results
}

/* what publishing changes in the website's numbers */

export function effects(root: string, changes: Map<string, Buffer | null>, now: Date) {
  const fs = createSafeFs(root)
  const inScope: Record<string, (path: string) => boolean> = {
    writeups: (p) => /^(src\/content\/writeups|drafts)\/.+\.(md|yaml)$/.test(p),
    activity: (p) => /^data\/activity\/[^/]+\.json$/.test(p),
    solved: (p) => /^data\/solved\/[^/]+\.json$/.test(p),
    competitions: (p) => p === "data/competitions.json",
    practice: (p) => p === "data/practice.json",
  }
  const after: SafeFs = {
    ...fs,
    list: (scope) => [...new Set([...fs.list(scope), ...[...changes.keys()].filter((p) => inScope[scope]?.(p))])].filter((p) => changes.get(p) !== null).sort(),
    read: (scope, path) => changes.get(path)?.toString("utf8") ?? fs.read(scope, path),
    modified: (scope, path) => (changes.has(path) ? now : fs.modified(scope, path)),
  }
  const count = (from: SafeFs) => {
    const numbers = statistics(from, now)
    return { practice: numbers.totals.practice, competition: numbers.totals.competitions, activity: Object.values(numbers.activity).reduce((n, v) => n + v, 0) }
  }
  const was = count(fs)
  const will = count(after)
  return (["practice", "competition", "activity"] as const).map((key) => ({ key, from: was[key], to: will[key] }))
}

