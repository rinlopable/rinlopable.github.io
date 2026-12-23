/*
  Where your work is, on a made-up project: what waits to be pushed, what the
  suggested commands name, and what a pretend deployed website is found to have.
*/
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { writeupVersion } from "../src/lib/writeup-version"
import { plan, publish } from "../studio/services/publish"
import { checkLive, commandsFor, markPushed, publishingView } from "../studio/services/publishing"
import { listWriteups, saveWriteup, openWriteup } from "../studio/services/writeups"
import { makeTemp } from "../studio/services/temp"
import { HOME_NOW, homeProject } from "./fixtures/home"
import { createApp } from "../studio/server/app"

let base = ""
let root = ""
const backups = () => join(base, "backups")
const view = () => publishingView(root, HOME_NOW)
const article = (id: string) => view().articles.find((a) => a.id === id)!
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const run = async (id: string, action: "publish" | "update" | "unpublish") => {
  const { token } = plan(root, { id, action }, HOME_NOW)
  const result = await publish({ id, action, token, root, backupDir: backups(), now: HOME_NOW, build: async () => ({ ok: true, log: "" }) })
  expect(result.ok).toBe(true)
}

/* a website: it has whatever was "deployed" to it, and can be switched off */
let answers = new Map<string, string>()
let server: ReturnType<typeof Bun.serve>
const asked: string[] = []
const get = (url: string, init: RequestInit) => {
  const { pathname } = new URL(url)
  asked.push(pathname)
  return fetch(`http://127.0.0.1:${server.port}${pathname}`, init)
}
/** what a push and a finished build would put online right now */
function deploy() {
  const published = listWriteups(root).filter((w) => !w.draft)
  answers = new Map(published.map((w) => [`/writeups/${w.id}/`, "<h1>page</h1>"]))
  answers.set("/writeups-version.json", JSON.stringify(Object.fromEntries(published.map((w) => [w.id, { version: writeupVersion(root, w.path), title: w.title }]))))
}

beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => {
    const found = answers.get(new URL(request.url).pathname)
    return found === undefined ? new Response("no", { status: 404 }) : new Response(found)
  } })
})
afterAll(() => server.stop(true))
beforeEach(() => {
  base = makeTemp("studio-publishing-")
  root = join(base, "project")
  mkdirSync(root, { recursive: true })
  homeProject(root, backups())
  view()
  answers = new Map()
  asked.length = 0
})
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

const PAPER = "demo-ctf-2026/paper-boat"
const DRUM = "demo-ctf-2026/tin-drum"
const check = async (id: string) => (await checkLive(root, HOME_NOW, [id], get))[id]

