import { beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { collect, parseEntries, type WriteupSource } from "../src/lib/activity"
import { competitions } from "../src/lib/competitions"
import { ctfEntries, linkWriteups, mergeSolves, parseCtfd, publicEvent } from "../src/lib/ctfd"
import { eventRow } from "../src/lib/solved-page"

const today = "2026-12-21"
const row = (id: number, name: string, date?: string, category = "Cryptography") => ({
  challenge_id: id,
  challenge: { id, name, category, value: 100 },
  user: { id: 7, name: "secretname" },
  team: null,
  type: "correct",
  provided: "flag{nope}",
  date,
})
const reply = (...data: unknown[]) => ({ success: true, data })
const solves = parseCtfd(
  reply(row(1, "Alpha", "2026-03-01T17:30:00.000000Z"), row(2, "Beta", "2026-03-01T02:00:00")),
  today,
)
const event = { name: "Demo CTF", showNames: false, solves }

describe("reading a CTFd reply", () => {
  test("converts to the WITA day and keeps nothing private", () => {
    expect(solves).toEqual([
      { ref: 1, name: "Alpha", category: "crypto", day: "2026-03-02" },
      { ref: 2, name: "Beta", category: "crypto", day: "2026-03-01" },
    ])
  })

  test("a missing time stays unknown, repeats count once, wrong rows are refused", () => {
    expect(parseCtfd(reply(row(1, "A"), row(1, "A")), today)).toEqual([
      { ref: 1, name: "A", category: "crypto" },
    ])
    expect(() => parseCtfd({ data: [] }, today)).toThrow("not a CTFd")
    expect(() => parseCtfd(reply(row(1, "A", "yesterday")), today)).toThrow("unreadable")
    expect(() => parseCtfd(reply(row(1, "A", "2027-01-01T00:00:00Z")), today)).toThrow("future")
    expect(() => parseCtfd(reply(row(1, "A"), { ...row(2, "B"), user: { id: 8 } }), today)).toThrow("team")
  })

  test("importing again adds nothing and never moves a saved date", () => {
    const later = [{ ...solves[0], day: "2026-05-05" }, solves[1]]
    const merged = mergeSolves(solves, later)
    expect(merged.added).toEqual([])
    expect(merged.solves).toEqual(solves)
  })
})

describe("what gets published", () => {
  test("no names unless the event allows it", () => {
    const text = JSON.stringify([publicEvent(event), ctfEntries([event])])
    for (const secret of ["Alpha", "Beta", "secretname", "flag", "17:30"]) expect(text).not.toContain(secret)
    expect(publicEvent({ ...event, showNames: true }).solves.map((s) => s.name)).toEqual(["Alpha", "Beta"])
    expect(() => parseEntries(ctfEntries([{ ...event, showNames: true }]))).not.toThrow()
    const [row] = competitions([publicEvent(event)], []).rows
    expect(eventRow(row)).toMatchObject({ label: "Demo CTF", total: 2 })
  })

  const writeup = (slug: string, title: string, solved: string, uid?: string): WriteupSource => ({
    id: `demo-ctf/${slug}`,
    href: `/writeups/demo-ctf/${slug}`,
    title,
    group: { slug: "demo-ctf", name: "demo ctf", kind: "independent" },
    category: "crypto",
    solved,
    uid,
  })
  const run = (showNames: boolean, writeups: WriteupSource[], events = [{ ...event, showNames }]) => {
    const result = collect(ctfEntries(events, writeups), writeups, today)
    return { ...result, solved: result.records.filter((r) => r.kind === "solve") }
  }

  // three challenges of one category on one day, two of them with one name
  const crowd = {
    name: "Demo CTF",
    showNames: false,
    solves: parseCtfd(
      reply(
        row(1, "Alpha", "2026-03-01T01:00:00Z"),
        row(2, "Warmup", "2026-03-01T01:00:00Z"),
        row(3, "Warmup", "2026-03-01T01:00:00Z"),
      ),
      today,
    ),
  }

  test("the challenge id keeps look-alikes apart", () => {
    expect(crowd.solves).toHaveLength(3)
    expect(mergeSolves(crowd.solves, crowd.solves)).toMatchObject({ added: [], dated: 0 })
    expect(publicEvent(crowd).total).toBe(3)
    expect(run(false, [], [crowd]).solved.reduce((n, r) => n + r.count, 0)).toBe(3)
  })

  test("a confirmed link or a challenge id is exactly its own solve", () => {
    const confirmed = { ...crowd, solves: crowd.solves.map((s, i) => (i ? s : { ...s, writeup: "demo-ctf/a" })) }
    for (const [w, events] of [
      [writeup("a", "Alpha", "2026-03-09"), confirmed],
      [writeup("w", "my notes", "2026-03-01", "ctfd:demo-ctf/3"), crowd],
    ] as const) {
      const { solved, warnings } = run(false, [w], [events])
      expect(solved).toHaveLength(3)
      expect(solved.filter((r) => r.href)).toHaveLength(1)
      // the event's time wins over the write-up's
      expect(solved.every((r) => r.day === "2026-03-01")).toBe(true)
      expect(warnings.filter((x) => x.includes("not linked"))).toEqual([])
    }
  })

  test("a matching title is only suggested, and still never counts twice", () => {
    const w = writeup("a", "Alpha", "2026-03-09")
    expect(linkWriteups(crowd, [w]).links.size).toBe(0)
    expect(linkWriteups(crowd, [w]).suggestions.map((s) => s.solve.name)).toEqual(["Alpha"])
    // two challenges share this title: both are offered, neither is chosen
    expect(linkWriteups(crowd, [writeup("w", "Warmup", "2026-03-01")]).suggestions).toHaveLength(2)
    const { solved, warnings } = run(false, [w], [crowd])
    expect(solved).toHaveLength(3)
    expect(warnings.join()).toContain("not linked")
  })
})

describe("the command", () => {
  let dir = ""
  const path = (name: string) => join(dir, name)
  const json = (name: string) => JSON.parse(readFileSync(path(name), "utf8"))
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ctfd-"))
    mkdirSync(path("private/exports"), { recursive: true })
    writeFileSync(path("private/exports/demo.json"), JSON.stringify(reply(row(1, "Alpha", "2026-03-01T01:00:00Z"))))
  })
  const cli = async (args: string[], input: string[]) => {
    const proc = Bun.spawn(["bun", "scripts/ctfd.ts", ...args], {
      env: {
        ...process.env,
        ACTIVITY_DIR: dir,
        COMPETITIONS_FILE: path("competitions.json"),
        WRITEUPS_DIR: path("writeups"),
      },
      stdin: new Blob([input.join("\n") + "\n"]),
      stdout: "pipe",
      stderr: "pipe",
    })
    const out = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text())
    await proc.exited
    return out
  }

  test("previews, asks, saves without names, then publishes and removes on request", async () => {
    await cli(["import", "demo.json"], ["Demo CTF", "n"])
    expect(existsSync(path("competitions.json"))).toBe(false)

    await cli(["import", "demo.json"], ["Demo CTF", "y"])
    expect(json("competitions.json")).toEqual([
      {
        name: "Demo CTF",
        total: 1,
        categories: [["crypto", 1]],
        solves: [{ uid: expect.stringMatching(/^[a-z]{12}$/), category: "crypto", day: "2026-03-01" }],
      },
    ])
    expect(json("ctf-solved.json")).toHaveLength(1)

    expect(await cli(["import", "demo.json"], ["demo ctf"])).toContain("already up to date")
    await cli(["names", "Demo CTF"], ["y"])
    expect(json("ctf-solved.json")[0].title).toBe("Alpha")

    await cli(["remove", "Demo CTF"], ["y"])
    expect(existsSync(path("competitions.json"))).toBe(false)
    expect(json("ctf-solved.json")).toEqual([])
  })

  test("a write-up is linked, a draft is not", async () => {
    mkdirSync(path("writeups/demo-ctf"), { recursive: true })
    const md = (draft: boolean) => `---\r\ntitle: "Alpha"\r\ndraft: ${draft}\r\n---\r\n`
    writeFileSync(path("writeups/demo-ctf/alpha.md"), md(true))
    await cli(["import", "demo.json"], ["Demo CTF", "y"])
    expect(json("ctf-solved.json")[0].writeup).toBeUndefined()
    writeFileSync(path("writeups/demo-ctf/alpha.md"), md(false))
    // published now, but a title is not proof: it asks, and "no" links nothing
    await cli([], ["n"])
    expect(json("ctf-solved.json")[0].writeup).toBeUndefined()
    await cli([], ["y"])
    expect(json("ctf-solved.json")[0].writeup).toBe("demo-ctf/alpha")
  })

  test("a lost private list never overwrites what is published", async () => {
    await cli(["import", "demo.json"], ["Demo CTF", "y"])
    const before = [json("competitions.json"), json("ctf-solved.json")]
    writeFileSync(path("private/ctfd.json"), "[]")
    for (const args of [[], ["import", "demo.json"], ["remove", "Demo CTF"]]) {
      expect(await cli(args, ["Other CTF", "y"])).toContain("restore it")
    }
    expect([json("competitions.json"), json("ctf-solved.json")]).toEqual(before)
  })
})
