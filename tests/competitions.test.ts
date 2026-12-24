import { beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseDay } from "../src/lib/activity"
import { competitions, type CompetitionWriteup } from "../src/lib/competitions"
import { addSolves, editSolve, mergeSolves, parseBulk, publicEvent } from "../src/lib/ctfd"
import { makeTemp } from "../studio/services/temp"

const today = "2026-12-22"
const events = addSolves([], "Demo CTF", [
  { name: "Alpha", category: "crypto", day: "2026-03-01" },
  { name: "Beta", category: "misc" },
])
const [alpha, beta] = events[0].solves
const writeup = (slug: string, category: string, extra: Partial<CompetitionWriteup> = {}): CompetitionWriteup => ({
  id: `demo-ctf/${slug}`,
  href: `/writeups/demo-ctf/${slug}`,
  title: slug,
  category,
  slug: "demo-ctf",
  event: "Demo CTF",
  ...extra,
})
const count = (writeups: CompetitionWriteup[], list = events) =>
  competitions(list.map((e) => publicEvent(e)), writeups)

describe("manual solves", () => {
  test("bulk lines, with unknown dates left unknown", () => {
    const { solves, problems } = parseBulk(
      ["Alpha | Cryptography | 2026-03-01", "Beta | misc |", "Gamma|Reverse Engineering|u", ""],
      today,
      parseDay,
    )
    expect(problems).toEqual([])
    expect(solves).toEqual([
      { name: "Alpha", category: "crypto", day: "2026-03-01" },
      { name: "Beta", category: "misc" },
      { name: "Gamma", category: "rev" },
    ])
    const bad = parseBulk(["x", "a | web | 2027-01-01", "CTF{nope} | web"], today, parseDay)
    expect(bad.solves).toEqual([])
    expect(bad.problems).toHaveLength(3)
  })

  test("each gets a stable uid that survives edits", () => {
    expect(alpha.uid).toMatch(/^[a-z]{12}$/)
    expect(alpha.uid).not.toBe(beta.uid)
    const next = editSolve(events, "demo ctf", alpha.uid!, { ...alpha, name: "Renamed", uid: "other" })
    expect(next[0].solves[0]).toMatchObject({ name: "Renamed", uid: alpha.uid })
    expect(editSolve(events, "Demo CTF", alpha.uid!)[0].solves).toHaveLength(1)
    expect(editSolve(editSolve(events, "Demo CTF", alpha.uid!), "Demo CTF", beta.uid!)).toEqual([])
  })

  test("a later import of a look-alike is asked about, never merged on its own", () => {
    const incoming = [{ ref: 7, name: "alpha", category: "crypto", day: "2026-03-01", uid: "x" }]
    const unsure = mergeSolves(events[0].solves, incoming)
    expect(unsure.ambiguous).toHaveLength(1)
    expect(unsure.solves).toEqual(events[0].solves)
    expect(unsure.added).toEqual([])
    const same = mergeSolves(events[0].solves, incoming, () => true)
    expect(same.solves).toHaveLength(2)
    expect(same.solves[0]).toMatchObject({ uid: alpha.uid, ref: 7 })
    expect(mergeSolves(events[0].solves, incoming, () => false).solves).toHaveLength(3)
  })
})

describe("counted once on /solved", () => {
  test("write-ups alone are counted, per event", () => {
    const { rows } = competitions([], [writeup("a", "crypto"), writeup("b", "web"), writeup("n", "notes")])
    expect(rows).toEqual([expect.objectContaining({ name: "Demo CTF", total: 2 })])
  })

  test("a linked write-up adds its link, not a solve", () => {
    for (const w of [writeup("a", "crypto", { uid: `solve:${alpha.uid}` })]) {
      const { rows, warnings } = count([w])
      expect(rows[0].total).toBe(2)
      expect(rows[0].solves[0]).toMatchObject({ name: "a", href: w.href, day: "2026-03-01" })
      expect(warnings).toEqual([])
    }
  })

  test("an unlinked write-up is not added on top of a solve it may be", () => {
    const { rows, warnings } = count([writeup("a", "crypto")])
    expect(rows[0].total).toBe(2)
    expect(JSON.stringify(rows)).not.toContain("demo-ctf/a")
    expect(warnings).toHaveLength(1)
    // nothing recorded in that category, so it really is another one
    expect(count([writeup("w", "web")]).rows[0].total).toBe(3)
  })
})

