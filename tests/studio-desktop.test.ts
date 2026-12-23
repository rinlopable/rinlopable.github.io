import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createApp } from "../studio/server/app"
import { runLauncher } from "../studio/desktop/launcher"
import { makeTemp, removeTemp } from "../studio/services/temp"

const folders: string[] = []
const temp = () => {
  const folder = makeTemp("rin-desk-")
  folders.push(folder)
  return folder
}
afterEach(() => folders.splice(0).forEach(removeTemp))

/** a POST whose body is still on its way, until release() */
function slowPost(app: { port: number; fetch: (r: Request) => Promise<Response> }) {
  let release!: () => void
  const body = new ReadableStream({
    start(c) {
      release = () => {
        c.enqueue(new TextEncoder().encode("{}"))
        c.close()
      }
    },
  })
  const origin = `http://127.0.0.1:${app.port}`
  const done = app.fetch(new Request(`${origin}/api/session`, { method: "POST", headers: { host: `127.0.0.1:${app.port}`, origin }, body }))
  return { release, done }
}

describe("studio server", () => {
  test("says how many changes are still being made", async () => {
    const app = createApp({ root: temp(), backupDir: temp(), port: 4999 })
    expect(app.busy()).toBe(0)
    const post = slowPost(app)
    expect(app.busy()).toBe(1)
    post.release()
    await post.done
    expect(app.busy()).toBe(0)
  })

  test("tells the page it is in the desktop window, so it never points at a terminal", async () => {
    const icon = join(temp(), "cat.png")
    writeFileSync(icon, "not really a png")
    const home = async (app: ReturnType<typeof createApp>) => (await app.fetch(new Request("http://127.0.0.1:4999/", { headers: { host: "127.0.0.1:4999" } }))).text()
    expect(await home(createApp({ root: temp(), backupDir: temp(), port: 4999, icon }))).toContain("<html data-desktop ")
    expect(await home(createApp({ root: temp(), backupDir: temp(), port: 4999 }))).not.toContain("data-desktop")
  })

  test("serves another tab icon when the launcher gives one", async () => {
    const icon = join(temp(), "cat.png")
    writeFileSync(icon, "not really a png")
    const app = createApp({ root: temp(), backupDir: temp(), port: 4999, icon })
    const got = await app.fetch(new Request("http://127.0.0.1:4999/favicon.svg", { headers: { host: "127.0.0.1:4999" } }))
    expect(got.headers.get("content-type")).toBe("image/png")
    expect(await got.text()).toBe("not really a png")
  })
})

/** the launcher with its two pipes in our hands */
function launch(options: { port?: number; runDir?: string } = {}) {
  const said: string[] = []
  let push!: (line: string | null) => void
  const queue: (string | null)[] = []
  let wake: (() => void) | undefined
  push = (line) => {
    queue.push(line)
    wake?.()
  }
  async function* input() {
    for (;;) {
      while (queue.length) {
        const line = queue.shift()!
        if (line === null) return
        yield line
      }
      await new Promise<void>((r) => (wake = r))
    }
  }
  const runDir = options.runDir ?? temp()
  const root = temp()
  const ended = runLauncher({ root, backupDir: temp(), runDir, port: options.port ?? 0, input: input(), say: (line) => said.push(line) })
  const hear = async (start: string) => {
    for (let n = 0; n < 300; n++) {
      const found = said.find((l) => l.startsWith(start))
      if (found) return found
      await Bun.sleep(10)
    }
    throw new Error(`never said ${start}: ${said.join(" | ")}`)
  }
  const page = join(runDir, "start.html")
  const link = () => new URL(JSON.parse(readFileSync(page, "utf8").match(/location\.replace\((".*?")\)/)![1]))
  return { push, hear, ended, said, page, link }
}

async function signIn(link: URL) {
  const code = link.hash.slice("#code=".length)
  return fetch(`${link.origin}/api/session`, { method: "POST", headers: { origin: link.origin }, body: JSON.stringify({ code }) })
}

describe("what the pages say in that window", () => {
  test("only the two places that check for it mention pressing enter in a terminal", () => {
    const app = join(import.meta.dirname, "../studio/app")
    const saying = readdirSync(app).filter((f) => f.endsWith(".js") && f !== "help-text.js" && readFileSync(join(app, f), "utf8").includes("press enter in the terminal"))
    expect(saying.sort()).toEqual(["app.js", "ui.js"])
  })
})

describe("desktop launcher", () => {
  test("puts the one-time link in a file, never in what it says, and removes it once used", async () => {
    const studio = launch()
    await studio.hear("@ready")
    studio.push("open")
    await studio.hear("@open")
    const link = studio.link()
    const code = link.hash.slice(6)
    expect(code.length).toBeGreaterThan(30)
    expect((await signIn(link)).status).toBe(200)
    await studio.hear("@signed-in")
    expect(existsSync(studio.page)).toBe(false)
    expect(studio.said.join("\n")).not.toContain(code)
    studio.push("stop")
    expect(await studio.ended).toBe(0)
  })

  test("ends when its owner goes away, and takes the unused link with it", async () => {
    const studio = launch()
    await studio.hear("@ready")
    studio.push("open")
    await studio.hear("@open")
    const { origin } = studio.link()
    studio.push(null)
    expect(await studio.ended).toBe(0)
    expect(existsSync(studio.page)).toBe(false)
    expect(fetch(origin)).rejects.toThrow()
  })

  test("does not stop while a change is being made, and a reopen cancels the stop", async () => {
    const studio = launch()
    const port = Number((await studio.hear("@ready")).split(" ")[1])
    let release!: () => void
    const body = new ReadableStream({
      start(c) {
        release = () => {
          c.enqueue(new TextEncoder().encode("{}"))
          c.close()
        }
      },
    })
    const origin = `http://127.0.0.1:${port}`
    const post = fetch(`${origin}/api/session`, { method: "POST", headers: { origin }, body })
    await studio.hear("@busy 1")
    let over = false
    studio.ended.then(() => (over = true))
    studio.push("stop")
    await Bun.sleep(400)
    expect(over).toBe(false)
    studio.push("open")
    await studio.hear("@open")
    release()
    await post
    await Bun.sleep(400)
    expect(over).toBe(false)
    studio.push("stop")
    expect(await studio.ended).toBe(0)
  })

  test("will not start beside a studio that already holds the port", async () => {
    const first = launch()
    const port = Number((await first.hear("@ready")).split(" ")[1])
    const second = launch({ port })
    await second.hear("@error studio-running")
    expect(await second.ended).toBe(2)
    first.push("stop")
    await first.ended
  })

  test("takes another port when something else holds it", async () => {
    const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("something else") })
    const studio = launch({ port: other.port })
    const port = Number((await studio.hear("@ready")).split(" ")[1])
    expect(port).not.toBe(other.port!)
    studio.push("stop")
    await studio.ended
    other.stop(true)
  })
})
