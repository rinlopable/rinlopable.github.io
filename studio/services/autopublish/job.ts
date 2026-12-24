/*
  Publishing from studio: what would go out, the one job that sends it, and how
  far it got. The job and the approved bytes are kept in .studio/, so closing
  studio loses nothing and a retry sends the same thing.
*/
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import config from "../../../astro.config"
import { writeupVersion } from "../../../src/lib/writeup-version"
import { isTemporary, PRIVATE_DIR } from "../../server/paths"
import { Conflict, sha256, writeAtomic } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"
import { HIDDEN, look as picture, telling } from "../media/image"
import { type Build, pendingPublish, plan as planLocal, publish, type Request as Ask } from "../publish"
import { checkLive, markPushed, publishingView, unusedImages } from "../publishing"
import { type Get, onlyTo } from "../sync/net"
import { find } from "../writeups"
import * as g from "./git"

const CONFIG = ".studio/auto-publish.json"
const SANDBOX = ".studio/publish-sandbox.json"
const JOB = ".studio/publish-job.json"
const BYTES = ".studio/publish-job"
const HISTORY = ".studio/publish-history.json"
const KEPT = 20
const EVERY = 60_000
const SLOW = 15 * 60_000

/** superseded: a newer publish of the same article took its place. untracked: you stopped following it */
export type Stage = "committing" | "committed" | "pushing" | "tidying" | "deploying" | "live" | "failed" | "superseded" | "untracked"
type Kept = { path: string; change: "add" | "change" | "remove"; n: number | null; base: string | null }
export type Job = {
  id: string
  title: string
  message: string
  remote: string
  branch: string
  head: string
  commit?: string
  stage: Stage
  /** where it was when it failed */
  at?: Stage
  pushed: boolean
  tidied: boolean
  files: Kept[]
  /** what the website has to show before this counts as live. null: gone */
  articles: { id: string; version: string | null }[]
  error?: { what: string; detail?: string }
  run?: { url: string; status: string; conclusion: string | null }
  note?: string
  started: string
  updated: string
  pushedAt?: string
  checkedAt?: string
}

export type AutoAsk = (Ask & { all?: false }) | { all: true }
type Options = { root: string; backupDir: string; now: () => Date; git: g.Git; get: Get; build: Build; quickBuild: Build }

const readJson = <T>(path: string): T | null => {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T
  } catch {
    throw new Invalid(`${path} is damaged, and was left as it is. move or delete it to go on`)
  }
}

const TEXT = /\.(mdx?|json|ya?ml|txt|svg|xml|css|webmanifest)$/i
const allowed = (path: string) => /^(src\/content|data|public)\//.test(path) && !path.startsWith(PRIVATE_DIR) && !path.split("/").includes("..") && !isTemporary(path.split("/").at(-1)!)

/** the deployment runs the full check itself, so it need not run twice */
export function checkedOnDeploy(root: string) {
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "")
  let script = ""
  try {
    script = String((JSON.parse(read("package.json")) as { scripts?: { build?: string } }).scripts?.build ?? "")
  } catch {}
  return script.includes("astro check") && /withastro\/action@|bun run build/.test(read(".github/workflows/deploy.yml"))
}

