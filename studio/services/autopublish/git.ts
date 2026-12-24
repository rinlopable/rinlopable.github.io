/*
  The only place studio talks to git, and only for publishing you asked for.

  A commit is put together from the bytes you approved, through an index of its
  own, so your working files and what you staged are never read into it. It is
  checked against the approval, then pushed by its own id. Nothing here can
  force, reset, stash, check out or pull.

  Change anything in this file and `bun run check:publish` has to pass again
  before studio publishes: the pretend git in the tests cannot vouch for a real one.
*/
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export type GitResult = { code: number; out: Buffer; err: string }
export type Git = (args: string[], options?: { input?: string | Uint8Array; index?: string }) => Promise<GitResult>
export type Config = { remote: string; branch: string }
/** a file as you approved it (`content` null: removed), and the blob it replaces */
export type Approved = { path: string; content: Buffer | null; base?: string | null }

export const redact = (text: string) => text.replace(/(\w+:\/\/)[^/\s@]+@/g, "$1…@").trim().slice(-600)

export const engineHash = () =>
  createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url), "utf8").replaceAll("\r\n", "\n")).digest("hex")

const MINUTES = 3

export function realGit(root: string): Git {
  return async (args, options = {}) => {
    const program = Bun.which("git")
    if (!program) return { code: 127, out: Buffer.from(""), err: "git was not found on this computer" }
    const env: Record<string, string | undefined> = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C" }
    // whatever started studio must not point git somewhere else
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR", "GIT_NAMESPACE"]) delete env[name]
    if (options.index) env.GIT_INDEX_FILE = options.index
    // check-ignore takes plain paths and refuses the option
    const literal = args[0] === "check-ignore" ? [] : ["--literal-pathspecs"]
    const child = Bun.spawn([program, "-C", root, ...literal, "-c", "core.quotepath=false", ...args], {
      env,
      stdin: options.input === undefined ? "ignore" : Buffer.from(options.input),
      stdout: "pipe",
      stderr: "pipe",
    })
    const timer = setTimeout(() => child.kill(), MINUTES * 60_000)
    const [out, err, code] = await Promise.all([new Response(child.stdout).arrayBuffer(), new Response(child.stderr).text(), child.exited])
    clearTimeout(timer)
    return { code, out: Buffer.from(out), err }
  }
}

export class GitError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message)
  }
}

const text = (result: GitResult) => result.out.toString("utf8").trim()
async function must(git: Git, what: string, args: string[], options?: Parameters<Git>[1]) {
  const result = await git(args, options)
  if (result.code !== 0) throw new GitError(what, redact(result.err || text(result)))
  return result
}

/** where studio would push from and to, as git sees it now */
export async function inspect(git: Git) {
  const branch = text(await git(["symbolic-ref", "--short", "-q", "HEAD"]))
  const urls = text(await must(git, "there is no remote called origin", ["remote", "get-url", "--push", "--all", "origin"])).split("\n").filter(Boolean)
  if (urls.length !== 1) throw new GitError("origin pushes to more than one address. studio only publishes to one")
  return { branch, remote: urls[0].trim() }
}

const UNFINISHED: [string, string][] = [
  ["MERGE_HEAD", "a merge"], ["rebase-merge", "a rebase"], ["rebase-apply", "a rebase"],
  ["CHERRY_PICK_HEAD", "a cherry-pick"], ["REVERT_HEAD", "a revert"], ["index.lock", "another git command (index.lock is there)"],
]

async function gitDir(git: Git) {
  return text(await must(git, "this folder is not a git repository", ["rev-parse", "--absolute-git-dir"]))
}

const same = (a: string, b: string) => {
  const real = (p: string) => (existsSync(p) ? realpathSync.native(p) : resolve(p))
  return process.platform === "win32" ? real(a).toLowerCase() === real(b).toLowerCase() : real(a) === real(b)
}

const revision = async (git: Git, name: string) => text(await must(git, `git does not know ${name}`, ["rev-parse", "--verify", name]))
export const isAncestor = async (git: Git, older: string, newer: string) => (await git(["merge-base", "--is-ancestor", older, newer])).code === 0

/** everything that has to be true about the repository, whatever is being published */
export async function ready(git: Git, root: string, config: Config) {
  const top = text(await must(git, "this folder is not a git repository", ["rev-parse", "--show-toplevel"]))
  if (!same(top, root)) throw new GitError(`the repository starts at ${top}, not at your project folder`)
  const dir = await gitDir(git)
  for (const [marker, what] of UNFINISHED) if (existsSync(join(dir, marker))) throw new GitError(`${what} is unfinished here. finish it first`)
  const found = await inspect(git)
  if (found.branch !== config.branch) throw new GitError(`you are on ${found.branch || "no branch"}, and studio only publishes from ${config.branch}`)
  if (found.remote !== config.remote) throw new GitError("the address of origin is not the one you set up. set up publishing again")
  await must(git, "github could not be reached, so nothing was published", ["fetch", "--quiet", "--no-tags", "origin", config.branch])
  return { tip: await revision(git, `refs/remotes/origin/${config.branch}`), head: await revision(git, "HEAD") }
}

/** a push sends every commit on the way, so there may be none of yours waiting */
export async function inStep(git: Git, head: string, tip: string) {
  if (head === tip) return
  if (await isAncestor(git, tip, head)) {
    const waiting = text(await must(git, "git could not list your commits", ["log", "--format=%h %s", `${tip}..${head}`]))
    throw new GitError(`you have commits that are not pushed, and publishing would send them too: ${waiting.split("\n").join("; ")}. push them yourself first`)
  }
  throw new GitError("github has commits this computer does not. run “git pull” first")
}

