/* Publishing from studio, in a made-up project, with a pretend git and a pretend internet. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { writeupVersion } from "../src/lib/writeup-version"
import { createApp } from "../studio/server/app"
import { stateOf } from "../studio/app/state-of.js"
import { engineHash } from "../studio/services/autopublish/git"
import { makeTemp } from "../studio/services/temp"
import { fakeGit } from "./fake-git"

const PORT = 4986
const ORIGIN = `http://127.0.0.1:${PORT}`
const PUB = "src/content/writeups/demo"
const ARTICLE = `${PUB}/one/index.md`
const PICTURE = `${PUB}/one/assets/a.png`

let dir = ""
let root = ""
let backups = ""
let app: ReturnType<typeof createApp>
let repo: ReturnType<typeof fakeGit>
let auth: Record<string, string> = {}
let now = new Date("2026-06-15T04:00:00Z")
let builds: string[] = []
let online: { runs: unknown; status: number; versions: Record<string, unknown>; asked: string[] }

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const has = (path: string) => existsSync(join(root, path))

let hold: Promise<void> | undefined
const get = async (url: string) => {
  online.asked.push(url)
  if (url.startsWith("https://api.github.com/")) await hold
  if (url.startsWith("https://api.github.com/")) return Response.json({ workflow_runs: online.runs }, { status: online.status })
  if (url.endsWith("/writeups-version.json")) return Response.json(online.versions)
  return new Response("", { status: 404 })
}

async function call(path: string, body?: unknown) {
  const response = await app.fetch(new Request(ORIGIN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { host: `127.0.0.1:${PORT}`, ...auth, ...(body !== undefined && { origin: ORIGIN }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
  const data = (await response.json()) as any
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}

async function start() {
  app = createApp({
    root, backupDir: backups, port: PORT, now: () => now, git: repo.git, net: { get },
    build: async () => (builds.push("full"), { ok: true, log: "" }),
    quickBuild: async () => (builds.push("quick"), { ok: true, log: "" }),
  })
  auth = {}
  const { token, csrf } = await call("/api/session", { code: app.newCode() })
  auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
}
const passSandbox = () => put(".studio/publish-sandbox.json", JSON.stringify({ engine: engineHash() }))
const enable = async () => {
  passSandbox()
  const found = await call("/api/auto/setup/look", {})
  await call("/api/auto/setup/save", { remote: found.remote, branch: found.branch, confirm: true })
}
const ask = { id: "demo/one", action: "publish" }
const plan = (body: object = ask) => call("/api/auto/plan", body)
const startJob = async (body: object = ask) => {
  const { token, date } = await plan(body)
  return call("/api/auto/start", { ...body, date, token, confirm: true })
}
/** the push runs on its own after the answer: wait until it has stopped moving */
async function settled() {
  for (let i = 0; i < 500; i++) {
    const found = await call("/api/auto")
    if (!found.running) return found.job
    await Bun.sleep(5)
  }
  throw new Error("the job never stopped")
}
const publishNow = async (body: object = ask) => {
  const result = await startJob(body)
  expect(result.ok).toBe(true)
  return settled()
}

