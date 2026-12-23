// Real production builds of a throwaway copy of the site with made-up write-ups,
// then every output file is opened: nothing belonging to a draft may be in it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import sharp from "sharp"
import { makeTemp, removeTemp } from "../studio/services/temp"

const ROOT = join(import.meta.dir, "..")
const RASTER = /\.(png|jpe?g|webp|avif|gif)$/i

type Name = "alpha" | "bravo" | "charlie"
type Rgb = [number, number, number]

// one colour per picture, so it can be recognised after being resized or converted
const PICTURES: Record<Name, Record<string, Rgb>> = {
  alpha: { "shot.png": [200, 20, 20], "cover.png": [200, 120, 20] },
  bravo: { "bravo-shot.png": [20, 160, 20] },
  charlie: { "shot.png": [20, 20, 200], "hidden.png": [140, 20, 200] },
}
/** text that only that write-up contains */
const marks = (name: Name) =>
  ["TITLE", "BODY", "DESC", "TAG", "ALT", "SECRET", "FILE"].map((part) => `${name}-${part}`.toLowerCase() + "-mark")

let site: string

const put = (path: string, content: string | Buffer) => {
  mkdirSync(dirname(join(site, path)), { recursive: true })
  writeFileSync(join(site, path), content)
}

function writeup(name: Name, draft: boolean) {
  const [title, body, desc, tag, alt, secret, file] = marks(name)
  const folder = name !== "bravo"
  const pictures = Object.keys(PICTURES[name])
  const at = folder ? "./assets/" : "./bravo-files/"
  put(
    `src/content/writeups/fixture-ctf/${folder ? `${name}/index.md` : `${name}.md`}`,
    [
      "---",
      `title: "${title}"`,
      "category: crypto",
      `description: "${desc}"`,
      `tags: ["${tag}"]`,
      ...(name === "alpha" ? [`cover: ${at}cover.png`, `coverAlt: "${alt}"`] : []),
      ...(draft ? [name === "bravo" ? "draft: true # not yet" : "draft: true"] : ["date: 2026-01-02"]),
      "---",
      "",
      body,
      "",
      `![${alt}](${at}${pictures[0]})`,
      "",
      `[solver](${at}${file}.py)`,
      "",
      `flag: :spoiler[${secret}]`,
      ...(name === "charlie" ? ["", ":::spoiler", `![hidden](${at}hidden.png)`, ":::"] : []),
      "",
    ].join("\n"),
  )
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  )

// what sits in drafts/ must never ship, even without a draft line
const LOCAL: Rgb = [20, 180, 180]
const LOCAL_MARKS = ["local-title-mark", "local-body-mark", "local-event-mark", "local-file-mark"]

async function build(published: Name[]) {
  for (const name of Object.keys(PICTURES) as Name[]) writeup(name, !published.includes(name))
  // no --force: whatever the previous build cached must not come back
  const run = Bun.spawnSync(
    [Bun.which("node") ?? process.execPath, "node_modules/astro/bin/astro.mjs", "build", "--config", "astro.fixture.mjs"],
    // bun test sets NODE_ENV=test, which would quietly make this a development build
    { cwd: site, env: { ...process.env, NODE_ENV: "production", ASTRO_TELEMETRY_DISABLED: "1" } },
  )
  if (run.exitCode !== 0) throw new Error(run.stdout.toString() + run.stderr.toString())

  const dist = join(site, "dist")
  const files = walk(dist).map((path) => relative(dist, path).replaceAll("\\", "/"))
  const text = files.map((f) => `${f}\n${readFileSync(join(dist, f)).toString("latin1")}`).join("\n")
  const colours = await Promise.all(
    files
      .filter((f) => RASTER.test(f))
      .map(async (f) => {
        const { data } = await sharp(join(dist, f)).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        return [data[0], data[1], data[2]] as Rgb
      }),
  )
  const has = (rgb: Rgb) => colours.some((c) => c.every((v, i) => Math.abs(v - rgb[i]) < 12))
  return { files, text, has }
}

