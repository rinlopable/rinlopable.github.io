/*
  A repository and its remote, in memory, answering only the commands studio's
  publisher uses. No git runs. `scripts/publish-sandbox.ts` checks the same
  engine against a real one.
*/
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Git, GitResult } from "../studio/services/autopublish/git"

type Tree = Map<string, { mode: string; blob: string }>
type Commit = { tree: Tree; parent?: string; message: string }
const hash = (value: string | Uint8Array) => createHash("sha1").update(value).digest("hex")
/** what core.autocrlf does on the way in */
const cleaned = (content: Uint8Array) => Buffer.from(Buffer.from(content).toString("latin1").replaceAll("\r\n", "\n"), "latin1")

function walk(root: string, folder = ""): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((item) => {
    const path = folder ? `${folder}/${item.name}` : item.name
    return item.isDirectory() ? walk(root, path) : [path]
  })
}

export function fakeGit(root: string) {
  const blobs = new Map<string, Buffer>()
  const commits = new Map<string, Commit>()
  const trees = new Map<string, Tree>()
  const store = (content: Uint8Array) => {
    const data = cleaned(content)
    const id = hash(data)
    blobs.set(id, data)
    return id
  }
  const commit = (tree: Tree, parent: string | undefined, message: string) => {
    const id = hash(JSON.stringify([[...tree].sort(), parent, message]))
    commits.set(id, { tree: new Map(tree), parent, message })
    return id
  }
  const ignored = (path: string) => /^(drafts\/|\.studio\/|data\/activity\/private\/)/.test(path)
  const first: Tree = new Map(walk(root).filter((p) => !ignored(p)).map((p) => [p, { mode: "100644", blob: store(readFileSync(join(root, p))) }]))
  const start = commit(first, undefined, "start")

  const state = {
    branch: "main",
    head: start,
    remote: start,
    url: "https://github.com/example/site.git",
    index: new Map(first) as Tree,
    calls: [] as string[][],
    /** stands in for something that goes wrong, or happens in between */
    before: undefined as undefined | ((args: string[]) => GitResult | void),
  }
  const temps = new Map<string, Tree>()
  const done = (out = "", code = 0, err = ""): GitResult => ({ code, out: Buffer.from(out), err })
  const history = (from: string) => {
    const list: string[] = []
    for (let at: string | undefined = from; at; at = commits.get(at)?.parent) list.push(at)
    return list
  }
  const resolve = (name: string) => (name === "HEAD" || name === "refs/heads/main" ? state.head : name === "refs/remotes/origin/main" ? state.remote : commits.has(name) ? name : undefined)

  const git: Git = async (args, options = {}) => {
    state.calls.push(args)
    const stepped = state.before?.(args)
    if (stepped) return stepped
    const [command, ...rest] = args
    const index = () => (options.index ? (temps.get(options.index) ?? temps.set(options.index, new Map()).get(options.index)!) : state.index)
    const last = rest.at(-1)!
    const entry = (tree: Tree, path: string) => tree.get(path)
    switch (command) {
      case "rev-parse": {
        if (rest[0] === "--show-toplevel") return done(`${root}\n`)
        if (rest[0] === "--absolute-git-dir") return done(`${join(root, ".git")}\n`)
        const id = resolve(last)
        return id ? done(`${id}\n`) : done("", 128, "unknown revision")
      }
      case "symbolic-ref": return state.branch ? done(`${state.branch}\n`) : done("", 1)
      case "remote": return done(`${state.url}\n`)
      case "fetch": return done()
      case "ls-remote": return done(`${state.remote}\trefs/heads/main\n`)
      case "merge-base": return done("", history(resolve(rest[2])!).includes(rest[1]) ? 0 : 1)
      case "log": {
        const [from, to] = last.split("..")
        const seen = new Set(history(resolve(from)!))
        return done(history(resolve(to)!).filter((c) => !seen.has(c)).map((c) => `${c.slice(0, 7)} ${commits.get(c)!.message.split("\n")[0]}`).join("\n"))
      }
      case "diff": {
        const head = commits.get(state.head)!.tree
        const paths = [...new Set([...head.keys(), ...state.index.keys()])].filter((p) => head.get(p)?.blob !== state.index.get(p)?.blob)
        return done(paths.map((p) => `${p}\0`).join(""))
      }
      case "check-ignore": {
        const found = Buffer.from(options.input ?? "").toString().split("\0").filter((p) => p && ignored(p))
        return done(found.map((p) => `${p}\0`).join(""), found.length ? 0 : 1)
      }
      case "ls-tree": {
        const found = entry(commits.get(resolve(rest[1])!)!.tree, last)
        return done(found ? `${found.mode} blob ${found.blob}\t${last}\0` : "")
      }
      case "ls-files": {
        const found = entry(index(), last)
        return done(found ? `${found.mode} ${found.blob} 0\t${last}\0` : "")
      }
      case "cat-file": return blobs.has(last) ? { code: 0, out: blobs.get(last)!, err: "" } : done("", 128, "no such blob")
      case "hash-object": {
        const content = Buffer.from(options.input ?? "")
        return done(`${rest.includes("-w") ? store(content) : hash(cleaned(content))}\n`)
      }
      case "read-tree": {
        temps.set(options.index!, new Map(commits.get(resolve(last)!)!.tree))
        return done()
      }
      case "update-index": {
        if (rest.includes("--refresh")) return done()
        if (!options.index && existsSync(join(root, ".git/index.lock"))) return done("", 128, "index.lock exists")
        if (rest.includes("--force-remove")) index().delete(last)
        else {
          const [mode, blob, ...path] = last.split(",")
          index().set(path.join(","), { mode, blob })
        }
        return done()
      }
      case "write-tree": {
        const id = hash(JSON.stringify([...index()].sort()))
        trees.set(id, new Map(index()))
        return done(`${id}\n`)
      }
      case "commit-tree": return done(`${commit(trees.get(rest[0])!, resolve(rest[2]), Buffer.from(options.input ?? "").toString().trimEnd())}\n`)
      case "rev-list": return done(`${[last, commits.get(last)!.parent].filter(Boolean).join(" ")}\n`)
      case "diff-tree": {
        const [from, to] = rest.slice(-2).map((c) => commits.get(c)!.tree)
        const paths = [...new Set([...from.keys(), ...to.keys()])].filter((p) => from.get(p)?.blob !== to.get(p)?.blob).sort()
        return done(paths.map((p) => `${p}\0`).join(""))
      }
      case "show": return done(`${commits.get(last)!.message}\n`)
      case "push": {
        const [id] = last.split(":")
        if (!history(id).includes(state.remote)) return done("", 1, "! [rejected] non-fast-forward")
        state.remote = id
        return done("ok\n")
      }
      case "update-ref": {
        const [, id, old] = rest
        if (state.head !== old) return done("", 128, "ref moved")
        state.head = id
        return done()
      }
      default: throw new Error(`the publisher should never run: git ${args.join(" ")}`)
    }
  }

  return {
    git,
    state,
    /** someone's own work, outside of studio */
    commitLocally(message: string, path = "notes.txt", content = "x") {
      const tree = new Map(commits.get(state.head)!.tree).set(path, { mode: "100644", blob: store(Buffer.from(content)) })
      state.head = commit(tree, state.head, message)
      state.index = new Map(tree)
    },
    commitRemotely(message: string, path = "from-elsewhere.txt") {
      const tree = new Map(commits.get(state.remote)!.tree).set(path, { mode: "100644", blob: store(Buffer.from(message)) })
      state.remote = commit(tree, state.remote, message)
    },
    stage(path: string, content: string) {
      state.index.set(path, { mode: "100644", blob: store(Buffer.from(content)) })
    },
    commit: (id: string) => commits.get(id)!,
    file: (id: string, path: string) => {
      const found = commits.get(id)!.tree.get(path)
      return found && blobs.get(found.blob)!.toString("utf8")
    },
    changed: (id: string) => {
      const to = commits.get(id)!
      const from = commits.get(to.parent!)!.tree
      return [...new Set([...from.keys(), ...to.tree.keys()])].filter((p) => from.get(p)?.blob !== to.tree.get(p)?.blob).sort()
    },
  }
}