describe("what a write-up may not add", () => {
  const about = { uid: `solve:${alpha.uid}` }

  test("a second article about the same solve", () => {
    const { rows, warnings } = count([writeup("a", "crypto", about), writeup("b", "crypto", about)])
    expect(rows[0].total).toBe(2)
    expect(warnings).toEqual([])
  })

  test("two articles carrying one id, about a solve nobody recorded", () => {
    const { rows } = count([writeup("a", "web", { uid: "x:1" }), writeup("b", "web", { uid: "x:1" })])
    expect(rows[0].total).toBe(3)
  })

  test("an article about a practice solve, in the competition's folder", () => {
    for (const uid of ["practice:abc", "cryptohack:rsa/a", "pwncollege:a"]) {
      expect(count([writeup("w", "web", { uid })]).rows[0].total).toBe(2)
      expect(competitions([], [writeup("w", "web", { uid })]).rows).toEqual([])
    }
  })
})

describe("the commands and public files", () => {
  let dir = ""
  const path = (name: string) => join(dir, name)
  const read = (name: string) => readFileSync(path(name), "utf8")
  beforeEach(() => {
    dir = makeTemp("comp-")
    mkdirSync(path("drafts/demo-ctf/secret-slug"), { recursive: true })
    mkdirSync(path("writeups/demo-ctf"), { recursive: true })
    const head = (title: string, draft: string) => `---\ntitle: ${title}\ncategory: crypto\n${draft}---\nx\n`
    writeFileSync(path("drafts/demo-ctf/secret-slug/index.md"), head("Hidden Name", ""))
    writeFileSync(path("writeups/demo-ctf/other-slug.md"), head("Other Name", "draft: true # later\n"))
  })
  const cli = async (args: string[], input: string[]) => {
    const proc = Bun.spawn(["bun", "scripts/ctfd.ts", ...args], {
      env: {
        ...process.env,
        ACTIVITY_DIR: dir,
        COMPETITIONS_FILE: path("competitions.json"),
        WRITEUPS_DIR: path("writeups"),
        DRAFTS_DIR: path("drafts"),
      },
      stdin: new Blob([input.join("\n") + "\n"]),
      stdout: "pipe",
      stderr: "pipe",
    })
    const out = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text())
    await proc.exited
    return out
  }
  const lines = ["Hidden Name | crypto | 2026-03-01", "Other Name | crypto", ""]

  test("previewing writes nothing", async () => {
    const out = await cli(["add", "Demo CTF"], [...lines, "y", "y", "n"])
    expect(out).toContain("what becomes public")
    expect(existsSync(path("competitions.json"))).toBe(false)
    expect(existsSync(path("private/ctfd.json"))).toBe(false)
  })

  test("names and draft slugs never reach the public files, even when linked", async () => {
    await cli(["add", "Demo CTF"], [...lines, "y", "y", "y"])
    const saved = JSON.parse(read("private/ctfd.json"))[0].solves
    expect(saved.map((s: { writeup?: string }) => s.writeup)).toEqual(["demo-ctf/secret-slug", "demo-ctf/other-slug"])
    const out = read("competitions.json") + read("ctf-solved.json")
    for (const secret of ["Hidden", "Other Name", "secret-slug", "other-slug", "writeup"]) expect(out).not.toContain(secret)
    expect(JSON.parse(read("competitions.json"))[0].total).toBe(2)
  })

  test("adding the same name again asks first, and solves can be removed", async () => {
    await cli(["add", "Demo CTF"], [...lines, "n", "n", "y"])
    await cli(["add", "Demo CTF"], ["Hidden Name | crypto", "", "n"])
    expect(JSON.parse(read("competitions.json"))[0].total).toBe(2)
    await cli(["remove-solve", "Demo CTF"], ["1", "y"])
    expect(JSON.parse(read("competitions.json"))[0].total).toBe(1)
  })
})

test("git is told to leave drafts and private data alone", () => {
  const ignored = readFileSync(join(import.meta.dir, "../.gitignore"), "utf8").split(/\r?\n/)
  for (const line of ["/drafts/", "data/activity/private/"]) expect(ignored).toContain(line)
})