async function check(published: Name[]) {
  const out = await build(published)
  for (const name of Object.keys(PICTURES) as Name[]) {
    const live = published.includes(name)
    for (const [picture, rgb] of Object.entries(PICTURES[name])) {
      expect({ picture: `${name}/${picture}`, inBuild: out.has(rgb) }).toEqual({ picture: `${name}/${picture}`, inBuild: live })
    }
    const page = `writeups/fixture-ctf/${name}/index.html`
    expect(out.files.includes(page)).toBe(live)
    expect(out.files.includes(`og/fixture-ctf/${name}.png`)).toBe(live)
    if (!live) expect(marks(name).filter((mark) => out.text.includes(mark))).toEqual([])
    else expect(out.text).toContain(marks(name)[0])
  }
  // the listing is only worth indexing once it lists something; projects has nothing
  expect(out.has(LOCAL)).toBe(false)
  // studio and its local state are never part of the site
  for (const mark of ["studio-state-mark", "rinverse studio", "studio_session"]) expect(out.text).not.toContain(mark)
  expect(LOCAL_MARKS.filter((mark) => out.text.toLowerCase().includes(mark))).toEqual([])
  const sitemap = readFileSync(join(site, "dist/sitemap-0.xml"), "utf8")
  expect(sitemap.includes("/writeups/</loc>")).toBe(published.length > 0)
  // a published project has its page and its place in the sitemap. a draft one has neither
  expect(sitemap).toContain("/projects/fixture-tool/</loc>")
  expect(readFileSync(join(site, "dist/projects/fixture-tool/index.html"), "utf8")).toContain("fixture-story")
  expect(existsSync(join(site, "dist/og/projects/fixture-tool.png"))).toBe(true)
  expect(out.text).not.toContain("local-project-mark")
  // studio asks this to know whether changes are online. it says one short hash and nothing else
  expect(readFileSync(join(site, "dist/site-version.json"), "utf8")).toMatch(/^\{"content":"[0-9a-f]{16}"\}$/)

  // attachments are never copied, published or not
  expect(out.files.filter((f) => f.endsWith(".py"))).toEqual([])
}

beforeAll(async () => {
  site = makeTemp("rinverse-drafts-")
  for (const path of ["src", "public", "data", "studio", "astro.config.ts", "tsconfig.json", "package.json"]) {
    cpSync(join(ROOT, path), join(site, path), {
      recursive: true,
      // the real write-ups and private exports stay out of the copy
      filter: (from) => !/^(src\/content\/writeups\/|data\/activity\/private)/.test(relative(ROOT, from).replaceAll("\\", "/")),
    })
  }
  symlinkSync(join(ROOT, "node_modules"), join(site, "node_modules"), "junction")
  // its own caches, so these builds never touch the real project's
  put(
    "astro.fixture.mjs",
    `import base from "./astro.config.ts"
export default { ...base, cacheDir: "./.cache", vite: { ...base.vite, cacheDir: "./.cache/vite" } }
`,
  )
  put("src/content/writeups/fixture-ctf/event.yaml", "name: Fixture CTF\n")
  for (const name of Object.keys(PICTURES) as Name[]) {
    const dir = `src/content/writeups/fixture-ctf/${name === "bravo" ? "bravo-files" : `${name}/assets`}`
    for (const [picture, [r, g, b]] of Object.entries(PICTURES[name])) {
      const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g, b } } }).png().toBuffer()
      put(`${dir}/${picture}`, png)
    }
    put(`${dir}/${marks(name)[6]}.py`, `# ${marks(name)[6]}\n`)
  }
  put("src/content/projects/fixture-tool/index.md", '---\nname: "Fixture Tool"\ndescription: "made for this test"\n---\n\nfixture-story\n')
  put("drafts/_projects/hidden-tool/index.md", '---\nname: "local-project-mark"\ndescription: "private"\n---\n')
  put(".studio/history/notes.md", "studio-state-mark\n")
  put("drafts/local-event/event.yaml", "name: local-event-mark\n")
  put(
    "drafts/local-event/secret/index.md",
    "---\ntitle: local-title-mark\ncategory: web\ndate: 2026-01-02\n---\n\nlocal-body-mark\n\n![x](./assets/local-file-mark.png)\n",
  )
  const local = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 20, g: 180, b: 180 } } }).png().toBuffer()
  put("drafts/local-event/secret/assets/local-file-mark.png", local)
}, 60_000)

afterAll(() => {
  // takes the link to node_modules off before anything is removed
  removeTemp(site)
})

describe("production build", () => {
  const slow = 180_000
  test("with every write-up a draft, ships none of them", () => check([]), slow)
  test("with some published, ships only those", () => check(["alpha"]), slow)
  test("with all published, ships all their pictures", () => check(["alpha", "bravo", "charlie"]), slow)
  test("after going back to draft, drops them again", () => check(["bravo"]), slow)
})
