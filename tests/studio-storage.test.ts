// Everything here runs on made-up projects in temp folders, never on the real one.
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Conflict, createStore } from "../studio/server/store"
import { backupStatus, createBackup, dailyBackup, listBackups, pendingRecovery, planRestore, recover, restore, resolveBackupDir } from "../studio/services/backup"

let root = ""
let dir = ""
let base = ""
const now = () => new Date("2026-06-15T04:00:00Z")

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const get = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null)

const DRAFT = "drafts/demo/one/index.md"
const PRIVATE = "data/activity/private/ctfd.json"
const PUBLIC = "data/competitions.json"
const LIVE = "src/content/writeups/demo/live.md"

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "studio-store-"))
  root = join(base, "project")
  dir = join(base, "backups")
  put(".gitignore", "/drafts/\ndata/activity/private/\n")
  put(DRAFT, "draft v1")
  put("drafts/demo/one/assets/secret.py", "a challenge file, not a credential")
  put(PRIVATE, "[1]")
  put(PUBLIC, "[2]")
  put(LIVE, "live v1")
  put("data/activity/private/raw/reply.json", "cache")
  put("data/activity/private/token.json", "credential")
  put("data/activity/private/session.har", "cookies")
  put("drafts/demo/one/.index.md.swp", "temporary")
  put("node_modules/x/index.js", "dependency")
  put("dist/index.html", "build")
  put("src/lib/code.ts", "code")
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

describe("safe writes", () => {
  test("write only over the version you read", () => {
    const store = createStore(root)
    const read = store.hash(DRAFT)
    put(DRAFT, "changed in vs code")
    expect(() => store.write(DRAFT, "from studio", { expect: read })).toThrow(Conflict)
    expect(get(DRAFT)).toBe("changed in vs code")
    store.write(DRAFT, "from studio", { expect: store.hash(DRAFT) })
    expect(get(DRAFT)).toBe("from studio")
    // "new file" never replaces an existing one
    expect(() => store.write(DRAFT, "new", { expect: null })).toThrow(Conflict)
    expect(readdirSync(dirname(join(root, DRAFT))).filter((f) => f.endsWith(".studio-tmp"))).toEqual([])
  })

  test("refuses paths that are unsafe, on Windows too", () => {
    const store = createStore(root)
    for (const path of [
      "../outside.md", "src/lib/code.ts", "node_modules/x/index.js", "data/activity/private/raw/reply.json",
      "drafts/CON.md", "drafts/nul", "drafts/a/com1.txt", "drafts/bad<name>.md", "drafts/trailing./x.md",
      "drafts/a b /x.md", "drafts/x.md:stream", "DRAFTS/x.md", ".studio/x.md",
    ]) expect(() => store.write(path, "x", { expect: null })).toThrow("not allowed")
  })

  test("does not write through a junction", () => {
    mkdirSync(join(base, "elsewhere"))
    symlinkSync(join(base, "elsewhere"), join(root, "drafts/link"), "junction")
    expect(() => createStore(root).write("drafts/link/x.md", "x", { expect: null })).toThrow("not allowed")
    expect(readdirSync(join(base, "elsewhere"))).toEqual([])
    unlinkSync(join(root, "drafts/link"))
  })

  test("delete goes to the trash and can come back, without overwriting", () => {
    const store = createStore(root)
    expect(() => store.trash(DRAFT, "old-hash")).toThrow(Conflict)
    const id = store.trash(DRAFT, store.hash(DRAFT)!)
    expect(get(DRAFT)).toBeNull()
    put(DRAFT, "a new one")
    expect(() => store.untrash(id)).toThrow(Conflict)
    rmSync(join(root, DRAFT))
    store.untrash(id)
    expect(get(DRAFT)).toBe("draft v1")
  })

  test("keeps version snapshots", () => {
    const store = createStore(root)
    store.snapshot(DRAFT, now())
    put(DRAFT, "draft v2")
    store.snapshot(DRAFT, now())
    store.snapshot(DRAFT, now())
    const versions = store.snapshots(DRAFT)
    expect(versions).toHaveLength(2)
    expect(versions.map((v) => readFileSync(join(root, ".studio/history", DRAFT, v), "utf8")).sort()).toEqual(["draft v1", "draft v2"])
  })
})