export function createAutopublish({ root, backupDir, now, git, get, build, quickBuild }: Options) {
  let running = false
  const at = (path: string) => join(root, path)
  const settings = () => readJson<g.Config>(at(CONFIG))
  const tested = () => readJson<{ engine?: string }>(at(SANDBOX))?.engine === g.engineHash()
  const job = () => readJson<Job>(at(JOB))
  const save = (next: Job) => {
    next.updated = now().toISOString()
    writeAtomic(at(JOB), `${JSON.stringify(next, null, 1)}\n`)
    return next
  }
  const history = () => readJson<Job[]>(at(HISTORY)) ?? []
  const record = (list: Job[]) => writeAtomic(at(HISTORY), `${JSON.stringify(list.slice(0, KEPT), null, 1)}\n`)
  /** only what reached github is history. the newest first */
  const remember = (old: Job) => {
    if (old.pushed) record([old, ...history().filter((j) => j.id !== old.id)])
  }
  const forget = () => {
    rmSync(at(JOB), { force: true })
    rmSync(at(BYTES), { recursive: true, force: true })
  }
  const setUp = () => {
    const found = settings()
    if (!found) throw new Invalid("publishing from studio is not set up")
    if (!tested()) throw new Invalid("run the sandbox test first: bun run check:publish. the publishing code changed, or it was never tested here")
    return found
  }
  const unfinished = () => {
    const last = job()
    // once it is on github nothing is left to send, whatever the deployment does
    if (last && !(last.pushed && last.tidied)) throw new Conflict("an earlier publish is unfinished. try it again or drop it on the publishing page first")
  }

  /* what would go out */

  async function gather(ask: AutoAsk) {
    const blockers: string[] = []
    const warnings: string[] = []
    let changes: { path: string; before: Buffer | null; after: Buffer | null }[]
    let message: string
    let title: string
    let date: string | undefined
    let local: ReturnType<typeof planLocal> | undefined
    const disk = (path: string) => (existsSync(at(path)) ? readFileSync(at(path)) : null)

    if (ask.all) {
      const view = publishingView(root, now())
      changes = view.pending.map((p) => ({ path: p.path, before: null, after: disk(p.path) }))
      const waiting = view.articles.filter((a) => a.waiting)
      if (view.noted.length) warnings.push(`an html comment is in ${view.noted.join(", ")}. it does not show on the page, but anyone can read it in the page source`)
      for (const { path, after } of changes) {
        const tells = after ? telling(picture(after)?.hidden ?? []) : []
        if (tells.length) warnings.push(`${path} carries ${tells.map((h) => HIDDEN[h]).join(", ")}. take it out in the media library first`)
      }
      title = waiting.length === 1 ? waiting[0].title : waiting.length ? `${waiting.length} write-ups` : "website content"
      message = waiting.length === 1 ? `${waiting[0].state === "unpublishing" ? "unpublish" : "writeup"}: ${title.toLowerCase()}` : waiting.length ? `writeups: ${waiting.length} updates` : "site: update content"
    } else {
      if (pendingPublish(root)) throw new Conflict("an earlier publish was interrupted. finish it or undo it first")
      local = planLocal(root, ask, now())
      date = local.review.date
      blockers.push(...local.review.checks.filter((c) => c.level === "error").map((c) => c.message))
      warnings.push(...local.review.checks.filter((c) => c.level === "warning").map((c) => c.message))
      changes = local.files.filter((f) => f.public).map((f) => ({ path: f.path, before: disk(f.path), after: local!.changes.get(f.path) ?? null }))
      title = local.review.title
      message = `${ask.action === "unpublish" ? "unpublish" : "writeup"}: ${title.toLowerCase()}`
    }
    return { blockers, warnings, changes: changes.sort((a, b) => (a.path < b.path ? -1 : 1)), message: message.replace(/[\r\n]+/g, " "), title, date, local }
  }

  /** the same, held up against the repository */
  async function look(ask: AutoAsk) {
    const where = setUp()
    unfinished()
    const found = await gather(ask)
    const blockers = [...found.blockers]
    const files: (Kept & { before: string | null; after: string | null; bytes: number; content: Buffer | null })[] = []
    let head = ""
    try {
      const state = await g.ready(git, root, where)
      head = state.head
      await g.inStep(git, state.head, state.tip)
      // a new address takes the whole folder along, also what no text shows
      const stray = unusedImages(root, found.changes.filter((c) => c.after !== null).map((c) => c.path), found.local?.changes)
      for (const change of found.changes) {
        const { path, after } = change
        if (!allowed(path)) {
          blockers.push(`${path} is not something studio publishes`)
          continue
        }
        const committed = (await g.blobAt(git, head, path))?.blob ?? null
        if (committed === null && stray.has(path)) {
          found.warnings.push(`${path} is not shown by any published text, so it is not sent and stays on this computer`)
          continue
        }
        const next = after === null ? null : await g.blobOf(git, path, after)
        // the write-up's own review starts from what is on disk, so that has to be what was pushed
        if (!ask.all && committed !== (change.before === null ? null : await g.blobOf(git, path, change.before))) {
          blockers.push(`${path} already has a change that is not pushed yet, and it would go out with this one. send or push that first`)
        }
        if (committed === next) continue
        const shown = (bytes: Buffer | null) => (bytes && TEXT.test(path) && bytes.length < 400_000 ? bytes.toString("utf8").replaceAll("\r\n", "\n") : null)
        files.push({
          path,
          change: after === null ? "remove" : committed === null ? "add" : "change",
          n: null,
          base: committed,
          before: shown(committed ? await g.contentOf(git, committed) : null),
          after: shown(after),
          bytes: after?.length ?? 0,
          content: after,
        })
      }
      const way = await g.inTheWay(git, files.map((f) => f.path))
      if (way.staged.length) blockers.push(`you staged another version of ${way.staged.join(", ")}. commit or unstage it yourself first`)
      if (way.ignored.length) blockers.push(`git ignores ${way.ignored.join(", ")}`)
      if (!files.length) blockers.push("there is nothing new to send")
    } catch (error) {
      if (!(error instanceof g.GitError)) throw error
      blockers.push(error.detail ? `${error.message} (${error.detail})` : error.message)
    }
    const token = sha256(JSON.stringify([where, head, found.message, found.local?.token, files.map((f) => [f.path, f.base, f.content && sha256(f.content)])]))
    return { ...found, ...where, blockers, files, head, token }
  }

  /* sending it */

  const approved = (found: Job): g.Approved[] =>
    found.files.map((f) => ({ path: f.path, base: f.base, content: f.n === null ? null : readFileSync(at(`${BYTES}/${f.n}`)) }))

  async function run(found: Job) {
    const where = { remote: found.remote, branch: found.branch }
    try {
      const files = approved(found)
      if (!found.tidied) {
        const state = await g.ready(git, root, where)
        let there = found.commit !== undefined && (await g.isAncestor(git, found.commit, state.tip))
        // the same files may have reached github by your own hand since
        if (!there && state.head === state.tip) {
          there = true
          for (const [i, file] of files.entries()) {
            const sent = file.content === null ? null : await g.blobOf(git, file.path, file.content)
            if (((await g.blobAt(git, state.head, found.files[i].path))?.blob ?? null) !== sent) there = false
          }
          if (there) found.commit = state.head
        }
        if (!there) {
          found.stage = "committing"
          save(found)
          await g.inStep(git, state.head, state.tip)
          for (const file of found.files) {
            if (((await g.blobAt(git, state.head, file.path))?.blob ?? null) !== file.base) {
              throw new g.GitError(`${file.path} was changed in newer commits. drop this and publish again from a fresh review`)
            }
          }
          const way = await g.inTheWay(git, found.files.map((f) => f.path))
          if (way.staged.length) throw new g.GitError(`you staged another version of ${way.staged.join(", ")}`)
          found.head = state.head
          found.commit = await g.commitOf(git, root, state.head, files, found.message)
          await g.verify(git, found.commit, found.head, files, found.message)
          found.stage = "committed"
          save(found)
          found.stage = "pushing"
          save(found)
          await g.push(git, where, found.commit, found.head, files, found.message)
        }
        found.pushed = true
        found.pushedAt ??= now().toISOString()
        found.stage = "tidying"
        save(found)
        // the website has it now: your list of things to push should say so
        markPushed(root, now(), files.map((f) => ({ path: f.path, sha: f.content === null ? null : sha256(f.content) })), "studio")
        // an earlier wait for the same article can never be satisfied any more
        const newer = new Set(found.articles.map((a) => a.id))
        record(history().map((j) => ((j.stage === "deploying" || j.stage === "failed") && j.articles.some((a) => newer.has(a.id)) ? { ...j, stage: "superseded" as const } : j)))
        await g.tidy(git, where, found.commit!, found.head, files)
        found.tidied = true
      }
      found.stage = "deploying"
      found.checkedAt = undefined
      save(found)
    } catch (error) {
      found.at = found.stage
      found.stage = "failed"
      found.error = { what: (error as Error).message, detail: error instanceof g.GitError ? error.detail : undefined }
      save(found)
    }
  }

  function launch(found: Job) {
    running = true
    delete found.error
    delete found.note
    found.stage = found.pushed ? "tidying" : "committing"
    save(found)
    void run(found).finally(() => (running = false))
  }

  async function start(ask: AutoAsk, token: string, exclusive: <T>(task: () => Promise<T>) => Promise<T>) {
    if (running) throw new Conflict("publishing is already running")
    running = true
    let launched = false
    try {
      const found = await look(ask)
      if (found.token !== token) throw new Conflict("files changed since you looked. look at it again")
      if (found.blockers.length) throw new Invalid(found.blockers.join("; "))
      requireIgnored(root, [JOB])

      // the same local publish as before: a backup, the files, a build, or everything put back
      if (!ask.all) {
        const local = found.local!
        const result = await exclusive(() => publish({ ...ask, date: found.date, root, backupDir, token: local.token, now: now(), build: checkedOnDeploy(root) ? quickBuild : build }))
        if (!result.ok) return result
      }

      const previous = job()
      if (previous) remember(previous)
      forget()
      const kept = found.files.map((f, i): Kept => {
        if (f.content !== null) writeAtomic(at(`${BYTES}/${i}`), f.content)
        return { path: f.path, change: f.change, n: f.content === null ? null : i, base: f.base }
      })
      const next: Job = {
        id: randomUUID(), title: found.title, message: found.message, remote: found.remote, branch: found.branch, head: found.head,
        stage: "committing", pushed: false, tidied: false, files: kept, articles: articlesOf(ask, found.local),
        started: now().toISOString(), updated: now().toISOString(),
      }
      launch(next)
      launched = true
      return { ok: true as const, job: next }
    } finally {
      // the push keeps it set; every other way out lets go
      if (!launched) running = false
    }
  }

  function articlesOf(ask: AutoAsk, local?: ReturnType<typeof planLocal>): Job["articles"] {
    if (ask.all) {
      return publishingView(root, now()).articles
        .filter((a) => a.waiting)
        .map((a) => ({ id: a.id, version: a.state === "unpublishing" ? null : writeupVersion(root, find(root, a.id).path) }))
    }
    if (ask.action === "unpublish") return [{ id: ask.id, version: null }]
    const next = local!.review.next
    return [{ id: next, version: writeupVersion(root, local!.destination) }, ...(next !== ask.id ? [{ id: ask.id, version: null }] : [])]
  }

  /* after the push: ask github and your own website, gently */

  type Run = { head_sha?: string; status: string; conclusion: string | null; html_url: string }
  const waiting = (j: Job) => j.pushed && j.tidied && j.stage === "deploying"

  /** one question to github and one to your site, for everything still on its way */
  async function follow() {
    const current = job()
    const targets = [
      ...(current && waiting(current) ? [current] : []),
      // an earlier one that failed may still go through on a re-run
      ...history().filter((j) => j.stage === "deploying" || (j.stage === "failed" && j.at === "deploying")),
    ]
    if (!targets.some((j) => !j.checkedAt || now().getTime() - Date.parse(j.checkedAt) >= EVERY)) return
    for (const found of targets) {
      found.checkedAt = now().toISOString()
      delete found.note
    }
    keep(targets)

    let note: string | undefined
    let runs: Run[] | undefined
    const [, owner, repo] = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(targets[0].remote) ?? []
    if (owner) {
      try {
        const which = targets.length === 1 ? `head_sha=${targets[0].commit}&per_page=5` : "per_page=30"
        const response = await onlyTo("https://api.github.com", 0, get)(`https://api.github.com/repos/${owner}/${repo}/actions/runs?${which}`, {
          headers: { accept: "application/vnd.github+json", "user-agent": "rinverse-studio" },
          signal: AbortSignal.timeout(10_000),
        })
        if (response.status === 403 || response.status === 429) note = "github is limiting anonymous questions for now. your website is still checked."
        else if (!response.ok) note = "github does not say how the build is going. your website is still checked."
        else runs = ((await response.json()) as { workflow_runs?: Run[] }).workflow_runs ?? []
      } catch {
        note = "github could not be reached. your website is still checked."
      }
    }

    type Listed = Record<string, { version?: unknown }>
    let listed: Listed | null = null
    if (targets.some((j) => j.articles.length)) {
      try {
        const site = new URL(config.site!)
        const response = await onlyTo(site.origin, 0, get)(new URL("/writeups-version.json", site).href, { cache: "no-store", signal: AbortSignal.timeout(10_000) })
        if (response.ok) listed = (await response.json()) as Listed
      } catch {}
    }

    const verified = new Set<string>()
    for (const found of targets) {
      found.note = note
      const run = runs?.find((r) => targets.length === 1 || r.head_sha === found.commit)
      if (run) found.run = { url: String(run.html_url), status: String(run.status), conclusion: run.conclusion }
      else if (runs) found.note = "github has not started the build yet."
      const done = found.run?.status === "completed"
      const online = found.articles.length
        ? !!listed && found.articles.every((a) => (a.version === null ? !listed[a.id] : listed[a.id]?.version === a.version))
        : done && found.run!.conclusion === "success"
      if (online) {
        found.stage = "live"
        delete found.error
        found.articles.forEach((a) => verified.add(a.id))
      } else if (done && found.run!.conclusion !== "success") {
        found.stage = "failed"
        found.at = "deploying"
        found.error = { what: "github could not build or deploy the website. what you pushed is safe in your repository, and the old site is still up" }
      } else if (found.stage === "deploying" && now().getTime() - Date.parse(found.pushedAt!) > SLOW) {
        found.note = "this is taking longer than usual. open the run on github to see where it is."
      }
    }
    // your list of write-ups then says "verified live" too
    if (verified.size) await checkLive(root, now(), [...verified], get).catch(() => {})
    keep(targets)
  }

  /** asking takes a while: a job you dropped or replaced meanwhile stays that way */
  function keep(changed: Job[]) {
    if (running) return
    const by = new Map(changed.map((j) => [j.id, j]))
    const current = job()
    if (current && by.has(current.id) && (current.stage === "deploying" || current.stage === by.get(current.id)!.stage)) save(by.get(current.id)!)
    const open = (stage: Stage) => stage === "deploying" || stage === "failed"
    const list = history()
    if (list.some((j) => by.has(j.id))) record(list.map((j) => (by.has(j.id) && open(j.stage) ? by.get(j.id)! : j)))
  }

  return {
    running: () => running,
    async view() {
      let found = job()
      if (found && !running) {
        // studio was closed while it was working
        if (["committing", "committed", "pushing", "tidying"].includes(found.stage)) {
          found.at = found.stage
          found.stage = "failed"
          found.error = { what: "studio closed while this was running. try again: nothing is sent twice" }
          save(found)
        }
        await follow()
        found = job()
      }
      return { config: settings(), tested: tested(), running, job: found, history: history() }
    },
    /** what turning it on would mean. reads only */
    async detect() {
      const found = await g.inspect(git)
      if (/\/\/[^/]*:[^/]*@/.test(found.remote)) throw new Invalid("the address of origin has a password in it. take it out and let git remember the password instead")
      return { remote: found.remote, branch: found.branch }
    },
    async enable(chosen: g.Config) {
      if (!tested()) throw new Invalid("run the sandbox test first: bun run check:publish")
      const found = await this.detect()
      if (found.remote !== chosen.remote || found.branch !== chosen.branch || !found.branch) throw new Conflict("the repository changed since you looked. look at it again")
      requireIgnored(root, [CONFIG])
      writeAtomic(at(CONFIG), `${JSON.stringify(found, null, 1)}\n`)
      return found
    },
    disable() {
      rmSync(at(CONFIG), { force: true })
    },
    async plan(ask: AutoAsk) {
      const { local: _, changes: __, head: ___, files, ...rest } = await look(ask)
      return { ...rest, files: files.map(({ content: ____, n: _____, base: ______, ...shown }) => shown) }
    },
    start,
    retry() {
      setUp()
      if (running) throw new Conflict("publishing is already running")
      const found = job()
      if (!found || found.stage !== "failed") throw new Invalid("there is nothing to try again")
      delete found.run
      if (found.tidied) {
        found.stage = "deploying"
        found.checkedAt = undefined
        delete found.error
        save(found)
      } else launch(found)
    },
    /** stops tracking it. your files and commits stay as they are */
    dismiss() {
      if (running) throw new Conflict("publishing is running. wait for it to stop")
      const last = job()
      if (last) remember(last.stage === "deploying" ? { ...last, stage: "untracked" } : last)
      forget()
    },
  }
}
