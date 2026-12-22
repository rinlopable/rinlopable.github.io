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
const many = <T>(length: number, make: (n: number) => T) => JSON.stringify(Array.from({ length }, (_, n) => make(n)))
put("project/data/activity/cryptohack.json", many(11, (n) => ({ id: `ch-${n}`, day: "2026-03-01", source: "cryptohack", kind: "solve", count: 1, category: "crypto", title: `Hack ${n}`, uid: `cryptohack:general/hack-${n}`, origin: "import" })))
put("project/data/activity/pwncollege.json", many(28, (n) => ({ id: `pw-${n}`, day: "2026-03-02", source: "pwncollege", kind: "solve", count: 1, title: `Module One: Level ${n}`, origin: "import" })))
put("project/data/activity/picoctf.json", many(3, (n) => ({ id: `pico-${n}`, day: `2026-02-0${n + 1}`, source: "picoctf", kind: "solve", count: 23, total: true, origin: "import" })))
put("project/data/activity/private/picoctf-solved.json", many(68, (n) => ({ name: `Pico ${n}`, category: n % 2 ? "Cryptography" : "Forensics", difficulty: "Easy" })))
put("project/data/solved/picoctf.json", JSON.stringify({ total: 68, categories: [["Cryptography", 34], ["Forensics", 34]], difficulty: [["Easy", 68]] }))
put("project/data/activity/private/portswigger-solved.json", many(17, (n) => ({ name: `Lab ${n}`, category: "SQL injection", difficulty: "Apprentice" })))
put("project/data/solved/portswigger.json", JSON.stringify({ total: 17, categories: [["SQL injection", 17]], difficulty: [["Apprentice", 17]] }))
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
  // the page before may look ready too, so wait until it is gone
  await tab.run(`void ($("#main").firstElementChild?.setAttribute("data-before", ""), location.hash = ${JSON.stringify(`#/${route}`)})`)
  await tab.until(`!$("[data-before]") && $(${JSON.stringify(ready)})`)
}
/** the last button of the open question */
const yes = async (tab: Tab) => { await tab.until(`$("dialog button[type=submit]")`); await tab.run(`void $("dialog button[type=submit]").click()`) }
/** at the end of the article, as if typed */
const write = async (tab: Tab, words: string) => tab.type(".pane-edit .cm-content", words)
const status = (tab: Tab, is: string) => tab.until(`$(".status")?.dataset.status === ${JSON.stringify(is)}`)
/** SHOTS=folder keeps pictures of the main screens; only this made-up project is in them */
const shot = async (tab: Tab, name: string) => process.env.SHOTS && tab.picture(join(process.env.SHOTS, `${name}.png`))
/** the same screen on a phone: a table may scroll inside itself, the page may not */
const narrow = async (tab: Tab, name: string) => {
  await tab.size(390, 844)
  await Bun.sleep(150)
  const wide = await tab.run("document.documentElement.scrollWidth - innerWidth")
  await shot(tab, `phone-${name}`)
  await tab.size(1366, 768)
  ok(wide <= 0, `${name} is ${wide}px too wide on a phone`)
}
const total = async (tab: Tab) => { await open(tab, "", ".total strong"); return tab.run(`$(".total strong").textContent`) }