export async function blobAt(git: Git, commit: string, path: string) {
  const line = (await must(git, "git could not read the last commit", ["ls-tree", "-z", commit, "--", path])).out.toString("utf8")
  const found = /^(\d+) blob ([0-9a-f]+)\t/.exec(line)
  return found ? { mode: found[1], blob: found[2] } : null
}

export const contentOf = async (git: Git, blob: string) => (await must(git, "git could not read a file", ["cat-file", "blob", blob])).out

/** the id git would give these bytes at this path, line endings and all */
export const blobOf = async (git: Git, path: string, content: Buffer, write = false) =>
  text(await must(git, `git could not take ${path}`, ["hash-object", ...(write ? ["-w"] : []), "--stdin", `--path=${path}`], { input: content }))

/** what you staged, or what git ignores, among these files */
export async function inTheWay(git: Git, paths: string[]) {
  const staged = (await must(git, "git could not list what you staged", ["diff", "--cached", "--name-only", "-z"])).out.toString("utf8").split("\0")
  const found = await git(["check-ignore", "-z", "--stdin"], { input: paths.map((p) => `${p}\0`).join("") })
  if (found.code !== 0 && found.code !== 1) throw new GitError("git could not say what it ignores", redact(found.err))
  return {
    staged: paths.filter((p) => staged.includes(p)),
    ignored: found.out.toString("utf8").split("\0").filter(Boolean),
  }
}

const indexFile = (root: string) => join(root, ".studio/publish-index")

/** one commit on top of `head`, holding exactly these files */
export async function commitOf(git: Git, root: string, head: string, files: Approved[], message: string) {
  const index = indexFile(root)
  rmSync(index, { force: true })
  try {
    await must(git, "git could not prepare the commit", ["read-tree", head], { index })
    for (const { path, content } of files) {
      if (content === null) await must(git, `git could not remove ${path}`, ["update-index", "--force-remove", "--", path], { index })
      else {
        const mode = (await blobAt(git, head, path))?.mode ?? "100644"
        await must(git, `git could not add ${path}`, ["update-index", "--add", "--cacheinfo", `${mode},${await blobOf(git, path, content, true)},${path}`], { index })
      }
    }
    const tree = text(await must(git, "git could not prepare the commit", ["write-tree"], { index }))
    return text(await must(git, "git could not commit. check your git name and email", ["commit-tree", tree, "-p", head, "-F", "-"], { input: `${message}\n` }))
  } finally {
    rmSync(index, { force: true })
  }
}

/** parent, file list, contents and message: all as approved, or it goes nowhere */
export async function verify(git: Git, commit: string, head: string, files: Approved[], message: string) {
  const wrong = (why: string) => new GitError(`the commit is not exactly what you approved (${why}), so it was not pushed`)
  const parents = text(await must(git, "git could not read the commit", ["rev-list", "--parents", "-n", "1", commit])).split(" ")
  if (parents.length !== 2 || parents[0] !== commit || parents[1] !== head) throw wrong("its parent")
  const listed = (await must(git, "git could not read the commit", ["diff-tree", "-r", "--no-renames", "--name-only", "-z", head, commit])).out.toString("utf8").split("\0").filter(Boolean)
  const wanted = files.map((f) => f.path)
  if (listed.length !== wanted.length || listed.some((p) => !wanted.includes(p))) throw wrong("its list of files")
  for (const { path, content } of files) {
    const there = (await blobAt(git, commit, path))?.blob ?? null
    if (there !== (content === null ? null : await blobOf(git, path, content))) throw wrong(path)
  }
  if (text(await must(git, "git could not read the commit", ["show", "-s", "--format=%B", commit])) !== message.trim()) throw wrong("its message")
}

/** checked once more, right before it leaves. never forced: a moved github refuses it */
export async function push(git: Git, config: Config, commit: string, head: string, files: Approved[], message: string) {
  await verify(git, commit, head, files, message)
  if ((await inspect(git)).remote !== config.remote) throw new GitError("the address of origin changed, so nothing was pushed")
  const listed = text(await must(git, "github could not be reached, so nothing was pushed", ["ls-remote", "origin", `refs/heads/${config.branch}`]))
  if (listed.split(/\s/)[0] !== head) throw new GitError("github changed while studio was getting ready, so nothing was pushed")
  await must(git, "the push did not go through", ["push", "--porcelain", "origin", `${commit}:refs/heads/${config.branch}`])
}

/**
 * Brings your branch and your index up to the commit that is already on github.
 * Only the published files are touched in the index, and only where you staged nothing.
 */
export async function tidy(git: Git, config: Config, commit: string, head: string, files: Approved[]) {
  if (existsSync(join(await gitDir(git), "index.lock"))) throw new GitError("it is published, but another git command is holding this repository. close it, then try again")
  const current = await revision(git, "HEAD")
  if (current === head) await must(git, "it is published, but your branch could not be moved along", ["update-ref", `refs/heads/${config.branch}`, commit, head])
  else if (current !== commit && !(await isAncestor(git, commit, current))) {
    throw new GitError("it is published, but your branch moved in the meantime. run “git pull” yourself, then try again")
  }
  for (const { path, content, base } of files) {
    const staged = /^\d+ ([0-9a-f]+) /.exec((await must(git, "git could not read what you staged", ["ls-files", "-s", "-z", "--", path])).out.toString("utf8"))?.[1] ?? null
    // something you staged since is yours to keep
    if (staged !== (base ?? null)) continue
    if (content === null) await must(git, `git could not tidy ${path}`, ["update-index", "--force-remove", "--", path])
    else await must(git, `git could not tidy ${path}`, ["update-index", "--add", "--cacheinfo", `${(await blobAt(git, commit, path))!.mode},${await blobOf(git, path, content)},${path}`])
  }
  await git(["update-index", "-q", "--refresh"])
}
