/*
  `bun run check:publish`: studio's publisher, one article and several at once,
  against a real git, in a throwaway
  repository with a local "remote". Nothing of yours is committed or pushed and
  nothing goes over the network. When every check passes it writes one small
  file, .studio/publish-sandbox.json, which lets you turn publishing on.
*/
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { engineHash, realGit } from "./services/autopublish/git"
import { type AutoAsk, createAutopublish } from "./services/autopublish/job"
import { makeTemp } from "./services/temp"

const PROJECT = join(import.meta.dir, "..")
const base = makeTemp("studio-sandbox-")
const root = join(base, "project")
const remote = join(base, "remote.git")
const PUB = "src/content/writeups/demo"

// your own git settings, hooks and sign-ins are left out of this
writeFileSync(join(base, "gitconfig"), "")
process.env.GIT_CONFIG_GLOBAL = join(base, "gitconfig")
process.env.GIT_CONFIG_NOSYSTEM = "1"
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete process.env[name]

function sh(cwd: string, ...args: string[]) {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], { env: process.env, stdout: "pipe", stderr: "pipe" })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`)
  return done.stdout.toString().trimEnd()
}
const put = (folder: string, path: string, content: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), content)
}

let failed = 0
function check(name: string, passed: boolean, seen?: unknown) {
  console.log(`${passed ? "ok  " : "FAIL"}  ${name}`)
  if (!passed) {
    failed++
    if (seen !== undefined) console.log("      saw:", JSON.stringify(seen))
  }
}

const draft = (title: string, body: string) => `---\r\ntitle: ${title}\r\ncategory: crypto\r\ndraft: true\r\n---\r\n\r\n${body}\r\n`

try {
  sh(base, "init", "--bare", "-b", "main", "remote.git")
  mkdirSync(root)
  sh(root, "init", "-b", "main")
  for (const [key, value] of [["user.name", "sandbox"], ["user.email", "sandbox@example.invalid"], ["core.autocrlf", "true"], ["commit.gpgsign", "false"]]) sh(root, "config", key, value)
  put(root, ".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put(root, "notes.txt", "start\n")
  put(root, "data/activity/private/accounts.json", JSON.stringify({ cryptohack: { username: "hidden-account" } }))
  put(root, "drafts/demo/event.yaml", "name: Demo\nkind: competition\nteam: hidden-team\n")
  put(root, "drafts/demo/one/index.md", draft("First Challenge", "![shot](./assets/shot-é.png)\r\n\r\nwords"))
  put(root, "drafts/demo/one/assets/shot-é.png", "not really a picture\r\nbut bytes")
  put(root, "drafts/demo/two/index.md", draft("Second Challenge", "more words"))
  put(root, "drafts/demo/three/index.md", draft("Third Secret", "not yet"))
  put(root, "drafts/demo/four/index.md", draft("Fourth Challenge", "goes with the third"))
  put(root, "drafts/demo/five/index.md", draft("Fifth Secret", "left out of the batch"))
  sh(root, "add", "-A")
  sh(root, "commit", "-m", "start")
  sh(root, "remote", "add", "origin", remote.replaceAll("\\", "/"))
  sh(root, "push", "-u", "origin", "main")

  let builds = true
  const open = () => createAutopublish({
    root,
    backupDir: join(base, "backups"),
    now: () => new Date(),
    git: realGit(root),
    get: async () => new Response("", { status: 404 }),
    build: async () => ({ ok: builds, log: "" }),
    quickBuild: async () => ({ ok: builds, log: "" }),
  })
  let auto = open()
  put(root, ".studio/publish-sandbox.json", JSON.stringify({ engine: engineHash() }))
  await auto.enable(await auto.detect())

  const finished = async () => {
    while (auto.running()) await Bun.sleep(100)
    return (await auto.view()).job!
  }
  const publishNow = async (ask: AutoAsk) => {
    const found = await auto.plan(ask)
    if (found.blockers.length) throw new Error(`blocked: ${found.blockers.join("; ")}`)
    await auto.start(ask.all || ask.items ? ask : { ...ask, date: found.date }, found.token, (task) => task())
    return finished()
  }
  const there = () => sh(remote, "rev-parse", "refs/heads/main")
  const here = () => sh(root, "rev-parse", "HEAD")
  const committed = (commit: string) => sh(remote, "-c", "core.quotepath=false", "diff-tree", "-r", "--no-commit-id", "--name-only", commit).split("\n").sort()
  const listed = () => sh(remote, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "main")
  const status = () => sh(root, "-c", "core.quotepath=false", "status", "--porcelain").split("\n").filter(Boolean)

  /* 1. a first publication, with something of your own staged */
  put(root, "notes.txt", "staged by me\n")
  sh(root, "add", "notes.txt")
  let parent = there()
  let job = await publishNow({ id: "demo/one", action: "publish" })
  check("the publish reached github", job.stage === "deploying" && job.commit === there(), job)
  check("one commit on top of what was there", sh(remote, "rev-parse", "main^") === parent)
  check("with exactly the approved files", committed(there()).join() === [`${PUB}/event.yaml`, `${PUB}/one/assets/shot-é.png`, `${PUB}/one/index.md`].sort().join(), committed(there()))
  check("no draft and no team name went out", !listed().includes("drafts/") && !sh(remote, "show", `main:${PUB}/event.yaml`).includes("hidden-team"))
  check("line endings are stored the usual way", !sh(remote, "show", `main:${PUB}/one/index.md`).includes("\r"))
  check("your branch moved along", here() === there())
  check("your staged change is still staged, and nothing else differs", status().join() === "M  notes.txt", status())

  /* 2. a commit of your own that is not pushed */
  sh(root, "commit", "-m", "wip: my own thing")
  parent = there()
  let found = await auto.plan({ id: "demo/two", action: "publish" })
  check("an unpushed commit of yours blocks publishing", found.blockers.join().includes("wip: my own thing"), found.blockers)
  check("and nothing was pushed", there() === parent)
  sh(root, "push", "origin", "main")

  /* 3. github refuses the push, then accepts it */
  // the mode matters on linux and macos. git for windows runs a hook by its first line
  put(remote, "hooks/pre-receive", "#!/bin/sh\necho sandbox-says-no >&2\nexit 1\n")
  chmodSync(join(remote, "hooks/pre-receive"), 0o755)
  parent = there()
  job = await publishNow({ id: "demo/two", action: "publish" })
  check("a refused push is reported as failed", job.stage === "failed" && job.at === "pushing", job)
  // not just any failure: the hook on the other side has to be what said no
  check("because the other side refused it", job.error?.detail?.includes("sandbox-says-no") === true, job.error)
  check("and neither side moved", there() === parent && here() === parent)
  rmSync(join(remote, "hooks/pre-receive"))
  auto.retry()
  job = await finished()
  check("trying again publishes it", job.stage === "deploying" && sh(remote, "rev-parse", "main^") === parent, job)
  check("your repository is clean", here() === there() && status().length === 0, status())

  /* 4. github has something you do not */
  sh(base, "clone", remote, "other")
  const other = join(base, "other")
  for (const [key, value] of [["user.name", "other"], ["user.email", "other@example.invalid"], ["commit.gpgsign", "false"]]) sh(other, "config", key, value)
  put(other, "from-elsewhere.txt", "hello\n")
  sh(other, "add", "-A")
  sh(other, "commit", "-m", "edited elsewhere")
  sh(other, "push", "origin", "main")
  found = await auto.plan({ id: "demo/three", action: "publish" })
  check("a newer github blocks publishing and asks you to pull", found.blockers.join().includes("git pull"), found.blockers)
  sh(root, "pull", "--ff-only")

  /* 5. sending what is waiting */
  put(root, `${PUB}/one/index.md`, `${readFileSync(join(root, PUB, "one/index.md"), "utf8")}\r\na later line\r\n`)
  job = await publishNow({ all: true })
  check("a waiting change can be sent", job.stage === "deploying" && sh(remote, "show", `main:${PUB}/one/index.md`).includes("a later line"), job)
  check("as that one file", committed(there()).join() === `${PUB}/one/index.md`, committed(there()))
  check("and the repository is clean", status().length === 0, status())

  /* 6. several at once, with a build that fails, a refused push and a restart */
  const both: AutoAsk = { items: [{ id: "demo/three", action: "publish" }, { id: "demo/four", action: "publish" }] }
  const drafts = () => ["three", "four"].every((n) => existsSync(join(root, `drafts/demo/${n}/index.md`)) && !existsSync(join(root, `${PUB}/${n}/index.md`)))
  const send = async () => auto.start(both, (await auto.plan(both)).token, (task) => task())
  parent = there()
  builds = false
  const broken = await send()
  check("a batch that does not build changes nothing", !broken.ok && drafts() && there() === parent && here() === parent && status().length === 0, status())
  builds = true

  put(remote, "hooks/pre-receive", "#!/bin/sh\necho sandbox-says-no >&2\nexit 1\n")
  chmodSync(join(remote, "hooks/pre-receive"), 0o755)
  const approved = (await auto.plan(both)).token
  const first = auto.start(both, approved, (task) => task())
  const twice = await auto.start(both, approved, (task) => task()).then(() => "accepted", (e: Error) => e.message)
  check("sending the same batch twice is refused", twice.includes("already running"), twice)
  await first
  job = await finished()
  check("a refused batch push is reported as failed", job.stage === "failed" && job.at === "pushing" && there() === parent, job)
  rmSync(join(remote, "hooks/pre-receive"))

  // edited after you approved it, and studio closed and opened again
  const late = `${PUB}/three/index.md`
  put(root, late, `${readFileSync(join(root, late), "utf8")}\r\nwritten after approving\r\n`)
  auto = open()
  auto.retry()
  job = await finished()
  check("after a restart, trying again sends the batch", job.stage === "deploying" && sh(remote, "rev-parse", "main^") === parent, job)
  check("as one commit with exactly the two articles", committed(there()).join() === [`${PUB}/four/index.md`, `${PUB}/three/index.md`].join(), committed(there()))
  check("in the words you approved, not the later ones", !sh(remote, "show", `main:${late}`).includes("written after approving"))
  check("each article is followed on its own", job.articles.map((a) => a.id).sort().join() === "demo/four,demo/three", job.articles)
  check("the one you left out stayed private", !listed().includes(`${PUB}/five/`) && !sh(remote, "show", `main:${PUB}/event.yaml`).includes("five"))
  const again = await send().then(() => "accepted", (e: Error) => e.message)
  check("and the same batch cannot be published a second time", again !== "accepted", again)
  sh(root, "checkout", "--", late)

  /* 7. taking one down */
  job = await publishNow({ id: "demo/one", action: "unpublish" })
  check("unpublishing removes it from github", job.stage === "deploying" && !listed().includes(`${PUB}/one/`), listed())
  check("and the repository is clean", here() === there() && status().length === 0, status())

  /* 8. everything that ever reached the other side, old versions too */
  const history = sh(remote, "cat-file", "--batch-all-objects", "--batch")
  check("the history can be read: a published article is in it", history.includes("goes with the third"))
  for (const [what, secret] of [
    ["the team name", "hidden-team"],
    ["an account name", "hidden-account"],
    ["the draft you left out", "Fifth Secret"],
    ["words written after you approved", "written after approving"],
  ] as const) check(`not in any version on github: ${what}`, !history.includes(secret))
} catch (error) {
  failed++
  console.log("FAIL  the sandbox stopped:", (error as Error).message)
} finally {
  // a folder windows is still holding is no reason to lose the result
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  } catch {
    console.log(`      (the throwaway folder could not be removed, you can delete it yourself: ${base})`)
  }
}

if (failed) {
  console.log(`\n${failed} failed. publishing from studio stays off.`)
  process.exit(1)
}
put(PROJECT, ".studio/publish-sandbox.json", `${JSON.stringify({ engine: engineHash(), at: new Date().toISOString() })}\n`)
console.log("\nall passed. open studio → publishing → set up publishing from studio.")