beforeEach(async () => {
  dir = makeTemp("studio-auto-")
  root = join(dir, "project")
  backups = join(dir, "backups")
  now = new Date("2026-06-15T04:00:00Z")
  builds = []
  online = { runs: [], status: 200, versions: {}, asked: [] }
  hold = undefined
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("package.json", JSON.stringify({ scripts: { build: "astro check && astro build --force" } }))
  put(".github/workflows/deploy.yml", "steps:\n  - uses: withastro/action@v6\n")
  put("notes.txt", "mine")
  put("drafts/demo/event.yaml", "name: Demo\nkind: competition\nteam: hidden-team\n")
  put("drafts/demo/one/index.md", "---\ntitle: First Challenge\ncategory: crypto\ndraft: true\n---\n\n![shot](./assets/a.png)\n\nwords\n")
  put("drafts/demo/one/assets/a.png", "picture-a")
  put("drafts/demo/two/index.md", "---\ntitle: Second Secret\ncategory: web\ndraft: true\n---\n\nnot yet\n")
  repo = fakeGit(root)
  mkdirSync(join(root, ".git"), { recursive: true })
  await start()
})
afterEach(() => {
  // whatever happened, these never run
  for (const [command, ...rest] of repo.state.calls) {
    expect(["add", "commit", "reset", "stash", "checkout", "switch", "restore", "pull", "merge", "rebase", "clean", "rm"]).not.toContain(command)
    expect(rest.join(" ")).not.toMatch(/(^| )(-f|--force|--force-with-lease\S*|--mirror|--delete)( |$)|(^| )[+:]/)
  }
  rmSync(dir, { recursive: true, force: true })
})

describe("turning it on", () => {
  test("is off by default, and asking about it never runs git", async () => {
    const found = await call("/api/auto")
    expect(found).toMatchObject({ config: null, job: null, tested: false })
    expect(repo.state.calls).toEqual([])
    await expect(plan()).rejects.toThrow(/not set up/)
  })

  test("cannot be set up before the sandbox test passed for this version of the engine", async () => {
    put(".studio/publish-sandbox.json", JSON.stringify({ engine: "an older one" }))
    await expect(call("/api/auto/setup/save", { remote: repo.state.url, branch: "main", confirm: true })).rejects.toThrow(/sandbox/)
  })

  test("saves where it may push, after you said so", async () => {
    passSandbox()
    const found = await call("/api/auto/setup/look", {})
    expect(found).toEqual({ remote: "https://github.com/example/site.git", branch: "main" })
    await expect(call("/api/auto/setup/save", { ...found })).rejects.toThrow(/confirm/)
    await call("/api/auto/setup/save", { ...found, confirm: true })
    expect((await call("/api/auto")).config).toEqual(found)
    await call("/api/auto/off", {})
    expect((await call("/api/auto")).config).toBeNull()
  })

  test("an address with a password in it is not kept", async () => {
    passSandbox()
    repo.state.url = "https://someone:token123@github.com/example/site.git"
    await expect(call("/api/auto/setup/look", {})).rejects.toThrow(/password/)
  })
})

