import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

let reply: unknown
let requests = 0
const server = Bun.serve({
  port: 0,
  fetch: () => {
    requests++
    return Response.json(reply)
  },
})
afterAll(() => server.stop(true))

const solve = (name: string) => ({ name, date: "22 Jul 2021", category: "RSA" })
const good = { username: "secretname", solved_challenges: [solve("One"), solve("Two")] }

let dir = ""
const file = (name: string) => join(dir, name)
const json = (name: string) => JSON.parse(readFileSync(file(name), "utf8"))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "activity-sync-"))
  mkdirSync(file("private"), { recursive: true })
  writeFileSync(file("private/accounts.json"), JSON.stringify({ cryptohack: { username: "secretname", enabled: true } }))
  writeFileSync(file("manual.json"), JSON.stringify([{ id: "m1", day: "2021-07-22", source: "cryptohack", kind: "solve", count: 3 }]))
  reply = good
  requests = 0
})

async function command(script: string, args: string[], answers: string[], url = `http://localhost:${server.port}`) {
  const child = Bun.spawn(["bun", `scripts/${script}.ts`, ...args], {
    env: { ...process.env, ACTIVITY_DIR: dir, ACTIVITY_CRYPTOHACK_URL: url },
    stdin: new Blob([answers.map((a) => `${a}\n`).join("")]),
    stdout: "pipe",
    stderr: "pipe",
  })
  const out = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text())
  await child.exited
  rmSync(`${dir}.tmp`, { force: true })
  return out
}
const sync = (answers: string[], args: string[] = [], url?: string) => command("sync", args, answers, url)

describe("activity:sync", () => {
  test("previews, reconciles, saves, and is idempotent", async () => {
    const first = await sync(["2", "y"])
    expect(first).toContain("coverage: 2021-07-22 to 2021-07-22")
    expect(first).toContain("new: 2")
    expect(first).toContain("3 → 5")
    const saved = readFileSync(file("cryptohack.json"), "utf8")
    expect(saved).not.toContain("secretname")
    expect(json("cryptohack.json").map((e: { overlap: string }) => e.overlap)).toEqual(["additional", "additional"])

    const again = await sync([], ["--fresh"])
    expect(again).toContain("already saved: 2")
    expect(again).toContain("already up to date")
    expect(readFileSync(file("cryptohack.json"), "utf8")).toBe(saved)
  })

  test("a repeat run within the hour makes no request", async () => {
    await sync(["1", "y"])
    expect(await sync([])).toContain("already up to date")
    expect(requests).toBe(1)
  })

  test("review later is asked again, one by one works, --review reopens", async () => {
    expect(await sync(["3", "y"])).toContain("2 left to review")
    await sync(["4", "1", "2", "y"])
    expect(json("cryptohack.json").map((e: { overlap: string }) => e.overlap).sort()).toEqual(["additional", "included"])
    expect(await sync([])).not.toContain("these are")
    expect(await sync(["2", "y"], ["--review"])).toContain("these are")
    expect(json("cryptohack.json").map((e: { overlap: string }) => e.overlap)).toEqual(["additional", "additional"])
  })

  test("saying no, or cancelling, writes nothing", async () => {
    expect(await sync(["1", "n"])).toContain("nothing saved")
    expect(await sync(["q"])).toContain("cancelled")
    expect(existsSync(file("cryptohack.json"))).toBe(false)
  })

  test("empty, error and unreachable replies keep saved history", async () => {
    await sync(["1", "y"])
    const saved = readFileSync(file("cryptohack.json"), "utf8")
    reply = { username: "secretname", solved_challenges: [] }
    expect(await sync([], ["--fresh"])).toContain("untouched")
    reply = { code: 1001, message: "User does not exist" }
    expect(await sync([], ["--fresh"])).toContain("User does not exist")
    expect(await sync([], ["--fresh"], "http://localhost:1")).toContain("could not reach")
    expect(readFileSync(file("cryptohack.json"), "utf8")).toBe(saved)
  })

  test("platforms without sync say so", async () => {
    expect(await sync([], ["rootme"])).toContain("not available yet")
    expect(requests).toBe(0)
  })
})

describe("activity:setup", () => {
  test("stores one platform and leaves the others", async () => {
    await command("setup", ["htb"], ["otherName", "y", "y"])
    const accounts = json("private/accounts.json")
    expect(accounts.htb).toEqual({ username: "otherName", enabled: true })
    expect(accounts.cryptohack.username).toBe("secretname")
    expect(accounts.portswigger).toEqual({ username: "", enabled: false })
  })

  test("refuses things that are not usernames, and cancel saves nothing", async () => {
    const before = readFileSync(file("private/accounts.json"), "utf8")
    const out = await command("setup", ["cryptohack"], ["crypto{abc}", "q"])
    expect(out).toContain("does not look like a username")
    expect(readFileSync(file("private/accounts.json"), "utf8")).toBe(before)
  })
})
