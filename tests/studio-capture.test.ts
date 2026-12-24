/* Quick capture: a private draft first, its solve record second. All in a made-up project. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createApp } from "../studio/server/app"
import { listCaptures, startCapture, bindCapture, finishCapture } from "../studio/services/capture"
import { openWriteup, saveWriteup, solveList } from "../studio/services/writeups"
import { baseOf, planPractice, readState, savePractice, type Op } from "../studio/services/practice/service"
import { makeTemp } from "../studio/services/temp"

let base = ""
let root = ""
const now = new Date("2026-12-24T03:00:00Z")
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const read = (path: string) => readFileSync(join(root, path), "utf8")
const ask = (more: Record<string, unknown> = {}) => ({ key: "capture-0001", title: "Tin Drum", category: "crypto", kind: "practice", platform: "picoctf", state: "doing", ...more }) as Parameters<typeof startCapture>[1]
const practice = (op: Op) => {
  const { token } = planPractice(root, op, baseOf(root), now)
  return savePractice({ root, backupDir: join(base, "backups"), op, base: baseOf(root), token, now })
}

beforeEach(() => {
  base = makeTemp("rinverse-test-")
  root = join(base, "project")
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("src/content/writeups/.keep", "")
  put("drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

describe("starting a capture", () => {
  test("makes one private draft, with the platform as its folder", () => {
    const { id } = startCapture(root, ask(), now)
    expect(id).toBe("picoctf/tin-drum")
    expect(read("drafts/picoctf/tin-drum/index.md")).toBe("---\ntitle: Tin Drum\ncategory: crypto\ndraft: true\n---\n\n")
    expect(read("drafts/picoctf/event.yaml")).toContain("kind: platform")
    expect(existsSync(join(root, "src/content/writeups/picoctf"))).toBe(false)
  })

  test("asked again after an interrupted save, it gives the same draft and makes no second one", () => {
    const first = startCapture(root, ask(), now)
    const again = startCapture(root, ask(), now)
    expect(again).toEqual({ id: first.id, resumed: true })
    expect(existsSync(join(root, "drafts/picoctf/tin-drum-2"))).toBe(false)
    expect(listCaptures(root)).toHaveLength(1)
  })

  test("another capture with the same title never writes over the first", () => {
    startCapture(root, ask(), now)
    expect(startCapture(root, ask({ key: "capture-0002" }), now).id).toBe("picoctf/tin-drum-2")
  })

  test("a competition you already have keeps its folder, a new name makes one", () => {
    expect(startCapture(root, ask({ kind: "competition", platform: undefined, event: "demo ctf" }), now).id).toBe("demo-ctf/tin-drum")
    expect(startCapture(root, ask({ key: "capture-0002", kind: "competition", platform: undefined, event: "New CTF 2026" }), now).id).toBe("new-ctf-2026/tin-drum")
  })

  test("an old ctf challenge is marked as archive, so it never counts as playing", () => {
    const { id } = startCapture(root, ask({ kind: "archive", platform: undefined, event: "Old CTF", year: "2024" }), now)
    expect(id).toBe("old-ctf-2024/tin-drum")
    expect(read(`drafts/${id}/index.md`)).toContain("archive: true")
  })

  test("not sure yet goes to a folder of captures, which is not a competition", () => {
    expect(startCapture(root, ask({ kind: "unsure", platform: undefined }), now).id).toBe("captures/tin-drum")
    expect(read("drafts/captures/event.yaml")).toContain("kind: platform")
  })

  test("a title without a-z still gets an address", () => {
    expect(startCapture(root, ask({ title: "秘密" }), now).id).toMatch(/^picoctf\/.+/)
  })

  test("pwn.college gets no write-up, only the record that it was captured", () => {
    expect(startCapture(root, ask({ platform: "pwncollege" }), now)).toEqual({ id: null, resumed: false })
    expect(existsSync(join(root, "drafts/pwncollege"))).toBe(false)
  })

  test("says what is missing instead of guessing", () => {
    expect(() => startCapture(root, ask({ title: " " }), now)).toThrow("title")
    expect(() => startCapture(root, ask({ kind: undefined }), now)).toThrow("how")
    expect(() => startCapture(root, ask({ platform: "nope" }), now)).toThrow("platform")
    expect(() => startCapture(root, ask({ kind: "competition", platform: undefined }), now)).toThrow("event")
    expect(() => startCapture(root, ask({ key: "../x" }), now)).toThrow()
  })
})

describe("the solve behind a capture", () => {
  const todo = () => readState(root).own.backlog[0]

  test("an unfinished one is tied to its backlog entry, and stays private", () => {
    const { id } = startCapture(root, ask(), now)
    practice({ type: "todo-add", rows: [{ name: "Tin Drum", platform: "picoctf", category: "crypto", status: "doing" }] })
    bindCapture(root, "capture-0001", todo().uid)
    expect(openWriteup(root, id!).meta).toBeDefined()
    expect(read(`drafts/${id}/index.md`)).toContain(`uid: practice:${todo().uid}`)
    expect(existsSync(join(root, "data/solved/picoctf.json"))).toBe(false)
  })

  test("solving it later counts it once and keeps the same notes", () => {
    const { id } = startCapture(root, ask(), now)
    practice({ type: "todo-add", rows: [{ name: "Tin Drum", platform: "picoctf", category: "crypto", status: "doing" }] })
    const { uid } = todo()
    bindCapture(root, "capture-0001", uid)
    const doc = openWriteup(root, id!)
    saveWriteup(root, id!, { hash: doc.hash, body: "  my notes\n\n\tindented  \n" }, now)
    practice({ type: "todo-solve", uid, day: "24/12/2026" })

    const [item] = readState(root).lists.picoctf
    expect(item.uid).toBe(uid)
    // linked, so the calendar and the article are one solve
    expect(item.linked).toBe(true)
    expect(openWriteup(root, id!).body).toBe("  my notes\n\n\tindented  \n")
    expect(readState(root).lists.picoctf).toHaveLength(1)
  })

  test("only an entry that is really in your backlog can be tied", () => {
    startCapture(root, ask(), now)
    expect(() => bindCapture(root, "capture-0001", "abcdefghijkl")).toThrow()
  })

  test("a finished capture leaves the open list", () => {
    startCapture(root, ask(), now)
    finishCapture(root, "capture-0001", "solved")
    expect(listCaptures(root)[0].state).toBe("solved")
  })

  test("a draft you deleted is not listed any more", () => {
    startCapture(root, ask(), now)
    rmSync(join(root, "drafts/picoctf/tin-drum"), { recursive: true })
    expect(listCaptures(root)).toEqual([])
  })

  test("a damaged capture list loses no draft and stops nothing", () => {
    put(".studio/captures.json", "{not json")
    expect(listCaptures(root)).toEqual([])
    expect(startCapture(root, ask(), now).id).toBe("picoctf/tin-drum")
    expect(solveList(root)).toEqual([])
  })
})

describe("over studio's own api", () => {
  const PORT = 4991
  const ORIGIN = `http://127.0.0.1:${PORT}`

  async function studio() {
    const app = createApp({ root, backupDir: join(base, "backups"), port: PORT, now: () => now })
    let auth: Record<string, string> = {}
    const call = async (path: string, body?: unknown) => {
      const response = await app.fetch(new Request(`${ORIGIN}${path}`, { method: body ? "POST" : "GET", headers: { host: `127.0.0.1:${PORT}`, origin: ORIGIN, "content-type": "application/json", ...auth }, body: body ? JSON.stringify(body) : undefined }))
      return { status: response.status, ...((await response.json()) as any) }
    }
    const { token, csrf } = await call("/api/session", { code: app.newCode() })
    auth = { authorization: `Bearer ${token}`, "x-studio-csrf": csrf }
    return { call, signOut: () => (auth = {}) }
  }

  test("start, list and finish, and nothing without a session", async () => {
    const { call, signOut } = await studio()
    expect((await call("/api/capture/start", ask())).id).toBe("picoctf/tin-drum")
    await call("/api/capture/state", { key: "capture-0001", state: "later" })
    expect((await call("/api/capture")).captures.map((c: any) => [c.id, c.state])).toEqual([["picoctf/tin-drum", "later"]])
    signOut()
    expect((await call("/api/capture")).status).toBe(401)
    expect((await call("/api/capture/start", ask({ key: "capture-0002" }))).status).toBe(401)
  })
})