describe("the plan", () => {
  beforeEach(enable)

  test("a picture no text shows is not sent, not even along with a new address", async () => {
    await publishNow()
    put(`${PUB}/one/assets/private-shot.png`, "never for anyone")
    const found = await plan({ id: "demo/one", action: "update", slug: "uno" })
    const paths = found.files.map((f: any) => f.path)
    expect(paths).toContain(`${PUB}/uno/assets/a.png`)
    expect(paths.filter((p: string) => p.includes("private-shot"))).toEqual([])
    expect(found.warnings.join()).toContain("private-shot.png")
  })

  test("lists exactly what becomes public and changes nothing", async () => {
    const found = await plan()
    expect(found.blockers).toEqual([])
    expect(found.files.map((f: any) => f.path)).toEqual([ARTICLE, PICTURE, `${PUB}/event.yaml`].sort())
    expect(JSON.stringify(found.files)).not.toContain("hidden-team")
    expect(JSON.stringify(found.files)).not.toContain("Second Secret")
    expect(found.message).toBe("writeup: first challenge")
    expect(found).toMatchObject({ remote: repo.state.url, branch: "main" })
    expect(has(ARTICLE)).toBe(false)
    expect(repo.state.remote).toBe(repo.state.head)
  })

  test("commits you have not pushed block it, by name", async () => {
    repo.commitLocally("wip: my own thing")
    const found = await plan()
    expect(found.blockers.join()).toContain("wip: my own thing")
    await expect(call("/api/auto/start", { ...ask, date: found.date, token: found.token, confirm: true })).rejects.toThrow()
    expect(has(ARTICLE)).toBe(false)
    expect(builds).toEqual([])
  })

  test("commits on github that you do not have block it", async () => {
    repo.commitRemotely("edited on github")
    expect((await plan()).blockers.join()).toContain("git pull")
  })

  test("a staged change to one of the files blocks it", async () => {
    repo.stage(`${PUB}/event.yaml`, "name: Staged\n")
    expect((await plan()).blockers.join()).toContain(`${PUB}/event.yaml`)
  })

  test("an earlier change that is not pushed in a shared file blocks it", async () => {
    put(`${PUB}/event.yaml`, "name: Demo\nteam: hidden-team\n")
    expect((await plan()).blockers.join()).toContain("not pushed yet")
  })

  test("another address, branch or unfinished merge blocks it", async () => {
    repo.state.url = "https://github.com/someone-else/site.git"
    expect((await plan()).blockers.join()).toContain("address")
    repo.state.url = "https://github.com/example/site.git"
    repo.state.branch = "experiment"
    expect((await plan()).blockers.join()).toContain("experiment")
    repo.state.branch = "main"
    put(".git/MERGE_HEAD", "x")
    expect((await plan()).blockers.join()).toContain("merge")
  })

  test("a file changed after you looked is refused", async () => {
    const { token, date } = await plan()
    put("drafts/demo/one/index.md", "---\ntitle: First Challenge\ncategory: crypto\ndraft: true\n---\n\nsecretly different\n")
    await expect(call("/api/auto/start", { ...ask, date, token, confirm: true })).rejects.toThrow(/look at it again/)
    expect(repo.state.remote).toBe(repo.state.head)
    expect(has(ARTICLE)).toBe(false)
  })

  test("warns about what readers could see in files you send from the list", async () => {
    const local = await call("/api/publish/plan", ask)
    await call("/api/publish/run", { ...ask, date: local.review.date, token: local.token, confirm: true })
    put(ARTICLE, `${text(ARTICLE)}\n<!-- ask someone about this -->\n`)
    expect((await plan({ all: true })).warnings.join()).toContain("comment")
  })

  test("needs your confirmation", async () => {
    const { token, date } = await plan()
    await expect(call("/api/auto/start", { ...ask, date, token })).rejects.toThrow(/confirm/)
    expect(has(ARTICLE)).toBe(false)
  })
})

