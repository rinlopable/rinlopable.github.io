import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { MARK, makeTemp, measure, readMark, removeTemp, sweepTemp, unlinkOnly } from "../studio/services/temp"

const SOURCE = join(import.meta.dir, "../studio/services/temp.ts")

// a made-up project with its own node_modules. the real one is never linked here
let project = ""
let made: string[] = []
const put = (folder: string, path: string, text: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), text)
}
const dependency = () => readFileSync(join(project, "node_modules/pkg/index.js"), "utf8")
const copy = () => {
  const folder = makeTemp("rin-temp-copy-", project)
  made.push(folder)
  symlinkSync(join(project, "node_modules"), join(folder, "node_modules"), "junction")
  put(folder, "src/page.txt", "copied")
  return folder
}

beforeEach(() => {
  project = makeTemp("rin-temp-project-")
  put(project, "node_modules/pkg/index.js", "original")
  made = []
})
afterEach(() => {
  for (const folder of made) removeTemp(folder)
  // the made-up node_modules is a real folder, which removeTemp refuses on purpose
  const modules = join(project, "node_modules")
  if (existsSync(modules)) Bun.spawnSync(process.platform === "win32" ? ["cmd", "/c", "ren", modules, "packages"] : ["mv", modules, join(project, "packages")])
  removeTemp(project)
})

describe("clearing temporary folders", () => {
  test("a linked node_modules is unlinked and what it points to is untouched", () => {
    const folder = copy()
    expect(removeTemp(folder)).toBe(true)
    expect(existsSync(folder)).toBe(false)
    expect(dependency()).toBe("original")
  })

  test("links deeper down are not followed either", () => {
    const folder = copy()
    mkdirSync(join(folder, "a/b"), { recursive: true })
    symlinkSync(join(project, "node_modules"), join(folder, "a/b/again"), "junction")
    expect(removeTemp(folder)).toBe(true)
    expect(dependency()).toBe("original")
  })

  test("a node_modules that is a real folder leaves everything where it is", () => {
    const folder = makeTemp("rin-temp-real-", project)
    put(folder, "node_modules/pkg/index.js", "real")
    put(folder, "keep.txt", "keep")
    expect(unlinkOnly(join(folder, "node_modules"))).toBe(false)
    expect(removeTemp(folder)).toBe(false)
    expect(readdirSync(folder).sort()).toEqual([MARK, "keep.txt", "node_modules"])
    Bun.spawnSync(process.platform === "win32" ? ["cmd", "/c", "ren", join(folder, "node_modules"), "packages"] : ["mv", join(folder, "node_modules"), join(folder, "packages")])
    expect(removeTemp(folder)).toBe(true)
  })

  test("nothing outside the temporary folder itself is removed", () => {
    expect(removeTemp(join(project, "node_modules"))).toBe(false)
    expect(dependency()).toBe("original")
  })

  // a checkout can itself sit in the temporary folder, such as one unpacked there to try it
  test("a folder that is a checkout, or holds the program doing the clearing, is left alone", () => {
    const checkout = makeTemp("rin-temp-checkout-", project)
    made.push(checkout)
    put(checkout, ".git/HEAD", "ref")
    put(checkout, "src/page.txt", "work")
    expect(removeTemp(checkout)).toBe(false)
    expect(readFileSync(join(checkout, "src/page.txt"), "utf8")).toBe("work")

    const running = makeTemp("rin-temp-running-", project)
    made.push(running)
    put(running, "temp.ts", readFileSync(SOURCE, "utf8"))
    const code = `const { removeTemp } = await import(${JSON.stringify(join(running, "temp.ts"))}); console.log(removeTemp(${JSON.stringify(running)}))`
    expect(Bun.spawnSync([process.execPath, "-e", code]).stdout.toString().trim()).toBe("false")
    expect(existsSync(join(running, "temp.ts"))).toBe(true)

    // so that the cleanup after this test can take them away
    renameSync(join(checkout, ".git"), join(checkout, "was-git"))
  })

  test("a checkout further down keeps the whole folder, links and all", () => {
    const folder = copy()
    put(folder, "a/clone/.git/HEAD", "ref")
    put(folder, "a/clone/unsaved.txt", "work")
    expect(removeTemp(folder)).toBe(false)
    expect(readFileSync(join(folder, "a/clone/unsaved.txt"), "utf8")).toBe("work")
    expect(readdirSync(folder).sort()).toEqual([MARK, "a", "node_modules", "src"])
    // so that the cleanup after this test can take it away
    renameSync(join(folder, "a/clone/.git"), join(folder, "a/clone/was-git"))
  })

  test("sizes never count what is behind a link", () => {
    const folder = copy()
    const seen = measure(folder)
    expect(seen.links).toHaveLength(1)
    expect(seen.files).toBe(2)
  })

  test("a later start clears only what carries this project's mark and whose maker is gone", () => {
    const stale = copy()
    const busy = copy()
    const other = makeTemp("rin-temp-other-", join(project, "somewhere else"))
    const lookalike = makeTemp("rinverse-preview-", project)
    made.push(other, lookalike)
    const dead = Bun.spawnSync([process.execPath, "-e", "console.log(process.pid)"]).stdout.toString().trim()
    for (const folder of [stale, other]) writeFileSync(join(folder, MARK), JSON.stringify({ ...readMark(folder), pid: Number(dead) }))
    // the name alone proves nothing
    writeFileSync(join(lookalike, MARK), "not ours")
    const gone = sweepTemp(project)
    expect(gone).toEqual([stale])
    expect([busy, other, lookalike].every((f) => existsSync(f))).toBe(true)
    expect(dependency()).toBe("original")
  })

  test("a process that fails or is stopped still clears its folders", () => {
    for (const end of ['throw new Error("broke")', "process.exit(3)", ""]) {
      const code = `const { makeTemp } = await import(${JSON.stringify(SOURCE)}); console.log(makeTemp("rin-temp-exit-")); ${end}`
      const folder = Bun.spawnSync([process.execPath, "-e", code]).stdout.toString().trim()
      expect(folder).toContain("rin-temp-exit-")
      expect(existsSync(folder)).toBe(false)
    }
  })

  // on windows a program that was just told to stop still holds its files for a moment
  test("a folder a just stopped program was holding is cleared too", () => {
    const code = `const { beforeClearing, makeTemp } = await import(${JSON.stringify(SOURCE)})
      const folder = makeTemp("rin-temp-held-")
      const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 20000)"], { cwd: folder })
      beforeClearing(() => child.kill())
      console.log(folder)
      await Bun.sleep(300)
      throw new Error("broke")`
    const folder = Bun.spawnSync([process.execPath, "-e", code]).stdout.toString().trim()
    expect(folder).toContain("rin-temp-held-")
    expect(existsSync(folder)).toBe(false)
  })
})