describe("waiting to be pushed", () => {
  test("nothing waits at first, and a draft never does", () => {
    expect(view().pending).toEqual([])
    expect(view().commands).toEqual([])
    appendFileSync(join(root, "drafts/demo-ctf-2026/tin-drum/index.md"), "more\n")
    expect(view().pending).toEqual([])
    expect(article(DRUM).state).toBe("draft")
  })

  test("publishing lists exactly the public files, and the commands name nothing private", async () => {
    await run(DRUM, "publish")
    const { pending, commands } = view()
    expect(pending.map((p) => p.path)).toContain("src/content/writeups/demo-ctf-2026/tin-drum/index.md")
    expect(pending.every((p) => /^(src\/content|data|public)\//.test(p.path) && !p.path.startsWith("data/activity/private/"))).toBe(true)
    expect(commands).toHaveLength(4)
    expect(commands.join("\n")).not.toMatch(/drafts\/|\.studio|private|backup|studio-tmp|add \.|add -A/)
    expect(commands[2]).toBe('git commit -m "writeup: tin drum"')
    expect(article(DRUM).state).toBe("waiting")
  })

  test("saying you pushed counts only the files as you were shown them", async () => {
    await run(DRUM, "publish")
    const shown = view().pending
    appendFileSync(join(root, "src/content/writeups/demo-ctf-2026/tin-drum/index.md"), "edited outside studio\n")
    const { marked, left } = markPushed(root, HOME_NOW, shown)
    expect(left).toBe(1)
    expect(marked).toBe(shown.length - 1)
    expect(view().pending.map((p) => p.path)).toEqual(["src/content/writeups/demo-ctf-2026/tin-drum/index.md"])
    markPushed(root, HOME_NOW, view().pending)
    expect(article(DRUM)).toMatchObject({ state: "here", saidPushed: true, live: undefined })
  })

  test("an edit kept apart is not something to push", () => {
    const doc = openWriteup(root, PAPER)
    saveWriteup(root, PAPER, { hash: doc.hash, body: "new words\n" }, HOME_NOW)
    expect(view().pending).toEqual([])
    expect(article(PAPER)).toMatchObject({ state: "here", changes: true })
  })

  test("unpublishing waits too, as a removal", async () => {
    await run(PAPER, "unpublish")
    expect(article(PAPER).state).toBe("unpublishing")
    expect(view().pending.some((p) => p.change === "remove" && p.path.includes("paper-boat"))).toBe(true)
  })

  test("a quote in a path stays inside PowerShell's quotes", () => {
    expect(commandsFor([{ path: "public/it's.png", change: "add", sha: "x" }], 'a "b" $c')).toEqual(["git status", "git add -- 'public/it''s.png'", 'git commit -m "a b c"', "git push"])
  })

  test("an archived solve you kept private stays out, even when its write-up is public", async () => {
    await run("harbor-demo-2023/tide-clock", "publish")
    const listed = view().pending.map((p) => p.path)
    for (const path of listed.filter((p) => !p.includes("/writeups/"))) {
      expect(readFileSync(join(root, path), "utf8")).not.toMatch(/Low Water|Spring Tide/)
    }
  })

  test("the review says what the numbers do, and an archive article never adds a competition", () => {
    const { review } = plan(root, { id: "harbor-demo-2023/tide-clock", action: "publish" }, HOME_NOW)
    expect(review.isNew).toBe(true)
    const by = Object.fromEntries(review.effects!.map((e) => [e.key, e]))
    expect(by.competition.to).toBe(by.competition.from)
  })
})

describe("through studio", () => {
  test("its own routes answer, and only to the signed-in page", async () => {
    const port = 4999
    const origin = `http://127.0.0.1:${port}`
    const app = createApp({ root, backupDir: backups(), port, now: () => HOME_NOW, net: { get: async () => new Response("no", { status: 404 }) } })
    const ask = (path: string, input?: unknown, headers: Record<string, string> = {}) =>
      app.fetch(new Request(`${origin}${path}`, { method: input ? "POST" : "GET", headers: { host: `127.0.0.1:${port}`, origin, "content-type": "application/json", ...headers }, ...(input !== undefined && { body: JSON.stringify(input) }) }))
    const { token, csrf } = (await (await ask("/api/session", { code: app.newCode() })).json()) as { token: string; csrf: string }
    const auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
    expect((await ask("/api/publishing", undefined, auth)).status).toBe(200)
    expect((await ask("/api/publishing/pushed", { confirm: true, files: [] }, auth)).status).toBe(200)
    expect((await ask("/api/publishing/check", { ids: [PAPER] }, auth)).status).toBe(200)
    expect((await ask("/api/publishing/check", { ids: [PAPER] }, { ...auth, "x-studio-csrf": "wrong" })).status).toBe(403)
    expect((await ask("/api/publishing")).status).toBe(401)
  })
})

describe("is it online", () => {
  test("the same version is verified, an older one is said to differ, and nothing else is", async () => {
    deploy()
    expect((await check(PAPER)).state).toBe("same")
    expect(article(PAPER).live?.state).toBe("same")
    appendFileSync(join(root, "src/content/writeups/demo-ctf-2026/paper-boat/index.md"), "a correction\n")
    // what was found was about the old words
    expect(article(PAPER).live).toBeUndefined()
    expect((await check(PAPER)).state).toBe("different")
  })

  test("a page that merely answers is not verified", async () => {
    answers.set(`/writeups/${PAPER}/`, "<h1>something</h1>")
    expect((await check(PAPER)).state).toBe("unknown")
    answers.clear()
    expect((await check(PAPER)).state).toBe("missing")
  })

  test("not deployed yet, unpublished but still online, and gone", async () => {
    deploy()
    await run(DRUM, "publish")
    expect((await check(DRUM)).state).toBe("missing")
    await run(PAPER, "unpublish")
    expect((await check(PAPER)).state).toBe("online")
    deploy()
    expect((await check(PAPER)).state).toBe("gone")
  })

  test("no answer, a failing server, or a redirect elsewhere is unreachable", async () => {
    const down = async () => {
      throw new Error("offline")
    }
    expect((await checkLive(root, HOME_NOW, [PAPER], down))[PAPER].state).toBe("unreachable")
    expect((await checkLive(root, HOME_NOW, [PAPER], async () => new Response("", { status: 503 })))[PAPER].state).toBe("unreachable")
    expect((await checkLive(root, HOME_NOW, [PAPER], async () => new Response("", { status: 302, headers: { location: "https://elsewhere.example/" } })))[PAPER].state).toBe("unreachable")
  })

  test("a draft's address is never asked for", async () => {
    await check(DRUM)
    expect(asked).toEqual(["/writeups-version.json"])
  })

  test("a changed picture is a different version, and line endings are not", () => {
    const path = "src/content/writeups/demo-ctf-2026/paper-boat/index.md"
    put("src/content/writeups/demo-ctf-2026/paper-boat/assets/a.png", "one")
    appendFileSync(join(root, path), "\n![a](./assets/a.png)\n")
    const before = writeupVersion(root, path)
    put(path, readFileSync(join(root, path), "utf8").replaceAll("\n", "\r\n"))
    expect(writeupVersion(root, path)).toBe(before)
    put("src/content/writeups/demo-ctf-2026/paper-boat/assets/a.png", "two")
    expect(writeupVersion(root, path)).not.toBe(before)
  })
})