describe("publishing", () => {
  beforeEach(enable)

  test("one commit with exactly the approved files, pushed, and your repository kept tidy", async () => {
    repo.stage("notes.txt", "staged by me")
    const parent = repo.state.remote
    const job = await publishNow()
    expect(job.stage).toBe("deploying")
    const sha = repo.state.remote
    expect(job.commit).toBe(sha)
    expect(repo.commit(sha).parent).toBe(parent)
    expect(repo.changed(sha)).toEqual([ARTICLE, PICTURE, `${PUB}/event.yaml`].sort())
    expect(repo.file(sha, ARTICLE)).toBe(text(ARTICLE))
    expect(repo.state.head).toBe(sha)
    expect(repo.state.index.get(ARTICLE)).toBeDefined()
    expect(repo.state.index.get("notes.txt")!.blob).not.toBe(repo.commit(sha).tree.get("notes.txt")!.blob)
    expect(repo.state.calls.filter((c) => c[0] === "push")).toEqual([["push", "--porcelain", "origin", `${sha}:refs/heads/main`]])
    expect(builds).toEqual(["quick"])
    expect((await call("/api/publishing")).pending).toEqual([])
  })

  test("counts that were not pushed yet go along with the write-up, and are said", async () => {
    const competitions = await call("/api/competitions")
    const op = { type: "create", fields: { name: "Demo" }, rows: [{ row: { name: "First Challenge", category: "crypto", day: "10/06/2026" } }], link: "demo/one" }
    const planned = await call("/api/competitions/plan", { op, base: competitions.base })
    await call("/api/competitions/save", { op, base: competitions.base, token: planned.token, confirm: true })
    // recording wrote the public numbers here, and nothing has sent them
    const found = await plan()
    expect(found.blockers).toEqual([])
    for (const path of ["data/competitions.json", "data/activity/ctf-solved.json"]) {
      expect(found.warnings.join()).toContain(`${path} also carries`)
      expect(found.files.map((f: any) => f.path)).toContain(path)
    }
  })

  test("the full check runs here when the deployment would not check for itself", async () => {
    put(".github/workflows/deploy.yml", "steps:\n  - run: bun x astro build\n")
    await publishNow()
    expect(builds).toEqual(["full"])
  })

  test("what you edit while it runs is not included", async () => {
    repo.state.before = (args) => {
      if (args[0] === "read-tree") put(ARTICLE, `${text(ARTICLE)}\nedited during the job\n`)
    }
    await publishNow()
    expect(repo.file(repo.state.remote, ARTICLE)).not.toContain("edited during the job")
    expect(text(ARTICLE)).toContain("edited during the job")
    expect((await call("/api/publishing")).pending.map((p: any) => p.path)).toEqual([ARTICLE])
  })

  test("a commit that is not exactly what you approved is never pushed", async () => {
    repo.state.before = (args) => {
      if (args[0] === "write-tree") void repo.git(["update-index", "--add", "--cacheinfo", `100644,${"0".repeat(40)},drafts/leak.md`], { index: join(root, ".studio/publish-index") })
    }
    const parent = repo.state.remote
    const job = await publishNow()
    expect(job.stage).toBe("failed")
    expect(job.error.what).toContain("not exactly")
    expect(repo.state.remote).toBe(parent)
    expect(repo.state.head).toBe(parent)
  })

  test("a failed push leaves your branch alone, survives a restart, and can be tried again", async () => {
    const parent = repo.state.remote
    repo.state.before = (args) => (args[0] === "push" ? { code: 128, out: Buffer.from(""), err: "fatal: could not read from https://x:secret@github.com/" } : undefined)
    let job = await publishNow()
    expect(job).toMatchObject({ stage: "failed", at: "pushing" })
    expect(job.error.detail).not.toContain("secret")
    expect(repo.state.head).toBe(parent)
    expect(repo.state.remote).toBe(parent)

    repo.state.before = undefined
    await start()
    job = (await call("/api/auto")).job
    expect(job.stage).toBe("failed")
    await expect(plan({ id: "demo/two", action: "publish" })).rejects.toThrow(/earlier/)
    await call("/api/auto/retry", {})
    job = await settled()
    expect(job.stage).toBe("deploying")
    expect(repo.commit(repo.state.remote).parent).toBe(parent)
    expect(builds).toEqual(["quick"])
  })

  test("github moving in between is not overwritten, and a retry rebuilds on top of it", async () => {
    repo.state.before = (args) => {
      if (args[0] === "commit-tree") {
        repo.state.before = undefined
        repo.commitRemotely("edited on github")
      }
    }
    let job = await publishNow()
    expect(job.stage).toBe("failed")
    const theirs = repo.state.remote
    // once their work is here, the same approved files go on top of it
    repo.state.head = theirs
    repo.state.index = new Map(repo.commit(theirs).tree)
    await call("/api/auto/retry", {})
    job = await settled()
    expect(job.stage).toBe("deploying")
    expect(repo.commit(repo.state.remote).parent).toBe(theirs)
    expect(repo.file(repo.state.remote, "from-elsewhere.txt")).toBe("edited on github")
  })

  test("if someone else changed one of your files, a retry refuses", async () => {
    repo.state.before = (args) => (args[0] === "push" ? { code: 128, out: Buffer.from(""), err: "offline" } : undefined)
    await publishNow()
    repo.state.before = undefined
    repo.commitRemotely("edited the event on github", `${PUB}/event.yaml`)
    repo.state.head = repo.state.remote
    repo.state.index = new Map(repo.commit(repo.state.remote).tree)
    await call("/api/auto/retry", {})
    const job = await settled()
    expect(job.stage).toBe("failed")
    expect(job.error.what).toContain(`${PUB}/event.yaml`)
  })

  test("a push that arrived but answered with an error is not sent twice", async () => {
    repo.state.before = (args) => {
      if (args[0] !== "push") return
      repo.state.remote = args.at(-1)!.split(":")[0]
      return { code: 128, out: Buffer.from(""), err: "the connection dropped" }
    }
    expect((await publishNow()).stage).toBe("failed")
    repo.state.before = undefined
    await call("/api/auto/retry", {})
    expect((await settled()).stage).toBe("deploying")
    expect(repo.state.calls.filter((c) => c[0] === "push")).toHaveLength(1)
    expect(repo.state.head).toBe(repo.state.remote)
  })

  test("pushed but not tidied, a retry finishes without pushing again", async () => {
    repo.state.before = (args) => {
      if (args[0] === "push") put(".git/index.lock", "")
    }
    let job = await publishNow()
    expect(job).toMatchObject({ stage: "failed", at: "tidying", pushed: true })
    rmSync(join(root, ".git/index.lock"))
    repo.state.before = undefined
    await call("/api/auto/retry", {})
    job = await settled()
    expect(job.stage).toBe("deploying")
    expect(repo.state.calls.filter((c) => c[0] === "push")).toHaveLength(1)
    expect(repo.state.head).toBe(repo.state.remote)
  })

  test("nothing else is published while one is unfinished, and dropping it needs a yes", async () => {
    repo.state.before = (args) => (args[0] === "push" ? { code: 1, out: Buffer.from(""), err: "rejected" } : undefined)
    await publishNow()
    repo.state.before = undefined
    await expect(plan({ id: "demo/two", action: "publish" })).rejects.toThrow(/earlier/)
    await expect(call("/api/auto/dismiss", {})).rejects.toThrow(/confirm/)
    await call("/api/auto/dismiss", { confirm: true })
    expect((await call("/api/auto")).job).toBeNull()
    expect(has(ARTICLE)).toBe(true)
  })

  test("if you pushed it yourself in the meantime, a retry just goes on", async () => {
    repo.state.before = (args) => (args[0] === "push" ? { code: 1, out: Buffer.from(""), err: "offline" } : undefined)
    await publishNow()
    repo.state.before = undefined
    for (const path of [ARTICLE, PICTURE, `${PUB}/event.yaml`]) repo.commitLocally("by hand", path, text(path))
    repo.state.remote = repo.state.head
    await call("/api/auto/retry", {})
    const job = await settled()
    expect(job).toMatchObject({ stage: "deploying", commit: repo.state.remote })
    expect(repo.state.calls.filter((c) => c[0] === "push")).toHaveLength(1)
  })

  test("what you published by hand can be sent from studio too", async () => {
    const local = await call("/api/publish/plan", ask)
    await call("/api/publish/run", { ...ask, date: local.review.date, token: local.token, confirm: true })
    const found = await plan({ all: true })
    expect(found.blockers).toEqual([])
    expect(found.files.map((f: any) => f.path)).toEqual([ARTICLE, PICTURE, `${PUB}/event.yaml`].sort())
    const job = await publishNow({ all: true })
    expect(job.stage).toBe("deploying")
    expect(repo.changed(repo.state.remote)).toEqual([ARTICLE, PICTURE, `${PUB}/event.yaml`].sort())
  })
})

