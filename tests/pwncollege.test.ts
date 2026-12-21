import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { dojoId, parseModules, parseSolves, pwnEntries } from "../src/lib/pwncollege"

const solve = (timestamp: string, module: string, challenge: string) => ({
  timestamp,
  module_id: module,
  challenge_id: challenge,
})
// 17:30 utc is already the next day in makassar
const old = solve("2023-03-14T17:30:00.123456+00:00", "cryptography", "level-1")
const recent = solve("2025-07-13T01:00:00.000001+00:00", "cryptography", "level-2")
const modules = {
  success: true,
  modules: [
    {
      id: "cryptography",
      name: "Cryptography",
      challenges: [
        { id: "level-1", name: "XOR" },
        { id: "level-2", name: "One Time Pad" },
      ],
    },
  ],
}

describe("pwn.college replies", () => {
  test("dojo ids come from ids or urls", () => {
    expect(dojoId("https://pwn.college/intro-to-cybersecurity/cryptography/")).toBe("intro-to-cybersecurity")
    expect(dojoId("pwn.college/dojo/linux-luminarium")).toBe("linux-luminarium")
    expect(dojoId("Computing-101")).toBe("computing-101")
    for (const bad of ["", "../x", "a b", "https://example.com/x"]) expect(dojoId(bad)).toBeUndefined()
  })

  test("odd shapes and times without an offset are refused", () => {
    expect(() => parseSolves({ success: true })).toThrow("unexpected")
    expect(() => parseSolves({ success: true, solves: [solve("2025-07-13T01:00:00", "a", "b")] })).toThrow()
  })

  test("local day, readable names, no timestamp in the record", () => {
    const solves = parseSolves({ success: true, solves: [old] })
    const { entries } = pwnEntries([{ dojo: "d", solves, names: parseModules(modules) }], {}, [], true)
    expect(entries[0]).toEqual({
      id: expect.stringMatching(/^pw-[0-9a-f]{12}$/),
      day: "2023-03-15",
      source: "pwncollege",
      kind: "solve",
      count: 1,
      category: "crypto",
      title: "Cryptography: XOR",
      origin: "import",
    })
    expect(JSON.stringify(entries)).not.toContain("17:30")
  })

  test("one solve in two dojos is counted once, also across later syncs", () => {
    const solves = parseSolves({ success: true, solves: [old] })
    const names = parseModules(modules)
    const both = pwnEntries([{ dojo: "a", solves, names }, { dojo: "b", solves, names }], {}, [], true)
    expect([both.entries.length, both.repeats]).toEqual([1, 1])

    const first = pwnEntries([{ dojo: "a", solves, names }], {}, [], true)
    const later = pwnEntries([{ dojo: "b", solves, names }], first.ledger, first.entries, true)
    expect(later.entries[0].id).toBe(first.entries[0].id)
  })

  test("a challenge that left the dojo keeps its saved name", () => {
    const solves = parseSolves({ success: true, solves: [old] })
    const first = pwnEntries([{ dojo: "a", solves, names: parseModules(modules) }], {}, [], true)
    const later = pwnEntries([{ dojo: "a", solves, names: {} }], first.ledger, first.entries, true)
    expect(later.entries[0].title).toBe("Cryptography: XOR")
  })
})

// the command itself, against a local stand-in
let solves: Record<string, object[]> = {}
let asked: string[] = []
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url)
    const [dojo, what] = url.pathname.split("/").filter(Boolean)
    asked.push(`${dojo}/${what}`)
    if (!(dojo in solves)) return new Response("not found", { status: 404 })
    if (what === "modules") return Response.json(modules)
    if (url.searchParams.get("username") !== "secretname") {
      return Response.json({ error: "User not found" }, { status: 400 })
    }
    return Response.json({ success: true, solves: solves[dojo] })
  },
})
afterAll(() => server.stop(true))

