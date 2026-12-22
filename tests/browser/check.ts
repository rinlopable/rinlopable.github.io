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
import { emptyRow } from "../../studio/services/practice/rows"
import { type Op, planPractice, practiceOf } from "../../studio/services/practice/service"
import { accounts, ctfdSolve, type Hack, hack, platforms, pwn, savedHacks, savedPwns, TOKEN } from "../fixtures/platforms"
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
// synced before, from platforms that are made up too: no real site is ever asked
const sites = platforms()
const pwned = savedPwns(Array.from({ length: 28 }, (_, n) => pwn(n)))
put("project/data/activity/cryptohack.json", JSON.stringify(savedHacks(Array.from({ length: 11 }, (_, n) => hack(n)))))
put("project/data/activity/pwncollege.json", JSON.stringify(pwned.entries))
put("project/data/activity/private/pwncollege-ledger.json", JSON.stringify(pwned.ledger))
put("project/data/activity/private/accounts.json", JSON.stringify(accounts))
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
const options = { root, backupDir: join(base, "backups"), port: 0, net: sites.net, build: async () => ({ ok: builds, log: builds ? "" : "a made-up failure" }) }
let { server, url, link } = startStudio(options)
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
      for (const [route, ready] of [["", ".home"], ["writeups", ".filters"], ["new", "#f-title"], ["import", ".drop input"], ["competitions", ".records"], ["competition/demo-ctf-2026", ".solves"], ["competitions/add", ".entry"], ["competitions/new", "#k-name"], ["practice", ".records"], ["practice/new", "#p-name"], ["practice/add", ".entry"], ["practice/backlog", "#todo-names"], ["practice/sync", ".sync"], ["competition/demo-ctf-2026/ctfd", "#ctfd-token"], ["platform/picoctf", ".solves"], ["platform/cryptohack", ".records"], ["platform/portswigger/add", ".entry"], ["backups", ".path"]]) {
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

  ["practice: a csv and a tsv from the file picker, and what is there already is skipped", async (tab) => {
    put("labs.csv", "lab,topic,difficulty,date\n\"Comma, Lab\",XSS,expert,06/05/2026\nLab 5,SQL injection,apprentice,\n")
    put("labs.tsv", "lab\ttopic\tdifficulty\tdate\nTab Lab\tXSS\tpractitioner\t07/05/2026\n")
    await open(tab, "platform/portswigger/add", "#paste")
    await tab.upload('#main input[type="file"]', join(base, "labs.csv"))
    await tab.until(`$(".publish-bar .grow").textContent.startsWith("1 new · 1 skipped")`)
    await tab.upload('#main input[type="file"]', join(base, "labs.tsv"))
    await tab.until(`$(".publish-bar .grow").textContent.startsWith("2 new · 1 skipped")`)
    await tab.click(".publish-bar .btn.solid")
    await yes(tab)
    await tab.until(`$(".notice") && byText(".solves tbody tr", "Comma, Lab") && byText(".solves tbody tr", "Tab Lab")`)
    ok((await total(tab)) === "134", "two files with one new solve each should add two")
  }],

  ["practice: one solve in two tabs. the second is told, and the first one's words stay", async (tab) => {
    const other = await signIn()
    const edit = async (t: Tab, words: string) => {
      await t.run(`void byText(".solves tbody tr", "Tab Lab").querySelector(".section-name").click()`)
      await t.type("#s-notes", words)
    }
    for (const t of [tab, other]) await open(t, "platform/portswigger", ".solves")
    await edit(tab, "from the first tab")
    await edit(other, "from the second tab")
    await yes(tab)
    await tab.until(`$("dialog .totals")`)
    await yes(tab)
    await tab.until(`$(".notice") && !$("dialog")`)
    await yes(other)
    await other.until(`$(".notice.problem")`)
    await shot(other, "practice-two-tabs")
    const kept = text("data/activity/private/portswigger-solved.json")
    ok(kept.includes("from the first tab") && !kept.includes("from the second tab"), "the first tab's words were lost")
  }],

  ["practice: a save that stopped halfway is said, and undo or finish makes it whole", async (tab) => {
    const list = "data/activity/private/portswigger-solved.json"
    for (const answer of ["undo it", "finish it"]) {
      const op: Op = { type: "add", platform: "portswigger", rows: [{ row: { ...emptyRow(), name: "Halfway Lab", category: "XSS", difficulty: "Expert" } }] }
      const work = planPractice(root, op, practiceOf(root, new Date()).base, new Date())
      const at = join(root, ".studio/journal/practice")
      const before = text(list)
      mkdirSync(at, { recursive: true })
      work.files.forEach((f, i) => {
        if (f.before) writeFileSync(join(at, `${i}.before`), text(f.path))
        writeFileSync(join(at, `${i}.after`), work.changes.get(f.path)!)
      })
      writeFileSync(`${at}.json`, JSON.stringify({ what: "add", started: new Date().toISOString(), ops: work.files }))
      writeFileSync(join(root, list), work.changes.get(list)!)
      await open(tab, "", ".banner")
      await open(tab, "practice", ".banner")
      if (answer === "undo it") await shot(tab, "practice-interrupted")
      await tab.click(".banner button", answer)
      await tab.until(`!$(".banner")`)
      ok((text(list) === before) === (answer === "undo it"), `${answer} did not do that`)
      ok((await total(tab)) === (answer === "undo it" ? "134" : "135"), `the number is wrong after “${answer}”`)
    }
  }],

  ["practice: link a draft, unlink it, and publish the one that came from a solve", async (tab) => {
    put("project/drafts/notes/event.yaml", "name: notes\nkind: independent\n")
    put("project/drafts/notes/tab-notes/index.md", "---\ntitle: Tab Notes\ncategory: web\ndraft: true\n---\n\nmade-up words.\n")
    await open(tab, "platform/portswigger", ".solves")
    await tab.run(`void byText(".solves tbody tr", "Tab Lab").querySelector('button[aria-label^="add a writeup"]').click()`)
    await tab.until(`$("#link-to")`)
    await tab.run(`(() => { const s = $("#link-to"); s.value = "notes/tab-notes"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await yes(tab)
    await tab.until(`$("dialog .totals")`)
    await yes(tab)
    await tab.until(`byText(".solves tbody tr", "Tab Lab").querySelector('a[href="#/edit/notes/tab-notes"]') && !$("dialog")`)
    const open_ = () => ["data/solved/portswigger.json", "data/activity/portswigger-solved.json"].map(text).join("")
    ok(!/practice:|tab-notes|secret-lab/.test(open_()), "a private draft left a trace in public data")
    await tab.run(`void byText(".solves tbody tr", "Tab Lab").querySelector('button[aria-label^="unlink"]').click()`)
    await yes(tab)
    await tab.until(`byText(".solves tbody tr", "Tab Lab").querySelector('button[aria-label^="add a writeup"]') && !$("dialog")`)
    ok(existsSync(join(root, "drafts/notes/tab-notes/index.md")), "unlinking took the draft away")
    await open(tab, "edit/portswigger/secret-lab", ".pane-edit .cm-content")
    await write(tab, "made-up words about a made-up lab ")
    await status(tab, "saved")
    await open(tab, "review/portswigger/secret-lab", ".publish-bar")
    await tab.run(`void $$('.publish-bar input[type="checkbox"], .confirm input').forEach((b) => b.checked || b.click())`)
    await tab.click(".publish-bar .btn.solid")
    await yes(tab)
    await tab.until(`byText("h1", "ready to deploy")`)
    ok(/practice:/.test(open_()), "the calendar should know that the article and the solve are one")
    ok((await total(tab)) === "135", "publishing counted the solve again")
  }],

  ["sync: nothing is asked before you say so. one platform fails, the other goes on", async (tab) => {
    ok(sites.asked.length === 0, "a platform was asked without you")
    sites.say.hacks.push(hack("Night Train", "04 May 2026"), hack("Night Bus", "04 May 2026", "RSA"), hack("Night Boat", "08 May 2026"))
    sites.say.instead.set("/dojos/", () => new Response("", { status: 503 }))
    await open(tab, "", ".home")
    await tab.click(".home .btn", "sync practice")
    await tab.until(`$(".sync")`)
    await shot(tab, "sync-overview")
    const before = text("data/activity/cryptohack.json")
    await tab.click(".bar .btn.solid", "check all")
    await tab.until(`$('[data-platform="cryptohack"]').dataset.state === "ready" && $('[data-platform="pwncollege"]').dataset.state === "failed"`)
    ok(await tab.run(`$('[data-platform="cryptohack"]').textContent.includes("3 new")`), "it does not say what is new")
    ok(await tab.run(`$('[data-platform="pwncollege"]').textContent.includes("problem of its own")`), "it does not say what went wrong")
    await shot(tab, "sync-error")
    await narrow(tab, "sync-error")
    ok(text("data/activity/cryptohack.json") === before, "asking changed something")
    ok((await total(tab)) === "135", "asking changed the number of solves")
  }],

  ["sync: look at it, say not now, look again in two tabs, save once, undo", async (tab) => {
    const row = `$('[data-platform="cryptohack"]')`
    const review = async (t: Tab) => { await open(t, "practice/sync", ".sync"); await t.click(".sync button", "review"); await t.until(`$("#sync-save") && !$("#sync-save").disabled`) }
    await review(tab)
    ok(await tab.run(`$(".totals").innerText.replace(/\\s+/g, " ").includes("cryptohack 11 14 all solves 135 138 competitions 5 5")`), "the numbers before and after are not there")
    await shot(tab, "sync-review")
    await narrow(tab, "sync-review")
    await tab.click(".publish-bar .btn", "not now")
    await tab.until(`$(".sync") && $(".notice")`)
    ok((await total(tab)) === "135", "not now saved something")
    await open(tab, "practice/sync", ".sync")
    await tab.click(".sync tbody tr button")
    await tab.until(`${row}.dataset.state === "ready"`)
    const other = await signIn()
    await review(tab)
    await review(other)
    await tab.click("#sync-save")
    await tab.until(`$(".sync") && $(".notice button") && ${row}.dataset.state === "applied"`)
    await shot(tab, "sync-success")
    await other.click("#sync-save")
    await other.until(`$(".notice.problem")`)
    await shot(other, "sync-conflict")
    ok(JSON.parse(text("data/activity/cryptohack.json")).length === 14, "it was saved twice")
    ok((await total(tab)) === "138", "three new solves should count three times")
    await open(tab, "practice/sync", ".sync")
    await tab.click(".sync tbody tr button")
    await tab.until(`${row}.dataset.state === "same"`)
    await shot(tab, "sync-no-changes")
    ok(await tab.run(`$$("[data-result]").map((l) => l.dataset.result).join().startsWith("same,applied,failed,discarded")`), "the history is not what happened")
    await tab.size(1366, 1100)
    await shot(tab, "sync-history")
    await tab.size(1366, 768)
    await tab.run(`void ($("#facts").open = true)`)
    await narrow(tab, "sync-facts")
  }],

  ["sync: a new name and a missing one are your decision. stop stops", async (tab) => {
    const row = `$('[data-platform="cryptohack"]')`
    // night boat was on a day of its own, so it can only be that one. hack 9 is simply not listed any more
    sites.say.hacks.splice(0, sites.say.hacks.length, ...sites.say.hacks.filter((h) => (h as Hack).name !== "Hack 9").map((h) => ((h as Hack).name === "Night Boat" ? { ...(h as Hack), name: "Night Ferry" } : h)))
    await open(tab, "practice/sync", ".sync")
    await tab.click(".sync tbody tr button")
    await tab.until(`${row}.dataset.state === "ready"`)
    await tab.click(".sync button", "review")
    await tab.until(`$('[data-kind="same"] select') && $('[data-kind="gone"] select')?.value === "keep"`)
    ok(await tab.run(`$("#sync-save").disabled`), "it could be saved with an open question")
    await shot(tab, "sync-questions")
    await narrow(tab, "sync-questions")
    await tab.run(`(() => { const s = $('[data-kind="same"] select'); s.selectedIndex = 1; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.until(`!$("#sync-save").disabled`)
    await tab.click("#sync-save")
    await tab.until(`$(".sync") && $(".notice")`)
    ok((await total(tab)) === "138", "a new name was counted as a new solve")
    sites.say.instead.set("/user/", async () => { await Bun.sleep(1500); return Response.json({}) })
    await open(tab, "practice/sync", ".sync")
    await tab.click(".sync tbody tr button")
    await tab.click(".sync button", "stop")
    await tab.until(`${row}.dataset.state === "cancelled"`)
    sites.say.instead.clear()
  }],

  ["sync when studio opens: only after you turn it on, it only tells you, and not on every reload", async (tab) => {
    await open(tab, "practice/sync", "#startup")
    ok(!(await tab.run(`$("#startup").checked`)), "it was on without you")
    await tab.click("#startup")
    // as if the last time was yesterday
    const file = join(root, ".studio/sync.json")
    await tab.until(`!$("#startup").disabled`)
    const memory = JSON.parse(readFileSync(file, "utf8"))
    for (const p of Object.values(memory.platforms) as { attempt: string }[]) p.attempt = "2026-01-01T00:00:00.000Z"
    writeFileSync(file, JSON.stringify(memory))
    sites.say.hacks.push(hack("Early Bird", "09 May 2026"))
    // the checks of before are still in memory, and a new start has none
    server.stop(true)
    const again = startStudio({ ...options, port: Number(new URL(url).port) })
    server = again.server
    link = again.link
    sites.asked.length = 0
    const fresh = await signIn()
    await fresh.until(`$(".notice")?.textContent.includes("cryptohack: 1 new")`)
    await shot(fresh, "sync-when-opening")
    const asked = sites.asked.length
    await fresh.reload()
    await fresh.until(`$(".home")`)
    await Bun.sleep(800)
    ok(sites.asked.length === asked, "a reload asked the platforms again")
    ok((await total(fresh)) === "138", "something was saved without you")
    await fresh.click("#lock")
    await tab.goto(link())
    await tab.reload()
    await tab.until(`$(".sync")`)
  }],

  ["ctfd: a token for this session, your own solves, the same table and review, and locking forgets it", async (tab) => {
    const mate = { id: 8, name: "dummy-mate" }
    sites.say.mine = [ctfdSolve(1, "Paper Boat", "crypto", "2026-05-02T01:00:00Z"), ctfdSolve(2, "Rope Bridge", "web", "2026-05-02T16:30:00Z"), ctfdSolve(3, "Their Solve", "pwn", "2026-05-02T02:00:00Z", mate)]
    sites.say.team = sites.say.mine
    await open(tab, "competition/demo-ctf-2026", ".solves")
    await tab.click(".bar .btn", "from its ctfd")
    await tab.type("#ctfd-url", sites.origin)
    await tab.type("#ctfd-token", "dummy_wrong_token")
    await shot(tab, "ctfd-connect")
    await tab.click("#ctfd-connect")
    await tab.until(`$(".ctfd .field-error")?.textContent.includes("does not accept this token")`)
    await tab.type("#ctfd-url", sites.origin)
    await tab.type("#ctfd-token", TOKEN)
    await tab.click("#ctfd-connect")
    await tab.click("#ctfd-team")
    await tab.until(`$$(".solve-pick li").length === 2`)
    await shot(tab, "ctfd-whose")
    await narrow(tab, "ctfd-whose")
    await tab.click("#ctfd-mine")
    await tab.until(`$$(".solve-pick li").length === 1 && $(".ctfd").textContent.includes("1 by teammates left out")`)
    await tab.click(".solve-pick .btn", "these are mine")
    await tab.until(`$(".publish-bar .grow").textContent.includes("1 new")`)
    ok(!(await tab.run(`(document.documentElement.outerHTML + JSON.stringify(sessionStorage) + JSON.stringify(localStorage) + location.href).includes(${JSON.stringify(TOKEN)})`)), "the token is still in the page")
    await shot(tab, "ctfd-table")
    // the one it cannot tell apart is asked about
    if (await tab.run(`$(".publish-bar .grow").textContent.includes("decide")`)) await tab.run(`(() => { const s = $(".row-state select"); s.value = "skip"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.click(".publish-bar .btn.solid")
    await yes(tab)
    await tab.until(`$(".solves") && byText(".solves tbody tr", "Rope Bridge")`)
    ok(!/Rope Bridge|Their Solve|00:30/.test(text("data/competitions.json")), "a name or a time became public")
    ok(!text("data/activity/private/ctfd.json").includes("Their Solve"), "a teammate's solve was recorded")
    ok(!text(".studio/sync.json").includes(TOKEN), "the token was written down")
    ok((await total(tab)) === "139", "one new competition solve should count once")
    await open(tab, "practice/sync", ".sync")
    ok(await tab.run(`$("[data-result]").textContent.includes("Demo CTF 2026") && $("[data-result]").dataset.result === "applied"`), "the history does not know it")
    await open(tab, "competition/demo-ctf-2026/ctfd", "#ctfd-mine")
    await tab.click("#lock")
    await tab.until(`document.body.textContent.includes("studio is locked")`)
    await tab.goto(link())
    await tab.until(`$("#ctfd-token")`)
  }],

  ["the practice pages again, now with everything in them: light, and at phone width", async (tab) => {
    await tab.run(`void ($("html").dataset.theme = "light")`)
    await open(tab, "practice/backlog", "#todo-names")
    await tab.type("#todo-names", "Someday Lab\nAnother Day")
    await tab.click("#main form .btn.solid")
    await tab.until(`$$(".records tbody tr").length === 2`)
    for (const [width, height, name] of [[1920, 1080, "light"], [390, 844, "phone"]] as const) {
      await tab.size(width, height)
      for (const [route, ready] of [["practice", ".records"], ["platform/portswigger", ".solves"], ["platform/quiet-range/add", ".entry"], ["practice/backlog", "#todo-names"], ["platform/picoctf", ".solves"], ["practice/sync", ".sync"], ["competition/demo-ctf-2026", ".solves"]]) {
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
sites.stop()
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