describe("after the push", () => {
  const version = () => ({ "demo/one": { version: writeupVersion(root, ARTICLE), title: "First Challenge" } })
  const later = async () => {
    now = new Date(now.getTime() + 2 * 60_000)
    return (await call("/api/auto")).job
  }
  beforeEach(async () => {
    await enable()
    await publishNow()
  })

  test("deploying, then live once the site serves this very version", async () => {
    online.runs = [{ status: "in_progress", conclusion: null, html_url: "https://github.com/example/site/actions/runs/1" }]
    expect(await later()).toMatchObject({ stage: "deploying", run: { status: "in_progress" } })
    expect(online.asked.join()).toContain(`https://api.github.com/repos/example/site/actions/runs?head_sha=${repo.state.remote}`)
    online.runs = [{ status: "completed", conclusion: "success", html_url: "https://github.com/example/site/actions/runs/1" }]
    online.versions = { "demo/one": { version: "an old one" } }
    expect((await later()).stage).toBe("deploying")
    online.versions = version()
    expect((await later()).stage).toBe("live")
    expect((await call("/api/publishing")).articles.find((a: any) => a.id === "demo/one").live.state).toBe("same")
  })

  test("a failed deployment is said, with where to look", async () => {
    online.runs = [{ status: "completed", conclusion: "failure", html_url: "https://github.com/example/site/actions/runs/2" }]
    const job = await later()
    expect(job).toMatchObject({ stage: "failed", at: "deploying", pushed: true })
    expect(job.run.url).toContain("/runs/2")
    online.runs = [{ status: "completed", conclusion: "success", html_url: "x" }]
    online.versions = version()
    await call("/api/auto/retry", {})
    expect((await settled()).stage).toBe("live")
    expect(repo.state.calls.filter((c) => c[0] === "push")).toHaveLength(1)
  })

  test("when github limits questions, the site itself still answers", async () => {
    online.status = 403
    expect(await later()).toMatchObject({ stage: "deploying", note: expect.stringContaining("limit") })
    online.versions = version()
    expect((await later()).stage).toBe("live")
  })

  test("an answer that comes late does not bring back what you dropped", async () => {
    let release = () => {}
    hold = new Promise<void>((done) => (release = done))
    now = new Date(now.getTime() + 2 * 60_000)
    const waiting = call("/api/auto")
    await Bun.sleep(20)
    await call("/api/auto/dismiss", { confirm: true })
    release()
    await waiting
    hold = undefined
    expect((await call("/api/auto")).job).toBeNull()
  })

  test("questions are not asked more than once a minute", async () => {
    await later()
    const before = online.asked.length
    await call("/api/auto")
    await call("/api/auto")
    expect(online.asked.length).toBe(before)
  })
})