let dir = ""
const file = (name: string) => join(dir, name)
const json = (name: string) => JSON.parse(readFileSync(file(name), "utf8"))
const accounts = (value: object) => writeFileSync(file("private/accounts.json"), JSON.stringify(value))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "activity-pwn-"))
  mkdirSync(file("private"), { recursive: true })
  accounts({ pwncollege: { username: "secretname", enabled: true, dojos: ["one", "two"] } })
  solves = { one: [old, recent], two: [old], three: [] }
  asked = []
})

async function command(script: string, args: string[], answers: string[] = []) {
  const child = Bun.spawn(["bun", `scripts/${script}.ts`, ...args], {
    env: {
      ...process.env,
      ACTIVITY_DIR: dir,
      ACTIVITY_PWNCOLLEGE_URL: `http://localhost:${server.port}`,
    },
    stdin: new Blob([answers.map((a) => `${a}\n`).join("")]),
    stdout: "pipe",
    stderr: "pipe",
  })
  const out = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text())
  await child.exited
  return out
}
const sync = (answers: string[] = [], ...args: string[]) => command("sync", ["pwncollege", ...args], answers)

describe("activity:sync pwncollege", () => {
  test("previews, saves once per solve, and keeps private things private", async () => {
    const out = await sync(["y"])
    expect(out).toContain("new: 2")
    expect(out).toContain("by module: Cryptography 2")
    expect(out).toContain("1 listed in more than one dojo")
    expect(out).toContain("Cryptography: One Time Pad")
    const saved = readFileSync(file("pwncollege.json"), "utf8")
    expect(json("pwncollege.json").map((e: { day: string }) => e.day)).toEqual(["2023-03-15", "2025-07-13"])
    expect(saved).not.toContain("secretname")
    expect(saved).not.toMatch(/\d\d:\d\d/)
    expect(await sync([], "--fresh")).toContain("already up to date")
    expect(readFileSync(file("pwncollege.json"), "utf8")).toBe(saved)
  })

  test("repeat runs use the cache", async () => {
    await sync(["y"])
    asked = []
    await sync()
    expect(asked).toEqual([])
  })

  test("removing a dojo, or losing its solves, deletes nothing", async () => {
    await sync(["y"])
    const saved = readFileSync(file("pwncollege.json"), "utf8")
    await command("setup", ["pwncollege", "remove", "one"])
    expect(json("private/accounts.json").pwncollege.dojos).toEqual(["two"])
    expect(await sync([], "--fresh")).toContain("kept")
    expect(readFileSync(file("pwncollege.json"), "utf8")).toBe(saved)
  })

  test("a dojo that fails is reported and the others still sync", async () => {
    accounts({ pwncollege: { username: "secretname", enabled: true, dojos: ["nope", "one"] } })
    const out = await sync(["y"])
    expect(out).toContain("nope:")
    expect(json("pwncollege.json")).toHaveLength(2)
  })

  test("a wrong username writes nothing", async () => {
    accounts({ pwncollege: { username: "somebody", enabled: true, dojos: ["one"] } })
    expect(await sync()).toContain("User not found")
    expect(existsSync(file("pwncollege.json"))).toBe(false)
  })

  test("saying no saves neither records nor the ledger", async () => {
    expect(await sync(["n"])).toContain("nothing saved")
    expect(existsSync(file("pwncollege.json"))).toBe(false)
    expect(existsSync(file("private/pwncollege-ledger.json"))).toBe(false)
  })
})

describe("activity:setup pwncollege", () => {
  test("stays off unless you say yes to the unwritten rules", async () => {
    accounts({})
    const out = await command("setup", ["pwncollege"], ["secretname", "intro-to-cybersecurity", "", "", "y"])
    expect(out).toContain("no rule")
    expect(json("private/accounts.json").pwncollege).toMatchObject({
      enabled: false,
      dojos: ["intro-to-cybersecurity"],
    })
  })

  test("adds dojos from ids or urls without duplicates", async () => {
    await command("setup", ["pwncollege", "add", "https://pwn.college/three/x/", "one"])
    expect(json("private/accounts.json").pwncollege.dojos).toEqual(["one", "two", "three"])
  })
})