describe("backup", () => {
  test("holds content and private data, nothing else, with checksums", () => {
    const made = createBackup({ root, dir, kind: "manual", now: now() })
    expect(made.files.map((f) => f.path).sort()).toEqual([PRIVATE, PUBLIC, "drafts/demo/one/assets/secret.py", DRAFT, LIVE].sort())
    expect(made.count).toBe(5)
    expect(made.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true)
    expect(made.excluded).toEqual(expect.arrayContaining(["data/activity/private/token.json", "data/activity/private/session.har"]))
    expect(readFileSync(join(dir, made.id, "files", DRAFT), "utf8")).toBe("draft v1")
    expect(listBackups(dir).map((b) => [b.id, b.count, b.kind])).toEqual([[made.id, 5, "manual"]])
  })

  test("never overwrites an earlier one, and a failed one leaves them alone", () => {
    const first = createBackup({ root, dir, kind: "manual", now: now() })
    const second = createBackup({ root, dir, kind: "manual", now: now() })
    expect(second.id).not.toBe(first.id)
    expect(() => createBackup({ root, dir, kind: "manual", now: now(), onFile: () => { throw new Error("disk full") } })).toThrow("disk full")
    expect(readdirSync(dir).sort()).toEqual([first.id, second.id].sort())
    expect(listBackups(dir)).toHaveLength(2)
  })

  test("knows what changed since the last one", () => {
    expect(backupStatus(root, dir)).toEqual({ last: null, changed: 5 })
    createBackup({ root, dir, kind: "manual", now: now() })
    expect(backupStatus(root, dir)).toEqual({ last: now().toISOString(), changed: 0 })
    put(DRAFT, "draft v2")
    put("drafts/demo/two.md", "new")
    expect(backupStatus(root, dir).changed).toBe(2)
  })

  test("must live outside the project, even through a junction", () => {
    expect(() => resolveBackupDir(root, join(root, "backups"))).toThrow("outside")
    expect(() => resolveBackupDir(root, "relative/folder")).toThrow("absolute")
    symlinkSync(join(root, "drafts"), join(base, "sneaky"), "junction")
    expect(() => resolveBackupDir(root, join(base, "sneaky", "b"))).toThrow("outside")
    unlinkSync(join(base, "sneaky"))
    expect(resolveBackupDir(root, dir)).toBe(dir)
  })
})

describe("automatic backup", () => {
  const day = (d: number, hour = 4) => new Date(2026, 5, d, hour)

  test("once a day, only when something changed, and never deletes", () => {
    const first = dailyBackup({ root, dir, now: day(15) })
    expect(first?.kind).toBe("auto")
    put(DRAFT, "edited later the same day")
    expect(dailyBackup({ root, dir, now: day(15, 20) })).toBeNull()
    expect(dailyBackup({ root, dir, now: day(16) })?.kind).toBe("auto")
    expect(dailyBackup({ root, dir, now: day(17) })).toBeNull()
    expect(listBackups(dir)).toHaveLength(2)
  })

  test("a manual backup today already counts", () => {
    createBackup({ root, dir, kind: "manual", now: day(15) })
    put(DRAFT, "edited")
    expect(dailyBackup({ root, dir, now: day(15, 20) })).toBeNull()
  })

  test("nothing to back up, nothing made", () => {
    const empty = join(base, "empty")
    mkdirSync(empty)
    expect(dailyBackup({ root: empty, dir, now: day(15) })).toBeNull()
  })
})