describe("more than one deployment", () => {
  const RUN = "https://github.com/example/site/actions/runs/"
  const two = { id: "demo/two", action: "publish" }
  const versionOf = (slug: string) => ({ version: writeupVersion(root, `${PUB}/${slug}/index.md`) })
  const later = async () => {
    now = new Date(now.getTime() + 2 * 60_000)
    return call("/api/auto")
  }
  const article = async (id: string) => (await call("/api/publishing")).articles.find((a: any) => a.id === id)
  const label = async (id: string) => stateOf(await article(id))[0]
  beforeEach(enable)

  test("publishing another keeps the earlier one, and both are followed with one question", async () => {
    const first = await publishNow()
    const second = await publishNow(two)
    let found = await later()
    expect(found.job.commit).toBe(second.commit)
    expect(found.history.map((j: any) => [j.commit, j.stage])).toEqual([[first.commit, "deploying"]])

    online.runs = [{ head_sha: first.commit, status: "completed", conclusion: "success", html_url: `${RUN}1` }, { head_sha: second.commit, status: "in_progress", conclusion: null, html_url: `${RUN}2` }]
    online.versions = { "demo/one": versionOf("one") }
    const asked = online.asked.filter((u) => u.includes("api.github.com")).length
    found = await later()
    expect(online.asked.filter((u) => u.includes("api.github.com")).length).toBe(asked + 1)
    expect(found.history[0]).toMatchObject({ stage: "live", run: { url: `${RUN}1` } })
    expect(found.job).toMatchObject({ stage: "deploying", run: { url: `${RUN}2` } })
    expect(await label("demo/one")).toBe("verified live")
    expect(await label("demo/two")).toBe("pushed, deploying")
  })

  test("a newer publish of the same article replaces the older wait", async () => {
    await publishNow()
    put("drafts/x", "")
    const doc = await call("/api/writeups/doc?id=demo/one")
    await call("/api/writeups/save", { id: "demo/one", hash: doc.hash, body: "better words" })
    await publishNow({ id: "demo/one", action: "update" })
    const found = await later()
    expect(found.history[0].stage).toBe("superseded")
  })

  test("a failed deployment does not stop you publishing the fix, and stays on record", async () => {
    const first = await publishNow()
    online.runs = [{ head_sha: first.commit, status: "completed", conclusion: "failure", html_url: `${RUN}1` }]
    expect((await later()).job.stage).toBe("failed")
    expect(await label("demo/one")).toBe("deployment failed")
    await publishNow(two)
    const found = await later()
    expect(found.history[0]).toMatchObject({ commit: first.commit, stage: "failed" })
    expect(await label("demo/one")).toBe("deployment failed")
  })

  test("what studio pushed is never called your word, and nothing is called live unchecked", async () => {
    await publishNow()
    expect(await article("demo/one")).toMatchObject({ pushedBy: "studio", deploy: "deploying" })
    online.status = 500
    await later()
    expect(await label("demo/one")).toBe("pushed, deploying")
    await call("/api/auto/dismiss", { confirm: true })
    expect((await call("/api/auto")).history).toHaveLength(1)
    expect(await label("demo/one")).toBe("pushed, not verified")
  })

  test("a removal on its way is not shown as if it were done", async () => {
    await publishNow()
    online.versions = { "demo/one": versionOf("one") }
    await later()
    await publishNow({ id: "demo/one", action: "unpublish" })
    expect(await label("demo/one")).toBe("removal deploying")
    online.versions = {}
    await later()
    expect(await label("demo/one")).not.toBe("removal deploying")
  })
})

