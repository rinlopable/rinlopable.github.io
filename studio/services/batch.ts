/*
  Several write-ups published as one change. Each is planned with the same rules
  as a single publish, one after another on a private copy of the content, so
  what they share (event details, solve lists, the calendar) adds up exactly as
  if you had published them in turn. Then it is one transaction and one build.

  Nothing is left out on your behalf: an article with a problem stops the whole
  batch until you fix it or take it out yourself.
*/
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { Conflict, createStore, sha256 } from "../server/store"
import { Invalid, requireIgnored } from "./backup"
import type { Check } from "./checks"
import type { Changes } from "./journal"
import { type Build, plan, ready, send, type Request } from "./publish"
import { effects } from "./publishing"
import { listWriteups, prune } from "./writeups"

export const MOST = 50
const STAGE = ".studio/stage"
/** what planning reads. public/ and node_modules are not part of it */
const COPIED = ["src/content", "drafts", "data"]

/** the content as it is now, somewhere it may be changed. studio's own notes come along, its backups do not */
function copyOf(root: string) {
  const stage = join(root, STAGE)
  rmSync(stage, { recursive: true, force: true })
  requireIgnored(root, [`${STAGE}/copy.json`])
  mkdirSync(stage, { recursive: true })
  for (const name of COPIED) {
    const from = join(root, name)
    if (existsSync(from)) cpSync(from, join(stage, name), { recursive: true, filter: (at) => !lstatSync(at).isSymbolicLink() })
  }
  for (const item of existsSync(join(root, ".studio")) ? readdirSync(join(root, ".studio"), { withFileTypes: true }) : []) {
    if (!item.isFile() || !item.name.endsWith(".json")) continue
    mkdirSync(join(stage, ".studio"), { recursive: true })
    cpSync(join(root, ".studio", item.name), join(stage, ".studio", item.name))
  }
  return stage
}

const read = (root: string, path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path)) : null)

function put(stage: string, changes: Changes) {
  for (const [path, content] of changes) {
    const at = join(stage, path)
    if (content === null) rmSync(at, { force: true })
    else {
      mkdirSync(dirname(at), { recursive: true })
      writeFileSync(at, content)
    }
  }
  for (const [path, content] of changes) if (content === null) prune(stage, path.slice(0, path.lastIndexOf("/")))
}

export type Item = Omit<ReturnType<typeof plan>["review"], "files" | "effects" | "before">

/** what a request says the batch holds */
export function batchOf(input: Record<string, unknown>): Request[] {
  const word = (value: unknown) => (typeof value === "string" ? value : undefined)
  if (!Array.isArray(input.items)) throw new Invalid("say which write-ups")
  return input.items.map((entry) => {
    const item = (entry ?? {}) as Record<string, unknown>
    if (typeof item.id !== "string" || (item.action !== "publish" && item.action !== "update")) throw new Invalid("something is missing in that request")
    return { id: item.id, action: item.action, date: word(item.date), slug: word(item.slug), markUpdated: item.markUpdated === true, solve: word(item.solve) }
  })
}

/** an article that cannot even be planned stays in the list, saying why */
const stopped = (ask: Request, title: string, group: string, message: string): Item => ({
  id: ask.id, next: ask.id, action: ask.action, date: "", isNew: false, archive: false, title, group, category: "misc",
  url: "", oldUrl: undefined, solved: undefined, written: undefined, tags: [], difficulty: undefined, points: undefined,
  challengeAuthor: undefined, minutes: 0, choices: [], chosen: undefined, solve: undefined, article: { meta: {}, body: "" },
  checks: [{ level: "error", message } as Check],
})

export function planBatch(root: string, asked: Request[], now: Date) {
  if (!asked.length) throw new Invalid("choose at least one write-up")
  if (asked.length > MOST) throw new Invalid(`${MOST} at most in one batch`)
  if (new Set(asked.map((a) => a.id)).size !== asked.length) throw new Invalid("the same write-up is in the batch twice")
  if (asked.some((a) => a.action === "unpublish")) throw new Invalid("a batch publishes and updates. unpublish one at a time")
  const requests = [...asked].sort((a, b) => a.id.localeCompare(b.id))
  const together = new Set(requests.map((a) => a.id))
  const known = new Map(listWriteups(root).map((w) => [w.id, w]))

  const items: Item[] = []
  const moves: [string, string][] = []
  const changes: Changes = new Map()
  const stage = copyOf(root)
  try {
    const touched = new Set<string>()
    for (const ask of requests) {
      try {
        const { review, changes: own } = plan(stage, ask, now, { together, numbers: false })
        const { files: _, effects: __, before: ___, ...item } = review
        items.push(item)
        if (item.checks.some((c) => c.level === "error")) continue
        put(stage, own)
        for (const path of own.keys()) touched.add(path)
        moves.push([item.id, item.next])
      } catch (error) {
        if (!(error instanceof Invalid || error instanceof Conflict)) throw error
        const found = known.get(ask.id)
        items.push(stopped(ask, found?.title ?? ask.id, found?.group.name ?? "", error.message))
      }
    }
    for (const path of touched) {
      const [was, will] = [read(root, path), read(stage, path)]
      if (will === null ? was !== null : !was?.equals(will)) changes.set(path, will)
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }

  const store = createStore(root)
  const files = [...changes]
    .map(([path, content]) => ({
      path,
      change: content === null ? ("remove" as const) : existsSync(join(root, path)) ? ("change" as const) : ("add" as const),
      public: (path.startsWith("src/") || path.startsWith("data/")) && !path.startsWith("data/activity/private/"),
      before: store.hash(path),
      after: content === null ? null : sha256(content),
    }))
    .sort((a, b) => Number(b.public) - Number(a.public) || a.path.localeCompare(b.path))

  let numbers: ReturnType<typeof effects> | null = null
  try {
    numbers = effects(root, changes, now)
  } catch {}

  const blocked = items.filter((i) => i.checks.some((c) => c.level === "error"))
  return {
    changes,
    files,
    moves,
    token: sha256(JSON.stringify([requests.map((a) => [a.id, a.action, a.slug, a.solve, a.markUpdated]), items.map((i) => [i.id, i.next, i.date]), files.map((f) => [f.path, f.before, f.after])])),
    review: {
      items,
      files: files.map(({ path, change, public: open }) => ({ path, change, public: open })),
      effects: numbers,
      blocked: blocked.map((i) => i.id),
      ready: blocked.length === 0 && files.length > 0,
    },
  }
}

type Run = { root: string; backupDir: string; now: Date; build: Build; items: Request[]; token: string; onWrite?: () => void }

export async function publishBatch({ root, backupDir, now, build, items, token, onWrite }: Run) {
  ready(root)
  const work = planBatch(root, items, now)
  const problems = work.review.items.flatMap((i) => i.checks.filter((c) => c.level === "error").map((c) => `${i.title}: ${c.message}`))
  if (work.token !== token) throw new Conflict(`files changed since the review. look at it again${problems.length ? ` (${problems.join("; ")})` : ""}`)
  if (problems.length) throw new Invalid(`fix these or leave the article out first: ${problems.join("; ")}`)
  if (!work.review.ready) throw new Invalid("there is nothing to publish")
  return send({ root, backupDir, now, build, onWrite }, work, { action: "batch", id: "", next: "", ids: work.review.items.map((i) => i.id), moves: work.moves })
}