const steps: [string, (tab: Tab) => Promise<void>][] = [
  ["navigation: every page opens, laptop and phone width, and nothing runs off the side", async (tab) => {
    for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
      await tab.size(width, height)
      for (const [route, ready] of [["", ".home"], ["writeups", ".filters"], ["new", "#f-title"], ["import", ".drop input"], ["competitions", ".records"], ["competition/demo-ctf-2026", ".solves"], ["competitions/add", ".entry"], ["competitions/new", "#k-name"], ["practice", ".records"], ["practice/new", "#p-name"], ["practice/add", ".entry"], ["practice/backlog", "#todo-names"], ["platform/picoctf", ".solves"], ["platform/cryptohack", ".records"], ["platform/portswigger/add", ".entry"], ["backups", ".path"]]) {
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

  ["import with solves: lines said twice go, you say which are yours, and both are saved together", async (tab) => {
    await open(tab, "import", ".drop input")
    await tab.upload(".drop input", join(base, "old.pdf"))
    await tab.until(`$("#setup-save")`)
    await tab.run(`(() => { const s = $("#setup-event"); s.value = "demo-ctf-2026"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.type("#setup-solved", "02/05/2026")
    await tab.click("#setup-save")
    await tab.until(`$(".desk-sections input")`)
    for (const name of ["Paper Boat", "Lost Cat"]) await tab.run(`void byText(".desk-sections li", "${name}").querySelector("input").click()`)
    await tab.click("#do-cleanup")
    await tab.until(`byText(".leftovers li", "names a person")`)
    ok((await tab.run(`$$(".leftovers input:checked").length`)) === 0, "a line was ticked for you")
    await tab.click("#tick-moved")
    await shot(tab, "import-said-twice")
    await narrow(tab, "import-said-twice")
    await tab.click("#cleanup-go")
    await tab.until(`$("#do-undo")?.textContent.includes("cleanup")`)
    // only the last one goes on, and it still needs a category
    await tab.run(`void byText(".desk-sections li", "Paper Boat").querySelector("input").click()`)
    await tab.click("#do-overview")
    await tab.until(`$(".overview .c-category select")`)
    await tab.run(`(() => { const s = $(".overview .c-category select"); s.value = "misc"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await shot(tab, "import-compare")
    await narrow(tab, "import-compare")
    await tab.click("#desk-review")
    await tab.until(`$("#record-solves")`)
    ok(!(await tab.run(`$("#record-solves").checked`)), "recording should be off until you turn it on")
    await tab.click("#record-solves")
    await tab.until(`$(".as-solve select")`)
    ok((await tab.run(`$(".as-solve select").value`)) === "draft", "a solve was claimed for you")
    await tab.click("#all-mine")
    await tab.until(`$(".save-preview .totals td.moved")?.textContent === "129"`)
    await shot(tab, "import-with-solves")
    await narrow(tab, "import-with-solves")
    ok(!text("data/activity/private/ctfd.json").includes("Lost Cat"), "something was saved before your yes")
    await tab.run(`void $$(".stack-small input").forEach((b) => b.click())`)
    await tab.click("#make-drafts")
    await tab.until(`byText("h1", "came home")`)
    const solve = JSON.parse(text("data/activity/private/ctfd.json"))[0].solves.find((s: { name: string }) => s.name === "Lost Cat")
    ok(solve && text("drafts/demo-ctf-2026/lost-cat/index.md").includes(`uid: solve:${solve.uid}`), "the draft and the solve do not belong together")
    ok(!text("data/competitions.json").includes("Lost Cat"), "a challenge name became public")
    ok((await total(tab)) === "129", "the new solve should count once")
  }],

  ["practice: paste labs, see the numbers first, correct one, mark it, undo", async (tab) => {
    await open(tab, "platform/portswigger/add", "#paste")
    await tab.type("#paste", "lab\ttopic\tdifficulty\tdate\nLab 3\tSQL injection\tapprentice\t\nSecret Lab\tXSS\texpert\t04/05/2026\nNo Day Lab\tXSS\t\t")
    await tab.click("button", "put in the table")
    await tab.until(`$(".publish-bar .grow").textContent === "2 new · 1 skipped · portswigger 17 → 19"`)
    await shot(tab, "practice-add")
    ok(!text("data/activity/private/portswigger-solved.json").includes("Secret Lab"), "something was saved before the review")
    await tab.click(".publish-bar .btn.solid")
    await tab.until(`$("dialog .totals")?.innerText.replace(/\\s+/g, " ").includes("129 131")`)
    await shot(tab, "practice-review")
    await tab.run(`void $("dialog button[type=submit]").click()`)
    await tab.until(`$(".notice") && $$(".solves tbody tr").length === 19`)
    for (const file of ["data/solved/portswigger.json", "data/activity/portswigger-solved.json"]) ok(!text(file).includes("Lab"), "a lab name became public")
    // revisit is a mark, and says nothing about how many
    await tab.run(`void byText(".solves tbody tr", "Secret Lab").querySelector("input").click()`)
    await tab.click(".batch button", "revisit")
    await yes(tab)
    await tab.until(`byText(".solves tbody tr", "Secret Lab").textContent.includes("revisit") && !$("dialog")`)
    await shot(tab, "practice-platform")
    ok((await total(tab)) === "131", "a mark changed the number of solves")
    await open(tab, "platform/portswigger", ".solves")
    for (const name of ["Secret Lab", "No Day Lab"]) await tab.run(`void byText(".solves tbody tr", "${name}").querySelector("input").click()`)
    await tab.click(".batch button", "remove")
    await yes(tab)
    await tab.until(`$(".notice button") && $$(".solves tbody tr").length === 17`)
    await tab.click(".notice button")
    await yes(tab)
    await tab.until(`$$(".solves tbody tr").length === 19`)
  }],

  ["practice: a platform of your own with a total. detail inside it does not count twice", async (tab) => {
    await open(tab, "practice/new", "#p-name")
    await tab.type("#p-name", "Quiet Range")
    await tab.run(`(() => { const s = $("#p-method"); s.value = "aggregate"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.type("#p-total", "12")
    await shot(tab, "practice-new-platform")
    await tab.click("#main form .btn.solid")
    await yes(tab)
    await tab.until(`$("h1").textContent.includes("Quiet Range") && $(".notice")`)
    ok(!existsSync(join(root, "data/practice.json")), "a private platform left something public")
    ok((await total(tab)) === "131", "a private platform changed the website's number")
    await open(tab, "platform/quiet-range/add", "#paste")
    await tab.type("#paste", "Box One\nBox Two")
    await tab.click("button", "put in the table")
    await tab.until(`$(".publish-bar .grow").textContent.startsWith("2 for you to decide")`)
    for (const [n, answer] of [[0, "in"], [1, "new"]]) {
      await tab.run(`(() => { const s = $$(".row-state select")[${n}]; s.value = "${answer}"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
      await Bun.sleep(600)
    }
    await tab.until(`$(".publish-bar .grow").textContent === "2 new · Quiet Range 12 → 13"`)
    await shot(tab, "practice-total")
    await tab.click(".publish-bar .btn.solid")
    await yes(tab)
    await tab.until(`$$(".solves tbody tr").length === 2 && $(".tally").textContent.includes("13 solves")`)
  }],

  ["practice backlog: private until solved, then counted once with its notes", async (tab) => {
    await open(tab, "practice/backlog", "#todo-names")
    await tab.type("#todo-names", "Tricky Lab\nHack 4")
    await tab.click("#main form .btn.solid")
    // one of them looks solved already, so this is not saved without a word
    await tab.until(`byText("dialog .warning", "already")`)
    await yes(tab)
    await tab.until(`$$(".records tbody tr").length === 2`)
    ok((await total(tab)) === "131", "wanting to try something is not a solve")
    await open(tab, "practice/backlog", ".records")
    await tab.click(".records .section-name", "Tricky Lab")
    await tab.until(`$("#b-notes")`)
    await tab.type("#b-notes", "try the other parameter")
    await yes(tab)
    await tab.until(`!$("dialog") && byText(".records tbody tr", "Tricky Lab").textContent.includes("has notes")`)
    await shot(tab, "practice-backlog")
    const solve = async (name: string, platform: string) => {
      await tab.run(`void [...byText(".records tbody tr", "${name}").querySelectorAll("button")].find((b) => b.textContent === "solved it").click()`)
      await tab.until(`$("#d-platform")`)
      await tab.run(`(() => { const s = $("#d-platform"); s.value = "${platform}"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
      await yes(tab)
    }
    await solve("Tricky Lab", "portswigger")
    await tab.until(`$("dialog .totals")?.innerText.replace(/\\s+/g, " ").includes("131 132")`)
    await shot(tab, "practice-solved")
    await yes(tab)
    await tab.until(`$$(".records tbody tr").length === 1`)
    // this one the sync already brought. only its name says so, so you are asked
    await solve("Hack 4", "cryptohack")
    await tab.until(`byText("dialog h2", "is it the same one?")`)
    await tab.run(`(() => { const s = $("dialog select"); s.value = "skip"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await yes(tab)
    await tab.until(`$("dialog .totals")`)
    await yes(tab)
    await tab.until(`$(".empty") && !$("dialog")`)
    ok((await total(tab)) === "132", "it should count once, and the synced one not again")
    ok(text("data/activity/private/portswigger-solved.json").includes("try the other parameter"), "the notes did not come along")
    ok(!text("data/solved/portswigger.json").includes("Tricky"), "a lab name became public")
    await open(tab, "practice", ".records")
    await shot(tab, "practice")
  }],

  ["practice: a draft from a solve, linked both ways", async (tab) => {
    await open(tab, "platform/portswigger", ".solves")
    await tab.run(`void byText(".solves tbody tr", "Secret Lab").querySelector('button[aria-label^="add a writeup"]').click()`)
    await tab.click("dialog .btn.lav", "create a draft")
    await tab.until(`byText("dialog h2", "create this draft?")`)
    await yes(tab)
    await tab.until(`$(".pane-edit .cm-content")`)
    ok(/draft: true/.test(text("drafts/portswigger/secret-lab/index.md")) && /uid: practice:/.test(text("drafts/portswigger/secret-lab/index.md")), "the draft does not know its solve")
    await open(tab, "platform/portswigger", ".solves")
    ok(await tab.run(`!!byText(".solves tbody tr", "Secret Lab").querySelector('a[href="#/edit/portswigger/secret-lab"]')`), "the solve does not know its draft")
    ok((await total(tab)) === "132", "a draft is not a solve")
  }],

  ["the practice pages again, now with everything in them: light, and at phone width", async (tab) => {
    await tab.run(`void ($("html").dataset.theme = "light")`)
    for (const [width, height, name] of [[1920, 1080, "light"], [390, 844, "phone"]] as const) {
      await tab.size(width, height)
      for (const [route, ready] of [["practice", ".records"], ["platform/portswigger", ".solves"], ["platform/quiet-range/add", ".entry"], ["practice/backlog", "#todo-names"], ["competition/demo-ctf-2026", ".solves"]]) {
        await open(tab, route, ready)
        const wide = await tab.run("document.documentElement.scrollWidth - innerWidth")
        ok(wide <= 0, `#/${route} is ${wide}px too wide at ${width}px`)
        await shot(tab, `${name}-${route.replaceAll("/", "-")}`)
      }
    }
    // everything a wide window can do is still there
    await open(tab, "platform/portswigger", ".solves")
    await tab.until(`byText(".solves tbody tr", "Secret Lab")`)
    await tab.run(`void byText(".solves tbody tr", "Secret Lab").querySelector(".section-name").click()`)
    await tab.until(`$("dialog #s-notes")`)
    ok((await tab.run(`$("dialog").getBoundingClientRect().right - innerWidth`)) <= 0, "the question is wider than the window")
    await shot(tab, "phone-edit")
    await tab.click("dialog .btn", "cancel")
    await tab.size(1366, 768)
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