describe("restore", () => {
  const changed = () => {
    const made = createBackup({ root, dir, kind: "manual", now: now() })
    put(DRAFT, "draft v2")
    rmSync(join(root, PRIVATE))
    put("drafts/demo/later.md", "written after the backup")
    return made
  }

  test("shows what it would do, then does only that", () => {
    const made = changed()
    const plan = planRestore(root, dir, made.id)
    expect(plan.replace).toEqual([DRAFT])
    expect(plan.add).toEqual([PRIVATE])
    expect(plan.untouched).toEqual(["drafts/demo/later.md"])
    expect(plan.same).toBe(3)
    expect(get(DRAFT)).toBe("draft v2")

    const result = restore({ root, dir, id: made.id, token: plan.token, now: now() })
    expect([get(DRAFT), get(PRIVATE), get("drafts/demo/later.md")]).toEqual(["draft v1", "[1]", "written after the backup"])
    // what was there before is kept in a safety backup
    expect(readFileSync(join(dir, result.safety, "files", DRAFT), "utf8")).toBe("draft v2")
    expect(pendingRecovery(root)).toBeNull()
  })

  test("refuses when files changed after the preview", () => {
    const made = changed()
    const plan = planRestore(root, dir, made.id)
    put(DRAFT, "draft v3")
    expect(() => restore({ root, dir, id: made.id, token: plan.token, now: now() })).toThrow(Conflict)
    expect(get(DRAFT)).toBe("draft v3")
  })

  test("rejects a damaged or hostile backup before touching anything", () => {
    const made = changed()
    writeFileSync(join(dir, made.id, "files", DRAFT), "tampered")
    expect(() => planRestore(root, dir, made.id)).toThrow("checksum")
    const manifest = JSON.parse(readFileSync(join(dir, made.id, "manifest.json"), "utf8"))
    for (const path of ["../escape.md", "src/lib/code.ts", "data/activity/private/token.json"]) {
      manifest.files[0].path = path
      writeFileSync(join(dir, made.id, "manifest.json"), JSON.stringify(manifest))
      expect(() => planRestore(root, dir, made.id)).toThrow("not allowed")
    }
    expect(() => planRestore(root, dir, "../project")).toThrow("no such backup")
    expect(get(DRAFT)).toBe("draft v2")
  })

  test("will not write private files unless git ignores them", () => {
    const made = changed()
    const plan = planRestore(root, dir, made.id)
    put(".gitignore", "node_modules/\n")
    expect(() => restore({ root, dir, id: made.id, token: plan.token, now: now() })).toThrow(".gitignore")
  })

  test("a failure half way puts everything back", () => {
    const made = changed()
    const { token } = planRestore(root, dir, made.id)
    let writes = 0
    expect(() => restore({ root, dir, id: made.id, token, now: now(), onFile: () => { if (++writes === 2) throw new Error("boom") } })).toThrow("boom")
    expect([get(DRAFT), get(PRIVATE)]).toEqual(["draft v2", null])
    expect(pendingRecovery(root)).toBeNull()
  })

  for (const action of ["finish", "undo"] as const) {
    test(`a restore cut off by a crash can ${action}`, () => {
      const made = changed()
      const { token } = planRestore(root, dir, made.id)
      // a real process that dies after its first write
      const script = join(base, "crash.ts")
      const service = join(import.meta.dir, "../studio/services/backup.ts").replaceAll("\\", "/")
      writeFileSync(script, `import { restore } from "${service}"
restore({ root: ${JSON.stringify(root)}, dir: ${JSON.stringify(dir)}, id: "${made.id}", token: "${token}", now: new Date(), onFile: () => process.exit(3) })`)
      expect(Bun.spawnSync([process.execPath, script]).exitCode).toBe(3)

      expect(pendingRecovery(root)?.backup).toBe(made.id)
      expect(() => restore({ root, dir, id: made.id, token, now: now() })).toThrow("interrupted")
      const report = recover(root, dir, action)
      expect(report.skipped).toEqual([])
      const expected = action === "finish" ? ["draft v1", "[1]"] : ["draft v2", null]
      expect([get(DRAFT), get(PRIVATE)]).toEqual(expected)
      expect(pendingRecovery(root)).toBeNull()
    })
  }
})
