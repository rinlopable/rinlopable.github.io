/*
  The ways through studio that must never break, in a real browser:

      bun run check:studio

  Everything happens in a made-up project in the temp folder: your drafts, solves
  and published articles are not opened, and the site is not built. `bun test` and
  CI do not run this. If a step fails, a picture of it is saved next to the project.
*/
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { startStudio } from "../../studio/server/app"
import { openBrowser, type Tab } from "./chrome"

const REPO = join(import.meta.dir, "../..")
const base = mkdtempSync(join(tmpdir(), "studio-browser-"))
const root = join(base, "project")
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(base, path)), { recursive: true })
  writeFileSync(join(base, path), content)
}
const text = (path: string) => readFileSync(join(root, path), "utf8")
const ok = (what: unknown, message: string) => { if (!what) throw new Error(message) }

/* the site's own look for the previews, without any of its articles */
cpSync(join(REPO, "src"), join(root, "src"), { recursive: true, filter: (from) => !relative(join(REPO, "src"), from).startsWith("content") })
put("project/.gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
put("project/data/solved/tryhackme.json", JSON.stringify({ total: 124, categories: [["rooms", 124]], difficulty: [] }))
const solves = [["aaaaaaaaaaaa", "Paper Boat", "crypto"], ["bbbbbbbbbbbb", "Clear Glass", "crypto"], ["cccccccccccc", "Tin Drum", "crypto"], ["dddddddddddd", "Cage", "misc"]]
put("project/data/activity/private/ctfd.json", JSON.stringify([{ name: "Demo CTF 2026", showNames: false, solves: solves.map(([uid, name, category]) => ({ uid, name, category, day: "2026-05-02" })) }]))
put("project/data/competitions.json", JSON.stringify([{ name: "Demo CTF 2026", total: 4, categories: [["crypto", 3], ["misc", 1]], solves: solves.map(([uid, , category]) => ({ uid, category, day: "2026-05-02" })) }]))
put("project/drafts/demo-ctf-2026/event.yaml", "name: Demo CTF 2026\nkind: competition\n")
put("project/drafts/demo-ctf-2026/paper-boat/index.md", "---\ntitle: Paper Boat\ncategory: crypto\nsolved: 2026-05-02\nuid: solve:aaaaaaaaaaaa\ndraft: true\n---\n\nfold it twice.\n")
put("tool/converter.json", JSON.stringify({ name: "fake", protocol: 1, command: [process.execPath, join(REPO, "tests/fixtures/fake-converter.ts")] }))
put("old.pdf", "%PDF-1.7\nfacts\n")
process.env.STUDIO_IMPORTER_DIR = join(base, "tool")

let builds = true
const { server, url, link } = startStudio({ root, backupDir: join(base, "backups"), port: 0, build: async () => ({ ok: builds, log: builds ? "" : "a made-up failure" }) })
const browser = await openBrowser(join(base, "profile"))
const DRAFT = `${url}#/edit/demo-ctf-2026/paper-boat`
const FILE = "drafts/demo-ctf-2026/paper-boat/index.md"

async function signIn() {
  const tab = await browser.tab()
  await tab.size(1366, 768)
  await tab.goto(link())
  await tab.until(`$(".home")`)
  return tab
}
const open = async (tab: Tab, route: string, ready: string) => {
  // the same address twice draws nothing new
  if (await tab.run(`location.hash === ${JSON.stringify(`#/${route}`)}`)) {
    await tab.run(`void (location.hash = "#/backups")`)
    await tab.until(`$(".path")`)
  }
  await tab.run(`void (location.hash = ${JSON.stringify(`#/${route}`)})`)
  await tab.until(`$(${JSON.stringify(ready)})`)
}
/** at the end of the article, as if typed */
const write = async (tab: Tab, words: string) => tab.type(".pane-edit .cm-content", words)
const status = (tab: Tab, is: string) => tab.until(`$(".status")?.dataset.status === ${JSON.stringify(is)}`)
const total = async (tab: Tab) => { await open(tab, "", ".total strong"); return tab.run(`$(".total strong").textContent`) }

const steps: [string, (tab: Tab) => Promise<void>][] = [
  ["navigation: every page opens, laptop and phone width, and nothing runs off the side", async (tab) => {
    for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
      await tab.size(width, height)
      for (const [route, ready] of [["", ".home"], ["writeups", ".filters"], ["new", "#f-title"], ["import", ".drop input"], ["competitions", ".records"], ["competition/demo-ctf-2026", ".solves"], ["competitions/add", ".entry"], ["competitions/new", "#k-name"], ["backups", ".path"]]) {
        await open(tab, route, ready)
        const wide = await tab.run("document.documentElement.scrollWidth - innerWidth")
        ok(wide <= 0, `#/${route} is ${wide}px too wide at ${width}px`)
      }
    }
    await tab.size(1366, 768)
    ok((await total(tab)) === "128", "the dashboard should count 128 solves")
  }],

  ["editor: words are saved, and words that were not come back after a reload", async (tab) => {
    await open(tab, "edit/demo-ctf-2026/paper-boat", ".pane-edit .cm-content")
    await write(tab, "SAVED WORDS ")
    await status(tab, "saved")
    ok(text(FILE).includes("SAVED WORDS"), "the draft was not written")
    await write(tab, "UNSAVED WORDS ")
    await tab.reload()
    await tab.until(`$(".pane-edit .cm-content")?.textContent.includes("UNSAVED WORDS") || byText(".banner", "nsaved")`)
  }],

  ["two tabs on one draft: the second is told, and nothing is overwritten", async (tab) => {
    const other = await signIn()
    await tab.goto(DRAFT)
    await tab.reload()
    await other.goto(DRAFT)
    for (const t of [tab, other]) await t.until(`$(".pane-edit .cm-content")`)
    await Bun.sleep(1500)
    await write(tab, "FIRST TAB ")
    await status(tab, "saved")
    await write(other, "SECOND TAB ")
    await status(other, "conflict")
    ok(text(FILE).includes("FIRST TAB") && !text(FILE).includes("SECOND TAB"), "the first tab's words were lost")
    ok(!other.problems.length, other.problems.join("\n"))
  }],

  ["publish: a failed build puts everything back, a good one keeps the count", async (tab) => {
    const published = join(root, "src/content/writeups/demo-ctf-2026/paper-boat/index.md")
    const before = text(FILE)
    const go = async () => {
      await open(tab, "review/demo-ctf-2026/paper-boat", ".publish-bar")
      await tab.run(`void $$('.publish-bar input[type="checkbox"], .confirm input').forEach((b) => b.checked || b.click())`)
      await tab.click(".publish-bar .btn.solid")
      await tab.until(`$("dialog")`)
      await tab.run(`void $("dialog button[type=submit]").click()`)
    }
    builds = false
    await go()
    await tab.until(`byText("h1", "it did not build")`)
    ok(!existsSync(published) && text(FILE) === before, "the draft should be exactly as it was")
    builds = true
    await go()
    await tab.until(`byText("h1", "ready to deploy")`)
    ok(existsSync(published) && !existsSync(join(root, FILE)), "the article should have moved")
    ok((await total(tab)) === "128", "publishing changed the number of solves")
  }],

  ["import: once for the whole document, you choose, and they become private drafts", async (tab) => {
    await open(tab, "import", ".drop input")
    await tab.upload(".drop input", join(base, "old.pdf"))
    await tab.until(`$("#setup-save")`)
    await tab.run(`(() => { const s = $("#setup-event"); s.value = "demo-ctf-2026"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.type("#setup-solved", "02/05/2026")
    await tab.click("#setup-save")
    await tab.until(`$(".desk-sections input")`)
    ok((await tab.run(`$$(".desk-sections input:checked").length`)) === 0, "a section was chosen for you")
    ok(await tab.run(`document.documentElement.classList.contains("collapsed")`), "the sidebar should make room")
    await tab.run(`void byText(".desk-sections li", "Glass Key").querySelector("input").click()`)
    await tab.click("#do-overview")
    await tab.until(`$(".overview")`)
    ok((await tab.run(`$(".overview .c-solved input").value`)) === "26/10/2026" || (await tab.run(`$(".overview .c-solved").dataset.origin`)) === "document", "the document's own date should win from the shared one")
    await tab.run(`(() => { const i = $(".overview .c-solved input"); i.value = "02/05/2026"; i.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    ok((await tab.run(`$(".overview .c-solved").dataset.origin`)) === "edited", "your own date should be marked as edited")
    await tab.click("#desk-review")
    await tab.until(`$(".draft-card")`)
    await tab.run(`void $$(".stack-small input").forEach((b) => b.click())`)
    await tab.click("#make-drafts")
    await tab.until(`byText("h1", "came home")`)
    const made = text("drafts/demo-ctf-2026/glass-key/index.md")
    ok(made.includes("draft: true") && made.includes("solved: 2026-05-02") && !/NOT-MINE|uid:/.test(made), "the draft is not what was chosen")
    ok((await total(tab)) === "128", "importing changed the number of solves")
  }],

  ["the same document again: the duplicate is pointed out and nothing is written over", async (tab) => {
    const before = text("drafts/demo-ctf-2026/glass-key/index.md")
    await open(tab, "import", ".drop input")
    await tab.upload(".drop input", join(base, "old.pdf"))
    await tab.click("#setup-save")
    await tab.until(`$(".desk-sections input")`)
    await tab.run(`void byText(".desk-sections li", "Glass Key").querySelector("input").click()`)
    await tab.until(`byText(".desk-sections li", "already be a write-up")`)
    ok(text("drafts/demo-ctf-2026/glass-key/index.md") === before, "the first draft was touched")
  }],

  ["many solves at once: paste, see, save, undo", async (tab) => {
    await open(tab, "competition/demo-ctf-2026/add", "#paste")
    await tab.type("#paste", "Paper Boat\tcrypto\t02/05/2026\t100\nGlass Key\tmisc\t02/05/2026\t200\nTiny Loop\treverse\t03/05/2026\t150")
    await tab.click("button", "put in the table")
    await tab.until(`$(".publish-bar .grow").textContent.startsWith("2 new · 1 skipped")`)
    ok(!text("data/activity/private/ctfd.json").includes("Tiny Loop"), "something was saved before the review")
    await tab.click(".publish-bar .btn.solid")
    await tab.until(`$("dialog .totals")?.innerText.replace(/\\s+/g, " ").includes("128 130")`)
    await tab.run(`void $("dialog button[type=submit]").click()`)
    await tab.until(`$(".notice") && $$(".solves tbody tr").length === 6`)
    ok(!/Tiny Loop|Glass Key/.test(text("data/competitions.json")), "a challenge name became public")
    await tab.click(".notice button")
    await tab.until(`$("dialog .totals")`)
    await tab.run(`void $("dialog button[type=submit]").click()`)
    await tab.until(`$$(".solves tbody tr").length === 4`)
    ok((await total(tab)) === "128", "undo should bring the old count back")
  }],
]

let failed = 0
const main = await signIn()
for (const [name, step] of steps) {
  const started = Date.now()
  try {
    main.problems.length = 0
    await step(main)
    ok(!main.problems.length, `errors in the console:\n${main.problems.join("\n")}`)
    console.log(`ok    ${name}  (${((Date.now() - started) / 1000).toFixed(1)}s)`)
  } catch (error) {
    failed++
    const shot = join(base, `failed-${failed}.png`)
    await main.picture(shot).catch(() => {})
    console.log(`FAIL  ${name}\n      ${(error as Error).message.replaceAll("\n", "\n      ")}\n      picture: ${shot}`)
  }
}
await browser.close()
server.stop(true)
// the browser lets go of its profile a little after it has closed
for (let n = 0; !failed && existsSync(base); n++) {
  try {
    rmSync(base, { recursive: true, force: true })
  } catch {
    if (n > 60) {
      console.log(`could not delete ${base}`)
      break
    }
    await Bun.sleep(250)
  }
}
console.log(failed ? `\n${failed} of ${steps.length} did not work` : `\nall ${steps.length} work`)
process.exit(failed ? 1 : 0)