test("the sandbox starts no program but git, so it runs on windows as it is", () => {
  const script = readFileSync(join(import.meta.dir, "../studio/publish-sandbox.ts"), "utf8")
  const started = [...script.matchAll(/spawn(?:Sync)?\(\[\s*"([^"]+)"/g)].map((m) => m[1])
  expect([...new Set(started)]).toEqual(["git"])
})

describe("a batch", () => {
  const items = [{ id: "demo/one", action: "publish" }, { id: "demo/two", action: "publish" }]
  const batch = { items }
  const TWO = `${PUB}/two/index.md`
  const versionOf = (path: string) => ({ version: writeupVersion(root, path) })
  const later = async () => {
    now = new Date(now.getTime() + 2 * 60_000)
    return (await call("/api/auto")).job
  }
  const states = (job: any) => Object.fromEntries(job.articles.map((a: any) => [a.id, a.live === true]))
  beforeEach(enable)

  test("shows every file of every article before anything happens", async () => {
    const found = await plan(batch)
    expect(found.blockers).toEqual([])
    expect(found.files.map((f: any) => f.path)).toEqual([ARTICLE, PICTURE, TWO, `${PUB}/event.yaml`].sort())
    expect(found.message).toBe("writeups: 2 new")
    expect(has(TWO)).toBe(false)
  })

  test("one build, one commit and one push for all of them", async () => {
    const parent = repo.state.remote
    const job = await publishNow(batch)
    expect(job.stage).toBe("deploying")
    expect(builds).toEqual(["quick"])
    expect(repo.commit(repo.state.remote).parent).toBe(parent)
    expect(repo.changed(repo.state.remote)).toEqual([ARTICLE, PICTURE, TWO, `${PUB}/event.yaml`].sort())
    expect(repo.state.calls.filter((c) => c[0] === "push")).toHaveLength(1)
    expect(job.articles.map((a: any) => [a.id, a.title])).toEqual([["demo/one", "First Challenge"], ["demo/two", "Second Secret"]])
  })

  test("an article with a problem stops the batch and is named", async () => {
    put("drafts/demo/two/index.md", "---\ntitle: Second Secret\ncategory: web\ndraft: true\n---\n\n![gone](./assets/missing.png)\n")
    const found = await plan(batch)
    expect(found.blockers.join()).toContain("Second Secret")
    await expect(call("/api/auto/start", { ...batch, token: found.token, confirm: true })).rejects.toThrow("missing.png")
    expect(has(PUB)).toBe(false)
    expect(builds).toEqual([])
  })

  test("a change after the review sends nothing", async () => {
    const { token } = await plan(batch)
    put("drafts/demo/two/index.md", "---\ntitle: Second Secret\ncategory: web\ndraft: true\n---\n\nrewritten\n")
    await expect(call("/api/auto/start", { ...batch, token, confirm: true })).rejects.toThrow(/changed/)
    expect(has(PUB)).toBe(false)
    expect(repo.state.calls.filter((c) => c[0] === "push")).toEqual([])
  })

  test("each article is verified on the website by itself", async () => {
    await publishNow(batch)
    online.versions = { "demo/one": versionOf(ARTICLE) }
    let job = await later()
    expect(job.stage).toBe("deploying")
    expect(states(job)).toEqual({ "demo/one": true, "demo/two": false })
    online.versions = { "demo/one": versionOf(ARTICLE), "demo/two": versionOf(TWO) }
    job = await later()
    expect(job.stage).toBe("live")
    expect(states(job)).toEqual({ "demo/one": true, "demo/two": true })
  })

  test("a failed push is retried as the same single commit, after a restart too", async () => {
    const parent = repo.state.remote
    repo.state.before = (args) => (args[0] === "push" ? { code: 1, out: Buffer.from(""), err: "rejected" } : undefined)
    expect(await publishNow(batch)).toMatchObject({ stage: "failed", at: "pushing" })
    expect(repo.state.remote).toBe(parent)
    repo.state.before = undefined
    await start()
    await call("/api/auto/retry", {})
    expect((await settled()).stage).toBe("deploying")
    expect(repo.commit(repo.state.remote).parent).toBe(parent)
    expect(builds).toEqual(["quick"])
    await expect(call("/api/auto/retry", {})).rejects.toThrow(/nothing/)
  })

  test("sending it twice starts one job", async () => {
    const { token } = await plan(batch)
    const both = await Promise.allSettled([1, 2].map(() => call("/api/auto/start", { ...batch, token, confirm: true })))
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"])
    await settled()
    expect(repo.state.calls.filter((c) => c[0] === "push")).toHaveLength(1)
    await expect(call("/api/auto/start", { ...batch, token, confirm: true })).rejects.toThrow()
  })
})

describe("a batch, one of which you publish again", () => {
  beforeEach(enable)

  test("keeps following the others", async () => {
    await publishNow({ items: [{ id: "demo/one", action: "publish" }, { id: "demo/two", action: "publish" }] })
    const doc = await call("/api/writeups/doc?id=demo/one")
    await call("/api/writeups/save", { id: "demo/one", hash: doc.hash, body: "better words" })
    await publishNow({ id: "demo/one", action: "update" })
    let found = await call("/api/auto")
    expect(found.history[0].stage).toBe("deploying")
    expect(found.history[0].articles.map((a: any) => [a.id, a.replaced === true])).toEqual([["demo/one", true], ["demo/two", false]])
    online.versions = { "demo/two": { version: writeupVersion(root, `${PUB}/two/index.md`) } }
    now = new Date(now.getTime() + 2 * 60_000)
    found = await call("/api/auto")
    expect(found.history[0].stage).toBe("live")
  })
})
