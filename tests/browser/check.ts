/*
  The ways through studio that must never break, in a real browser:

      bun run check:studio          ONLY=calendar runs the steps with that word

  Everything happens in a made-up project in the temp folder: your drafts, solves
  and published articles are not opened, and the site is not built. `bun test` and
  CI do not run this. If a step fails, a picture of it is saved next to the project.
*/
import sharp from "sharp"
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { startStudio } from "../../studio/server/app"
import { createProject } from "../../studio/services/site/projects"
import { emptyRow } from "../../studio/services/practice/rows"
import { type Op, planPractice, practiceOf } from "../../studio/services/practice/service"
import { accounts, ctfdSolve, type Hack, hack, platforms, pwn, savedHacks, savedPwns, TOKEN } from "../fixtures/platforms"
import { calendarProject, NOW } from "../fixtures/calendar"
import { renderArticle } from "../../studio/services/render"
import { NO_SOLVE, plan, publish } from "../../studio/services/publish"
import { mediaProject, terminal } from "../fixtures/media"
import { statisticsProject } from "../fixtures/statistics"
import { makeTemp, removeTemp } from "../../studio/services/temp"
import { openBrowser, type Tab } from "./chrome"
import { HOME_NOW, homeProject } from "../fixtures/home"
import { writeupVersion } from "../../src/lib/writeup-version"
import { engineHash } from "../../studio/services/autopublish/git"
import { fakeGit } from "../fake-git"
import { listWriteups } from "../../studio/services/writeups"

const REPO = join(import.meta.dir, "../..")
const base = makeTemp("studio-browser-", REPO)
// ctrl+c ends through exit(), which clears what is left
for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(signal, () => process.exit(1))
const root = join(base, "project")
const put = (path: string, content: string | Uint8Array) => {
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
put("maths.docx", "PK\x03\x04\nmaths\n")
process.env.STUDIO_IMPORTER_DIR = join(base, "tool")

let builds = true
const options = { root, backupDir: join(base, "backups"), port: 0, net: sites.net, build: async () => ({ ok: builds, log: builds ? "" : "a made-up failure" }) }
let { server, url, link } = startStudio(options)
// the calendar has a made-up year of its own, on a fixed day, so the other steps keep their numbers
const year = join(base, "year")
cpSync(join(root, "src"), join(year, "src"), { recursive: true })
calendarProject((path, content) => put(`year/${path}`, typeof content === "string" ? content : JSON.stringify(content, null, 2)))
const logged = () => JSON.parse(readFileSync(join(year, "data/activity/manual.json"), "utf8")) as { day: string; title?: string; count: number }[]
const other = startStudio({ root: year, backupDir: join(base, "backups-year"), port: 0, now: () => NOW })
// and so do the pictures
const shelf = join(base, "shelf")
cpSync(join(root, "src"), join(shelf, "src"), { recursive: true })
await mediaProject((path, content) => put(`shelf/${path}`, content))
// a year of records for the statistics, and a studio with nothing in it
const counted = join(base, "counted")
const blankRoot = join(base, "blank")
for (const at of [counted, blankRoot]) cpSync(join(root, "src"), join(at, "src"), { recursive: true })
statisticsProject((path, content) => put(`counted/${path}`, typeof content === "string" ? content : JSON.stringify(content, null, 2)))
put("blank/.gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
const sixth = startStudio({ root: counted, backupDir: join(base, "backups-counted"), port: 0, now: () => NOW })
const seventh = startStudio({ root: blankRoot, backupDir: join(base, "backups-blank"), port: 0, now: () => NOW })
const ALPHA = "drafts/demo-ctf/alpha"
const SECRET = ["$ curl -s -c jar https://shop.example/login", "HTTP/1.1 302 Found", "Set-Cookie: session=not-a-real-one-7f3a; HttpOnly", "", "$ curl -s -b jar https://shop.example/admin", "<h1>welcome back, demo admin</h1>", "", "$ sqlmap -r request.txt --batch --dbs", "available databases [2]:", "[*] information_schema", "[*] shop"]
for (const [name, lines] of Object.entries({ "login-page": SECRET.slice(0, 6), "login-copy": SECRET.slice(0, 6), "burp-request": SECRET.slice(4), "notes-only": SECRET.slice(7) })) put(`shelf/${ALPHA}/assets/${name}.png`, await terminal(lines))
put("shelf/drafts/demo-ctf/beta/assets/own.png", await terminal(["$ file mystery.bin", "mystery.bin: PNG image data, 1024 x 768", "$ binwalk mystery.bin", "0      0x0      PNG image", "78211  0x13183  Zip archive data"]))
const words = (path: string) => readFileSync(join(shelf, path), "utf8")
const third = startStudio({ root: shelf, backupDir: join(base, "backups-shelf"), port: 0, now: () => NOW })
// settings change how studio behaves, so they have a project to themselves
const den = join(base, "den")
cpSync(join(root, "src"), join(den, "src"), { recursive: true })
calendarProject((path, content) => put(`den/${path}`, typeof content === "string" ? content : JSON.stringify(content, null, 2)))
put("den/data/activity/private/accounts.json", JSON.stringify(accounts))
put("den/package.json", JSON.stringify({ version: "9.9.9" }))
const fourth = startStudio({ root: den, backupDir: join(base, "backups-den"), port: 0, now: () => NOW, net: sites.net })
// competitions to come: a made-up watchlist, a made-up feed, and a day that does not move
const ahead = join(base, "ahead")
cpSync(join(root, "src"), join(ahead, "src"), { recursive: true })
const TODAY = new Date("2026-12-22T04:00:00Z")
const coming = (id: string, name: string, more: object) => ({ id, uid: `${id}@rinverse`, name, status: "watching", zone: "Asia/Jakarta", source: { kind: "manual", at: "2026-12-01T00:00:00Z" }, ...more })
put("ahead/.gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
put("ahead/data/activity/private/upcoming.json", JSON.stringify({ done: {}, events: [
  coming("live", "Lantern CTF", { status: "participating", organizer: "Night Shift", format: "Jeopardy", mode: "online", start: "2026-12-21T12:00:00Z", end: "2026-12-22T12:00:00Z", writeupDeadline: "2026-12-29", reminders: [{ what: "end", before: 1440 }] }),
  coming("next", "Paper Lock CTF", { organizer: "Demo Team", format: "Jeopardy", mode: "online", start: "2026-12-26T01:00:00Z", end: "2026-12-27T13:00:00Z", regDeadline: "2026-12-23T16:00:00Z", website: "https://paper.example/", eligibility: "students, teams of four", teamSize: "1 to 4", participation: "team", notes: "ask about the team first.", ctftimeId: 11, ctftimeUrl: "https://ctftime.org/event/11/", reminders: [{ what: "registration", before: 4320 }, { what: "start", before: 1440 }] }),
  coming("clash", "Harbor Quals", { status: "registered", format: "Attack-Defense", mode: "hybrid", location: "Makassar", start: "2026-12-26T23:00:00Z", end: "2026-12-28T11:00:00Z" }),
  coming("past", "Old Kettle CTF", { status: "participated", start: "2026-12-05T02:00:00Z", end: "2026-12-06T02:00:00Z", reminders: [{ what: "end", before: 60 }] }),
] }))
const entry = (id: number, name: string, start: string, end: string, onsite = "False") => `<item><title>${name}</title><guid>https://ctftime.org/event/${id}</guid><start_date>${start}</start_date><finish_date>${end}</finish_date><url>https://${id}.example/</url><ctftime_url>/event/${id}</ctftime_url><format_text>Jeopardy</format_text><restrictions>Open</restrictions><onsite>${onsite}</onsite><organizers>[{"name": "Feed Crew"}]</organizers></item>`
const feed = `<rss version="2.0"><channel>${entry(11, "Paper Lock CTF", "20261226T030000", "20261227T130000")}${entry(12, "Winter Byte Jam", "20261229T000000", "20261230T000000")}${entry(13, "Cold Start Finals", "20270109T020000", "20270111T020000", "True")}</channel></rss>`
const fifth = startStudio({ root: ahead, backupDir: join(base, "backups-ahead"), port: 0, now: () => TODAY, net: { get: async () => new Response(feed), bases: { ctftime: "https://feed.example" } } })
put("new.ics", ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:fig@elsewhere.example", "SUMMARY:Fig Leaf CTF", "DTSTART:20270116T010000Z", "DTEND:20270117T010000Z", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"))
// the site page builds real previews, so it gets a copy of what is already public
const sitep = makeTemp("studio-site-", REPO)
for (const name of ["src", "public", "data", "astro.config.ts", "package.json", "tsconfig.json"]) {
  cpSync(join(REPO, name), join(sitep, name), { recursive: true, filter: (from) => !relative(REPO, from).replaceAll("\\", "/").startsWith("data/activity/private") })
}
writeFileSync(join(sitep, ".gitignore"), "/drafts/\n/.studio/\ndata/activity/private/\n")
symlinkSync(join(REPO, "node_modules"), join(sitep, "node_modules"), "junction")
const eighth = startStudio({ root: sitep, backupDir: join(base, "backups-site"), port: 0, now: () => NOW, build: async () => ({ ok: true, log: "" }) })
put("cover.png", await terminal(["$ a made up cover", "nothing real in here"]))
// the calendar: a made-up google calendar with every awkward case, on a day that does not move
const planned = join(base, "planned")
cpSync(join(root, "src"), join(planned, "src"), { recursive: true })
calendarProject((path, content) => put(`planned/${path}`, typeof content === "string" ? content : JSON.stringify(content, null, 2)))
const PLANNED_NOW = new Date("2026-12-24T02:00:00Z")
type Ev = { uid: string; title: string; at: string; end?: string; more?: string[] }
const ev = (uid: string, title: string, at: string, end?: string, more?: string[]): Ev => ({ uid: `${uid}@google.com`, title, at, end, more })
const feedEvents: Ev[] = [
  ev("lantern", "Lantern CTF 2027", "20261226T010000Z", "20261227T130000Z", ["LOCATION:online", "DESCRIPTION:bring snacks."]),
  ev("reg", "[reg] Lantern CTF 2027", "20261225T155900Z"),
  ev("wu", "[WU] Lantern CTF 2027", "20270103"),
  ...["Alpha", "Bravo", "Cobalt", "Delta", "Ember"].map((name, n) => ev(name, `${name} CTF`, `20261228T0${n + 1}0000Z`, `20261228T0${n + 6}0000Z`)),
  ev("night", "[Practice] web night", "20261222T113000Z", "20261222T130000Z", ["RRULE:FREQ=WEEKLY;COUNT=5"]),
  ev("ghost", "Ghost CTF", "20261229T030000Z", "20261229T060000Z"),
  ev("late", "[WRITE] night notes", "20261230T150000Z", "20261230T170000Z"),
  ev("slow", "Slow Burn CTF", "20261201T000000Z", "20261231T100000Z"),
  ev("door", "Open Door CTF", "20261223T000000Z", "20261225T000000Z"),
]
const ics = () => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:CTF", "X-WR-TIMEZONE:Asia/Makassar",
  ...feedEvents.flatMap((e) => ["BEGIN:VEVENT", `UID:${e.uid}`, `DTSTART${e.at.length === 8 ? ";VALUE=DATE" : ""}:${e.at}`, ...(e.end ? [`DTEND:${e.end}`] : []), `SUMMARY:${e.title}`, ...(e.more ?? []), "END:VEVENT"]),
  "END:VCALENDAR", ""].join("\r\n")
// the made-up address lives in memory, never in the computer's own secret store
const secretly = new Map<string, string>()
const ninth = startStudio({
  root: planned, backupDir: join(base, "backups-planned"), port: 0, now: () => PLANNED_NOW,
  secrets: { get: async (o) => secretly.get(o.name) ?? null, set: async (o) => void secretly.set(o.name, o.value), delete: async (o) => secretly.delete(o.name) },
  feed: (async () => new Response(ics())) as unknown as typeof fetch,
})
const browser = await openBrowser(join(base, "profile"))
const DRAFT = `${url}#/edit/demo-ctf-2026/paper-boat`
const FILE = "drafts/demo-ctf-2026/paper-boat/index.md"

async function signIn(at = link) {
  const tab = await browser.tab()
  await tab.size(1366, 768)
  await tab.goto(at())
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
/*
  signs the same tab in again, and waits until that has happened. changing the
  address before the page has read its link loses the code, and everything after
  it then finds studio locked: that only showed when the computer was busy.
*/
const signBack = async (tab: Tab) => {
  // the step before may have left a sandboxed preview in this tab, where nothing can be read
  const { origin } = new URL(link())
  await tab.goto(`${origin}/`)
  await tab.until(`location.origin === ${JSON.stringify(origin)} && document.readyState === "complete" && $("#main")`)
  const old = await tab.run(`sessionStorage.getItem("studio-session")`)
  await tab.goto(link())
  await tab.until(`(s => s && s !== ${JSON.stringify(old)})(sessionStorage.getItem("studio-session")) && !location.hash.includes("code=") && $("#nav .nav") && $("#main").firstElementChild?.matches("div")`)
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
  const what = wide > 0 && await tab.run(`$$("#main *").filter((e) => e.getBoundingClientRect().right > innerWidth && !e.closest(".cal-year-box")).slice(0, 3).map((e) => e.tagName + "." + e.className).join(", ")`)
  await shot(tab, `phone-${name}`)
  await tab.size(1366, 768)
  ok(wide <= 0, `${name} is ${wide}px too wide on a phone: ${what}`)
}
/** opened on a phone the sidebar is already folded. a window made narrow later keeps it, so both are checked */
const phone = async (tab: Tab, name: string) => {
  await narrow(tab, `wide-sidebar-${name}`)
  await tab.run(`void document.documentElement.classList.add("collapsed")`)
  await narrow(tab, name)
  await tab.run(`void document.documentElement.classList.remove("collapsed")`)
}
const total = async (tab: Tab) => { await open(tab, "", ".total strong"); return tab.run(`$(".total strong").textContent`) }

const steps: [string, (tab: Tab) => Promise<void>][] = [
  ["navigation: every page opens, laptop and phone width, and nothing runs off the side", async (tab) => {
    for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
      await tab.size(width, height)
      for (const [route, ready] of [["", ".home"], ["writeups", ".filters"], ["publishing", ".publishing"], ["new", "#f-title"], ["import", ".drop input"], ["competitions", ".records"], ["competition/demo-ctf-2026", ".solves"], ["competitions/add", ".entry"], ["competitions/new", "#k-name"], ["practice", ".records"], ["practice/new", "#p-name"], ["practice/add", ".entry"], ["practice/backlog", "#todo-names"], ["practice/sync", ".sync"], ["competition/demo-ctf-2026/ctfd", "#ctfd-token"], ["platform/picoctf", ".solves"], ["platform/cryptohack", ".records"], ["platform/portswigger/add", ".entry"], ["media", ".page.media"], ["calendar", ".cal-year"], ["calendar/look", ".tabs"], ["calendar/undated", ".tabs"], ["calendar/upcoming", ".page.up .tabs"], ["calendar/upcoming/discover", ".source"], ["calendar/upcoming", ".kal"], ["calendar/upcoming/watchlist", ".up-actions"], ["backups", ".path"], ["settings", ".settings form"], ["settings/connections", ".connection"], ["settings/editor", ".type-sample"], ["settings/privacy", ".open-list"], ["settings/backup", ".facts-list"], ["settings/about", ".facts-list"]]) {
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
    ok(await tab.run(`$$(".draft-card .hint.not-found").some((h) => h.textContent.startsWith("not found, left empty:"))`), "what the document did not say is not pointed out")
    await tab.run(`void $$(".stack-small input").forEach((b) => b.click())`)
    await tab.click("#make-drafts")
    await tab.until(`byText("h1", "came home")`)
    // every new draft can be given its solve from here
    await tab.click("#main li .btn", "link or record a solve")
    await tab.until(`$(".link-panel") && $$(".record-choices [data-record]").length === 3`)
    await tab.click("dialog[open] .ask-actions button", "cancel")
    await tab.until(`!$("dialog[open]")`)
    const made = text("drafts/demo-ctf-2026/glass-key/index.md")
    ok(made.includes("draft: true") && made.includes("solved: 2026-05-02") && !/NOT-MINE|uid:/.test(made), "the draft is not what was chosen")
    ok((await total(tab)) === "128", "importing changed the number of solves")
  }],

  ["equations: recovered on import, compared, put back and accepted", async (tab) => {
    const sheet = `$("dialog.equations")`
    const rows = (state: string) => tab.run(`$$('dialog.equations .eq-row[data-state="${state}"]').length`)
    await open(tab, "import", ".drop input")
    await tab.upload(".drop input", join(base, "maths.docx"))
    await tab.until(`$("#setup-save")`)
    await tab.click("#setup-save")
    await tab.until(`$('[data-kind="equations"]')?.textContent.includes("2 equations recovered") && $('[data-kind="equations"]').textContent.includes("1 needs review") && $('[data-kind="equations"]').textContent.includes("1 regular image preserved")`)
    await shot(tab, "equations-1-banner")
    await tab.click('[data-kind="equations"] button')
    await tab.until(`${sheet}?.querySelectorAll(".eq-row math").length >= 3`)
    ok((await rows("written")) === 2 && (await rows("review")) === 1, "what was recovered and what needs review is not listed")
    await tab.until(`$$("dialog.equations .eq-row img").every((i) => i.naturalWidth === 320)`)
    await shot(tab, "equations-2-compare")
    await phone(tab, "equations-2-compare")
    await tab.run(`void byText('dialog.equations .eq-row[data-state="written"] button', "keep the image").click()`)
    await tab.until(`$$('dialog.equations .eq-row[data-state="written"]').length === 1`)
    await tab.run(`void $('dialog.equations .eq-row[data-state="review"] button.lav').click()`)
    await tab.until(`!$('dialog.equations .eq-row[data-state="review"]')`)
    await tab.run(`void byText("dialog.equations button", "done").click()`)
    await tab.click(".desk-text button", "equations")
    await tab.until(sheet)
    ok((await rows("review")) === 0, "the choices did not stay")
    await tab.run(`void byText("dialog.equations button", "done").click()`)
  }],

  ["equations in a draft: looking changes nothing, accepting does, and ctrl+z takes it back", async (tab) => {
    const file = "drafts/demo-ctf/sums/index.md"
    const picture = "[![x^2](./assets/picture-01.png)](https://saxarona.github.io/mathjax-viewer/?input=x%5E2#0)"
    put(`project/${file}`, `---\ntitle: Sums\ncategory: crypto\ndraft: true\n---\n\nthen ${picture} follows.\n`)
    put("project/drafts/demo-ctf/sums/assets/picture-01.png", await sharp({ create: { width: 90, height: 40, channels: 3, background: "#ffffff" } }).png().toBuffer())
    const before = text(file)
    await open(tab, "edit/demo-ctf/sums", ".pane-edit .cm-content")
    await tab.click(".toolbar button", "equations")
    await tab.until(`$("dialog.equations .eq-row[data-state=found] math") && $("dialog.equations .eq-row img").naturalWidth === 90`)
    ok(text(file) === before, "looking at the equations changed the draft")
    await shot(tab, "equations-3-draft")
    await tab.run(`void $("dialog.equations .eq-row button.lav").click()`)
    await tab.until(`!$("dialog.equations .eq-row button.lav") && $(".pane-edit .cm-content").innerText.includes("then $x^2$ follows.")`)
    await status(tab, "saved")
    ok(text(file).includes("then $x^2$ follows."), "the accepted latex was not saved")
    await tab.run(`void byText("dialog.equations button", "undo last change").click()`)
    await tab.until(`$(".pane-edit .cm-content").innerText.includes("picture-01.png")`)
    await tab.run(`void byText("dialog.equations button", "done").click()`)
    await status(tab, "saved")
    ok(text(file) === before, "undo did not give the draft back exactly")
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

  ["markdown: many files at once, a missing picture, a rendered preview, and private drafts", async (tab) => {
    const writing = "so basically  i was stuck lol\n\n## step one\n\n```python\nprint( 1 )   \n```\n\n$$\nc = m^e\n$$\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![the boat](shot.png)\n\n![lost](gone.png) ünïcödé 🚩"
    put("md/shifting-tides.md", `---\ntitle: Shifting Tides\ncategory: crypto\ntags: [rsa]\ndraft: false\n---\n\n${writing}\n`)
    put("md/bare-notes.md", "---\ncategory: misc\n---\n\n# Bare Notes\n\njust words.\n")
    put("md/shot.png", await sharp({ create: { width: 600, height: 240, channels: 3, background: "#8a7ab8" } }).png().toBuffer())
    put("md/found.png", await sharp({ create: { width: 300, height: 120, channels: 3, background: "#6b9080" } }).png().toBuffer())
    await open(tab, "import", ".drop input")
    await shot(tab, "md-1-import")
    await tab.upload(".drop input", ...["shifting-tides.md", "bare-notes.md", "shot.png"].map((f) => join(base, "md", f)))
    await tab.until(`$("#setup-save")`)
    await tab.run(`(() => { const s = $("#setup-event"); s.value = [...s.options].at(-1).value; s.dispatchEvent(new Event("change", { bubbles: true })); const n = $("#setup-event-name"); n.value = "Harbor CTF 2023"; n.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.until(`$("#setup-archive")`)
    await tab.click("#setup-archive")
    await shot(tab, "md-2-setup")
    await narrow(tab, "md-2-setup")
    await tab.click("#setup-save")
    // it opens as the page it would become, and there is no other document beside it
    await tab.until(`$(".desk .pane-preview iframe[data-shown]")`)
    ok(await tab.run(`!$(".desk-doc") && $$(".desk-sections input:checked").length === 2`), "both files should start chosen, with no document pane")
    await tab.run(`void byText(".desk-sections li", "Shifting Tides").querySelector(".section-name").click()`)
    await tab.click("#tab-pictures")
    await tab.until(`$("#find-gone-png")`)
    await Bun.sleep(600)
    await shot(tab, "md-3-desk")
    await narrow(tab, "md-3-desk")
    await tab.click("#desk-review")
    await tab.until(`byText(".draft-card", "gone.png is missing")`)
    await shot(tab, "md-4-blocked")
    await tab.run(`void byText(".draft-card", "gone.png is missing").querySelector("header .back").click()`)
    await tab.click("#tab-pictures")
    // the system's window for choosing a file cannot be driven, so the input is kept and filled
    await tab.run(`void (window.__click = HTMLInputElement.prototype.click, HTMLInputElement.prototype.click = function () { if (this.type !== "file") return window.__click.call(this); this.id = "md-pick"; this.hidden = true; document.body.append(this) })`)
    await tab.click("#find-gone-png")
    await tab.upload("#md-pick", join(base, "md", "found.png"))
    await tab.until(`!$("#find-gone-png")`)
    await tab.run(`void (HTMLInputElement.prototype.click = window.__click)`)
    await tab.click("#desk-review")
    await tab.until(`$$(".draft-card").length === 2 && !$(".draft-card.stuck")`)
    await shot(tab, "md-5-review")
    await narrow(tab, "md-5-review")
    await tab.run(`void $$(".stack-small input").forEach((b) => b.click())`)
    await tab.click("#make-drafts")
    await tab.until(`byText("h1", "came home")`)
    await shot(tab, "md-6-done")
    const made = text("drafts/harbor-ctf-2023/shifting-tides/index.md")
    ok(made.includes("draft: true") && !made.includes("draft: false"), "a markdown draft must be private")
    ok(made.endsWith(`\n${writing.replace("(shot.png)", "(./assets/shot.png)").replace("(gone.png)", "(./assets/gone.png)")}\n`), "the writing was changed")
    ok(text("drafts/harbor-ctf-2023/event.yaml").includes("kind: platform"), "an archive event must not count as a competition")
    ok((await total(tab)) === "128", "importing changed the number of solves")
  }],

  ["markdown: an svg is drawn as a png on the way in", async (tab) => {
    put("svg/drawn.md", "![flow](flow.svg)\n")
    // no width of its own, colored by a style block, see-through outside the box, and a script that must not run
    put("svg/flow.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><style>rect{fill:#ff0000}</style><script>fetch("/stolen")</script><rect width="50" height="50"/></svg>`)
    await open(tab, "import", ".drop input")
    await tab.upload(".drop input", join(base, "svg", "drawn.md"), join(base, "svg", "flow.svg"))
    await tab.until(`$("#setup-save")`)
    const [made] = [...new Bun.Glob("**/flow.png").scanSync({ cwd: join(root, ".studio/import"), dot: true, absolute: true })]
    ok(made, "no png was kept")
    const { data, info } = await sharp(made).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (x: number) => [...data.subarray((Math.floor(info.height / 2) * info.width + x) * 3).subarray(0, 3)].join()
    ok(info.width === 200 && info.height === 100, `drawn at ${info.width} x ${info.height}`)
    ok(at(20) === "255,0,0" && at(180) === "255,255,255", `colors came out as ${at(20)} and ${at(180)}`)
    rmSync(join(root, ".studio/import"), { recursive: true, force: true })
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
    await tab.until(`$("dialog .save-preview")`)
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
    await tab.run(`void byText(".solves tbody tr", "Secret Lab").querySelector('button[aria-label^="add a write-up"]').click()`)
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
    await tab.until(`$("dialog .save-preview")`)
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
    await tab.run(`void byText(".solves tbody tr", "Tab Lab").querySelector('button[aria-label^="add a write-up"]').click()`)
    await tab.until(`$("#link-to")`)
    await tab.run(`(() => { const s = $("#link-to"); s.value = "notes/tab-notes"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await yes(tab)
    await tab.until(`$("dialog .save-preview")`)
    await yes(tab)
    await tab.until(`byText(".solves tbody tr", "Tab Lab").querySelector('a[href="#/edit/notes/tab-notes"]') && !$("dialog")`)
    const open_ = () => ["data/solved/portswigger.json", "data/activity/portswigger-solved.json"].map(text).join("")
    ok(!/practice:|tab-notes|secret-lab/.test(open_()), "a private draft left a trace in public data")
    await tab.run(`void byText(".solves tbody tr", "Tab Lab").querySelector('button[aria-label^="unlink"]').click()`)
    await yes(tab)
    await tab.until(`byText(".solves tbody tr", "Tab Lab").querySelector('button[aria-label^="add a write-up"]') && !$("dialog")`)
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
    await open(tab, "practice/sync", ".sync")
    await tab.until(`$(".sync")`)
    ok(await tab.run(`$$(".sync .mark").every((m) => m.textContent.length > 3)`), "a sign without a word")
    await shot(tab, "sync-overview")
    const before = text("data/activity/cryptohack.json")
    await tab.click(".bar .btn.solid", "check all")
    await tab.until(`$('[data-platform="cryptohack"]').dataset.state === "ready" && $('[data-platform="pwncollege"]').dataset.state === "failed"`)
    ok(await tab.run(`$('[data-platform="cryptohack"]').textContent.includes("3 new")`), "it does not say what is new")
    ok(await tab.run(`$('[data-platform="pwncollege"]').textContent.includes("problem of its own")`), "it does not say what went wrong")
    ok(!(await tab.run(`$(".why").open`)) && (await tab.run(`$('[data-platform="pwncollege"] button').textContent`)) === "try again", "trying again is not right there")
    await tab.click(".why summary")
    ok(await tab.run(`$(".why").textContent.includes("http 503")`), "the longer story is missing")
    await shot(tab, "sync-error")
    await narrow(tab, "sync-error")
    ok(text("data/activity/cryptohack.json") === before, "asking changed something")
    ok((await total(tab)) === "135", "asking changed the number of solves")
  }],

  ["sync: look at it, say not now, look again in two tabs, save once, undo", async (tab) => {
    const row = `$('[data-platform="cryptohack"]')`
    const review = async (t: Tab) => { await open(t, "practice/sync", ".sync"); await t.click(".sync button", "review"); await t.until(`$("#sync-save") && !$("#sync-save").disabled`) }
    await review(tab)
    ok(await tab.run(`$(".totals").innerText.replace(/\\s+/g, " ").includes("cryptohack 11 14 all solves 135 138 practice") && !$(".totals").innerText.includes("competitions")`), "the numbers before and after are not there")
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
    await tab.click('[data-result="applied"] summary')
    await tab.until(`$('[data-result="applied"] .story').textContent.includes("Night Train · general · 2026-05-04")`)
    ok(!text(".studio/sync.json").includes("Night"), "the history keeps names")
    await tab.click('[data-result="failed"] summary')
    await tab.until(`$('[data-result="failed"] .story').textContent.includes("http 503")`)
    await tab.size(1366, 1100)
    await shot(tab, "sync-history")
    await narrow(tab, "sync-history")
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
    const old = await tab.run(`sessionStorage.getItem("studio-session")`)
    await tab.goto(link())
    // a link works once: reloading before the new session is kept would throw it away
    await tab.until(`(s => s && s !== ${JSON.stringify(old)})(sessionStorage.getItem("studio-session"))`)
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
    ok((await tab.run(`$("#ctfd-url").value`)) === sites.origin && !(await tab.run(`$("#ctfd-token").value`)), "the address should stay, and the token should not")
    await shot(tab, "ctfd-wrong")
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
    ok(await tab.run(`$(".ctfd").textContent.includes("the token is forgotten at")`), "it does not say when the session ends")
    await shot(tab, "ctfd-connected")
    const connect = async () => {
      await tab.type("#ctfd-url", sites.origin)
      await tab.type("#ctfd-token", TOKEN)
      await tab.click("#ctfd-connect")
      await tab.until(`$("#ctfd-mine")`)
    }
    // the site takes the token back
    sites.say.instead.set("/api/v1/users/me/solves", () => new Response("", { status: 401 }))
    await tab.click("#ctfd-mine")
    await tab.until(`$("#ctfd-token") && $(".connection").textContent.includes("disconnected")`)
    ok(!(await tab.run(`$(".ctfd .field-error")`)) && (await tab.run(`$("#ctfd-url").value !== ""`)), "it is said twice, or the address is gone")
    await shot(tab, "ctfd-ended")
    await narrow(tab, "ctfd-ended")
    sites.say.instead.clear()
    await connect()
    await tab.click(".ctfd .btn", "disconnect")
    await tab.until(`$(".connection")?.textContent.includes("not connected")`)
    await connect()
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

  ["calendar: the activity page, five views of what happened, with the same filters, by mouse and by keyboard", async () => {
    const tab = await openYear()
    const day = () => tab.run(`$("#day-title").firstChild.textContent`)
    const press = (key: string) => tab.run(`void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", bubbles: true, cancelable: true }))`)
    const view = async (name: string) => {
      await tab.run(`void $('[aria-label="${name} view"]').click()`)
      await tab.until(`$(".cal-view").dataset.view === "${name}"`)
    }
    await open(tab, "calendar/2026-05-04", ".cal-year")
    // a competition write-up with no record is in the totals, so the page may not say write-ups never are
    const why = await tab.run(`$(".counting dl").textContent`) as string
    ok(why.includes("published competition write-ups with no record") && !/published write-ups, and/.test(why), `the totals are explained wrongly: ${why}`)
    ok((await tab.run(`$$(".cal-year .cell").length`)) === 365, "the year is not complete")
    ok(!(await tab.run(`$$(".cal-year .cell").some((c) => !c.style.gridColumn)`)), "a day has no place in the grid")
    ok((await day()) === "04 may 2026", "the link to a day opened another one")
    ok((await tab.run(`$('[aria-label="show completed"]').getAttribute("aria-pressed")`)) === "true", "activity should start with what is completed")
    await shot(tab, "activity-year")
    ok(await tab.run(`$$(".day-panel .day-group li").length > 0 && !$("#main").textContent.includes("[object")`), "the chosen day does not list what was done")
    await tab.run(`$$(".adds").forEach((d) => { d.open = true })`)
    ok((await tab.run(`$(".day-panel").textContent`)).includes("you logged 3. 2 of them are listed"), "the day does not say how it adds up")
    await tab.run(`void $('[data-day="2026-05-20"]').click()`)
    await tab.until(`byText(".day-panel", "nothing on this day")`)
    await tab.run(`void $('[data-day="2026-05-04"]').dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))`)
    ok((await tab.run(`$(".cal-tip").hidden ? "" : $(".cal-tip").textContent`)).includes("4 activities"), "no hint on hover")
    await tab.run(`void $('[data-day="2026-05-20"]').focus()`)
    await press("ArrowRight")
    ok((await tab.run("document.activeElement.dataset.day")) === "2026-05-27", "arrow right should be one week in the year")
    ok((await tab.run(`$$(".cal-year [tabindex='0']").length`)) === 1, "tab should stop at one day only")
    await tab.run(`void $('[aria-label="go to today"]').click()`)
    ok((await day()).startsWith("22 dec"), "today is another day")

    // filters stay on in every view, and the chosen day comes along
    await tab.run(`void ($(".cal-filters").open = true)`)
    await tab.run(`void (() => { const s = $('[aria-label="category"]'); s.value = "web"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.until(`byText(".blind", "studio doesn't guess")`)
    await view("agenda")
    ok((await tab.run(`$('[aria-label="category"]').value`)) === "web", "the filter was lost")
    await tab.run(`void $(".cal-filters .clear").click()`)
    await tab.until(`$$(".agenda-day").length > 10`)
    await shot(tab, "activity-agenda")
    await tab.type('.cal-filters [type="search"]', "drum notes")
    await tab.until(`byText(".kal-agenda .kal-line", "Drum Notes")`)
    await tab.run(`void byText(".kal-agenda .kal-line", "Drum Notes").click()`)
    await tab.until(`$(".kal-pop .kal-links a[href^='#/edit/']")`)
    await tab.run(`void $(".kal-close").click()`)
    await tab.type('.cal-filters [type="search"]', "hidden pico")
    await tab.until(`$$(".agenda-day").length === 3`)
    ok((await tab.run(`document.activeElement.type`)) === "search", "the search lost its focus")
    await tab.run(`void $(".cal-filters .clear").click()`)
    await open(tab, "calendar/2026-05-02", ".day-panel, .kal-agenda")
    await view("month")
    await tab.until(`$('.day-cell[data-day="2026-05-02"][aria-selected="true"]')`)
    ok((await day()) === "02 may 2026", "the chosen day did not come along")
    await shot(tab, "activity-month")
    await view("week")
    ok(await tab.run(`$('.head-day[data-day="2026-05-02"]').getAttribute("aria-pressed") === "true"`), "the week lost the day")
    await shot(tab, "activity-week")
    await view("day")
    ok(await tab.run(`$(".day-view .day-panel").textContent.includes("Demo CTF 2026")`), "the day view does not say what was done")
    await shot(tab, "activity-day")

    await view("month")
    await tab.run(`void $('[aria-label="public preview"]').click()`)
    await tab.until(`byText(".banner", "what visitors get")`)
    ok(!(await tab.run(`$("#main").textContent.includes("Hidden Glass")`)), "a private name is in the public preview")
    ok((await tab.run(`$(".day-panel").textContent`)).includes("solved Paper Boat"), "the preview misses a public line")
    await shot(tab, "activity-public")
    await tab.run(`void $('[aria-label="public preview"]').click()`)
    await tab.until(`$(".cal-filters")`)

    // enter opens the day, escape comes back
    await tab.run(`void $('.day-cell[data-day="2026-05-02"]').focus()`)
    await press("Enter")
    await tab.until(`$(".cal-view").dataset.view === "day"`)
    await press("Escape")
    await tab.until(`$(".cal-view").dataset.view === "month" && document.activeElement.dataset.day === "2026-05-02"`)
    for (const [key, name] of [["y", "year"], ["w", "week"], ["d", "day"], ["a", "agenda"], ["m", "month"]]) {
      await tab.run(`void document.activeElement.blur()`)
      await press(key)
      await tab.until(`$(".cal-view").dataset.view === "${name}"`)
    }
    for (const name of ["year", "month", "week", "day", "agenda"]) {
      await view(name)
      await phone(tab, `activity-${name}`)
    }
    await view("year")
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["calendar views: upcoming from google, busy and empty days, details, reminders, sync, zones and every width", async () => {
    // connected with a made-up address, the way the settings page does it
    const at = new URL(ninth.link())
    const headers: Record<string, string> = { origin: at.origin, "content-type": "application/json" }
    const session = await (await fetch(`${at.origin}/api/session`, { method: "POST", headers, body: JSON.stringify({ code: at.hash.split("code=")[1] }) })).json() as { token: string; csrf: string }
    Object.assign(headers, { authorization: `Bearer ${session.token}`, "x-studio-csrf": session.csrf })
    const connected = await fetch(`${at.origin}/api/google/connect`, { method: "POST", headers, body: JSON.stringify({ address: `https://calendar.google.com/calendar/ical/dummy%40group.calendar.google.com/private-${"0".repeat(32)}/basic.ics` }) })
    ok(connected.ok, `not connected: ${connected.status}`)

    const tab = await signIn(ninth.link)
    const press = (key: string) => tab.run(`void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", bubbles: true, cancelable: true }))`)
    const view = async (name: string) => {
      await tab.run(`void $('[aria-label="${name} view"]').click()`)
      await tab.until(`$(".cal-view").dataset.view === "${name}"`)
    }
    const pick = async (day: string) => {
      await tab.run(`void ((i) => { i.value = "${day}"; i.dispatchEvent(new Event("change", { bubbles: true })) })($(".kal-pick"))`)
      await tab.until(`$(".kal-pick").value === "${day}"`)
    }
    const set = (label: string, value: string) => tab.run(`void ((s) => { s.value = "${value}"; s.dispatchEvent(new Event("change", { bubbles: true })) })($('[aria-label="${label}"]'))`)
    /** scrolls the whole page and names every control that something floating lies on top of */
    const covered = () => tab.run(`(() => {
      const found = new Set()
      const controls = $$("#main :is(button, a, input, select, summary), #page-help").filter((e) => e.checkVisibility() && !e.closest(".time-scroll, .cal-year, .cal-month") && !(e.tagName !== "SUMMARY" && e.closest("details:not([open])")))
      const floor = () => { const d = $("#dock"); return d && d.checkVisibility() ? d.getBoundingClientRect().top : innerHeight }
      for (let y = 0; y <= document.documentElement.scrollHeight - innerHeight + 23; y += 24) {
        scrollTo(0, y)
        for (const e of controls) {
          const r = e.getBoundingClientRect()
          if (!r.width || r.top < 0 || r.bottom > floor()) continue
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          if (hit && !e.contains(hit) && !hit.contains(e)) found.add((e.getAttribute("aria-label") || e.textContent.trim().slice(0, 24)) + " under " + (hit.id || hit.className))
        }
      }
      // at the very end nothing stays stuck behind the bar at the bottom
      for (const e of controls) if (e.getBoundingClientRect().top < innerHeight && e.getBoundingClientRect().bottom > floor() + 1) found.add((e.getAttribute("aria-label") || e.textContent.trim().slice(0, 24)) + " behind the bottom bar")
      scrollTo(0, 0)
      return [...found]
    })()`) as Promise<string[]>
    const boxesOf = (of: string) => tab.run(`$$("${of}").map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom] })`) as Promise<number[][]>
    const apart = (boxes: number[][]) => boxes.every((a, i) => boxes.every((b, j) => i === j || a[1] <= b[0] + 1 || b[1] <= a[0] + 1 || a[3] <= b[2] + 1 || b[3] <= a[2] + 1))
    const pressed = (label: string) => tab.run(`$('[aria-label="${label}"]').getAttribute("aria-pressed") === "true"`)
    const zone = async (value: string) => {
      await tab.run(`void $('[aria-label="time zone and week"]').click()`)
      await set("time zone on screen", value)
      await tab.run(`void $(".kal-close").click()`)
    }

    await open(tab, "calendar/upcoming", ".kal")
    ok(await pressed("agenda view"), "upcoming should start with the agenda")
    ok(await pressed("show scheduled"), "upcoming should start with what is scheduled")
    await zone("site")
    await tab.until(`byText(".cal-top", "WITA")`)
    const dates = await tab.run(`$$(".agenda-date").map((b) => b.dataset.day)`) as string[]
    ok(dates[0] === "2026-12-24" && dates.join() === [...dates].sort().join(), `the agenda is not in order: ${dates.join()}`)
    ok((await tab.run(`$$('.kal-agenda .kal-line.t-practice').length`)) >= 4, "a weekly session did not repeat")
    ok(!(await tab.run(`$(".kal-agenda").textContent.includes("[Practice]")`)), "a prefix is in the list")
    ok(await tab.run(`$$(".agenda-day").every((d) => { const [a, l] = [d.querySelector(".agenda-date").getBoundingClientRect(), d.querySelector(".kal-lines").getBoundingClientRect()]; return a.right <= l.left && Math.abs(a.top - l.top) < 20 })`), "the agenda date is not in its own column on the left")
    ok(await tab.run(`$(".on-now") && $(".on-now").textContent.includes("Open Door CTF")`), "what is running is not said")

    await view("month")
    await pick("2026-12-28")
    ok(await tab.run(`$$(".k-more").length > 0`), "a crowded day hides nothing behind more")
    ok(await tab.run(`$$(".through").length > 0`), "a month-long competition has no mark on its days")
    // a deadline says which one it is, where there is room for the words
    ok(await tab.run(`$$(".week-row .ev.t-reg").some((e) => /register: ?Lantern/.test(e.innerText))`), "a registration deadline is not labelled in the month")
    ok(await tab.run(`$$(".week-row .ev-name").some((n) => n.textContent.includes("Lantern CTF 2027"))`), "no names in the month")
    ok(await tab.run(`$(".day-panel .kal-summary").textContent.includes("competition")`), "the chosen day has no summary")
    await tab.run(`void $(".k-more").click()`)
    await tab.until(`$(".kal-pop .kal-line")`)
    await press("Escape")
    await tab.run(`void $(".kal-pop")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`)
    await tab.until(`!$(".kal-pop")`)

    await view("week")
    await pick("2026-12-25")
    ok(await tab.run(`$$(".hours-col .k-block.t-reg").some((e) => /register: ?Lantern/.test(e.innerText))`), "a registration deadline is not labelled in the week")
    await pick("2027-01-03")
    ok(await tab.run(`$$(".all-day .ev.t-wu").some((e) => /write-up( due)?: ?Lantern/.test(e.innerText))`), "a write-up deadline is not labelled in the week")
    await pick("2026-12-28")
    ok(apart(await boxesOf(".hours-col .k-block, .hours-col .k-stack")), "boxes cover each other in the week")
    // five hours look like five hours, however crowded
    ok(Math.abs((await tab.run(`byText(".hours-col .k-block", "Alpha CTF").getBoundingClientRect().height`) as number) - 228) < 2, "an overlapping event lost its length in the week")
    const hidden = Number(await tab.run(`$(".k-stack b").textContent.slice(1)`))
    ok(hidden >= 2, "a crowded hour is not grouped in the week")
    await tab.run(`void $(".k-stack").focus()`)
    await tab.run(`void $(".k-stack").click()`)
    await tab.until(`$(".kal-pop .kal-line")`)
    ok((await tab.run(`$$(".kal-pop .kal-line").length`)) === hidden, "the grouped list is not complete")
    await tab.run(`void $(".kal-pop").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`)
    ok(await tab.run(`!$(".kal-pop") && document.activeElement.classList.contains("k-stack")`), "escape did not come back to the group")
    await view("day")
    const boxes = await boxesOf(".k-block")
    ok(boxes.length >= 5, "the day does not show them all")
    ok(apart(boxes), "blocks cover each other in the day view")
    await pick("2026-12-30")
    ok(await tab.run(`!!$(".k-block.cut-bottom")`), "a session past midnight does not say it goes on")
    await pick("2026-12-31")
    ok(await tab.run(`!!$(".k-block.cut-top") || $$(".all-day .ev").some((e) => e.textContent.includes("night notes"))`), "the morning after misses it")
    await pick("2026-12-24")
    ok(await tab.run(`!!$(".now-line") && !!$(".now-time")`), "no line for now")

    // details of a session: the name google has, what is yours, and quick capture
    await view("agenda")
    await tab.run(`void $(".kal-agenda .kal-line.t-practice").click()`)
    await tab.until(`$(".kal-pop")`)
    ok(await tab.run(`$(".kal-pop").textContent.includes("[Practice] web night") && $(".kal-pop").textContent.includes("read only")`), "the original title or the read only note is missing")
    await set("remind me before it starts", "1440")
    await tab.until(`byText(".notice", "you will be reminded")`)
    await tab.run(`void $(".kal-pop .kal-capture").click()`)
    await tab.until(`location.hash === "#/capture" && $("#c-kind input, .capture")`)
    ok(await tab.run(`$$(".capture input[type=radio]").some((i) => i.checked && i.value === "practice")`), "a practice session should capture as practice")

    // a competition: the event is filled in, the kind is not chosen for you
    await open(tab, "calendar/upcoming", ".kal")
    await tab.run(`void byText(".kal-line.t-comp", "Alpha CTF").click()`)
    await tab.until(`$(".kal-pop")`)
    await shot(tab, "upcoming-details")
    await tab.run(`void $(".kal-pop .kal-capture").click()`)
    await tab.until(`location.hash === "#/capture" && $(".capture")`)
    ok(!(await tab.run(`$$(".capture input[name=c-kind]").some((i) => i.checked)`)), "how it was solved was chosen for you")
    await tab.run(`void $(".capture input[value=competition]").click()`)
    await tab.until(`$$(".capture input").some((i) => i.value === "Alpha CTF")`)

    // another zone moves times, never days without a clock time. sunday can start the week
    await open(tab, "calendar/upcoming", ".kal")
    await view("agenda")
    const lantern = () => tab.run(`byText(".kal-line.t-comp", "Lantern CTF 2027").querySelector(".kal-time").textContent`) as Promise<string>
    const here = await lantern()
    await zone("UTC")
    await tab.until(`byText(".cal-top", "UTC")`)
    ok((await lantern()) !== here, "the times did not move with the zone")
    ok(await tab.run(`$('.agenda-date[data-day="2027-01-03"]') !== null`), "a day without a clock time moved")
    await zone("site")
    await view("week")
    await tab.run(`void $('[aria-label="time zone and week"]').click()`)
    await set("a week starts on", "sunday")
    await tab.run(`void $(".kal-close").click()`)
    await tab.until(`new Date($(".head-day").dataset.day).getUTCDay() === 0`)
    await tab.run(`void $('[aria-label="time zone and week"]').click()`)
    await set("a week starts on", "monday")
    await tab.run(`void $(".kal-close").click()`)
    await tab.until(`new Date($(".head-day").dataset.day).getUTCDay() === 1`)

    // after a sync the new event is there, and the day, the filters and the scroll stayed
    await pick("2026-12-28")
    await tab.run(`void ($(".cal-filters").open = true)`)
    await set("source", "google")
    await tab.run(`void ($(".time-scroll").scrollTop = 120)`)
    feedEvents.push(ev("fresh", "Fresh Fig CTF", "20261229T050000Z", "20261229T080000Z"))
    // and one that is called off at google meanwhile
    feedEvents.find((e) => e.title === "Ghost CTF")!.more = ["STATUS:CANCELLED"]
    await tab.run(`void $("#google-sync").click()`)
    await tab.until(`$$(".ev-name").some((n) => n.textContent.includes("Fresh Fig CTF"))`)
    ok((await tab.run(`$(".kal-pick").value`)) === "2026-12-28", "the chosen day was lost")
    ok((await tab.run(`$('[aria-label="source"]').value`)) === "google", "the filter was lost")
    ok((await tab.run(`$(".time-scroll").scrollTop`)) === 120, "the scroll was lost")
    await tab.run(`void $(".cal-filters .clear").click()`)
    await pick("2026-12-29")
    ok(await tab.run(`$$(".ev.is-off .ev-name").some((n) => n.textContent.includes("Ghost CTF"))`), "a cancelled one does not look cancelled")
    // called off: no reminder to set, nothing counting down
    await tab.run(`void byText(".ev.is-off", "Ghost CTF").click()`)
    await tab.until(`$(".kal-pop")`)
    ok(await tab.run(`$(".kal-pop").textContent.includes("no reminder and no countdown") && !$('.kal-pop [aria-label^="remind me"]') && !$(".kal-pop .soon")`), "a cancelled one still offers a reminder or counts down")
    await tab.run(`void byText(".kal-pop .kal-links a", "competition details").click()`)
    await tab.until(`byText("#main .comp-name", "Ghost CTF")`)
    ok(!/ · in \d/.test(await tab.run(`$("#main").textContent`) as string), "its page still counts down")

    // what is planned is never counted as done
    await open(tab, "calendar", ".kal")
    await view("year")
    await pick("2026-12-24")
    ok(await pressed("show completed"), "activity should start with what is completed")
    const counted = () => tab.run(`$(".year-stats").textContent.replace(/\\. scheduled.*/, "")`) as Promise<string>
    const done = await counted()
    ok(/^\d+ active days? · \d+ solves? · \d+ competitions? played · \d+ write-ups?$/.test(done), `no summary of the year: ${done}`)
    ok(await tab.run(`(() => { const [all, heat, day] = [$(".year-view"), $(".cal-year-box"), $(".year-view .day-panel")].map((e) => e.getBoundingClientRect()); return heat.width > all.width - 2 && day.top >= heat.bottom })()`), "the year is not full width with the day below")
    await tab.run(`void $('[aria-label="show both"]').click()`)
    await tab.until(`$$(".cell[data-plan]").length > 0`)
    ok((await counted()) === done, "something planned was counted")
    await shot(tab, "activity-year-both")
    await tab.run(`void $('[aria-label="show scheduled"]').click()`)
    ok(await tab.run(`$$(".cal-year .cell[data-level]:not([data-level='0'])").length === 0 && $$(".cell[data-plan]").length > 0 && $(".year-stats").textContent.includes("not counted") && !$(".year-view .day-total")`), "looking at plans still shows what was done")
    await tab.run(`void $('[aria-label="show completed"]').click()`)
    ok(await tab.run(`$$(".cell[data-plan]").length === 0`), "plans are on a year of completed things")
    // the calendar's own filters count too
    await tab.run(`void ($(".cal-filters").open = true)`)
    await set("source", "google")
    ok((await counted()).startsWith("0 active days"), "the summary ignores the source filter")
    await tab.run(`void $(".cal-filters .clear").click()`)
    ok((await counted()) === done, "clearing did not bring the summary back")

    await open(tab, "", ".coming li")
    ok(await tab.run(`$(".coming").textContent.includes("web night") && $(".coming").textContent.includes("practice")`), "home does not say the next session")
    await shot(tab, "home-sessions")

    // every view, at five widths, in both themes
    await open(tab, "calendar/upcoming", ".kal")
    await pick("2026-12-28")
    await tab.run(`void ($(".cal-filters").open = false)`)
    for (const theme of ["dark", "light"]) {
      await tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
      for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1366, 768], [1920, 1080]]) {
        await tab.size(width, height)
        for (const name of ["year", "month", "week", "day", "agenda"]) {
          await view(name)
          await Bun.sleep(80)
          const wide = await tab.run("document.documentElement.scrollWidth - innerWidth")
          ok(wide <= 0, `${name} is ${wide}px too wide at ${width}px, ${theme}`)
          await tab.run(`void scrollTo(0, 0)`)
          await shot(tab, `${name}-${width}-${theme}`)
          await tab.run(`void $(".cal-top").scrollIntoView()`)
          await shot(tab, `at-${name}-${width}-${theme}`)
          if (theme === "dark" && width <= 1366) {
            const under = await covered()
            ok(!under.length, `${name} at ${width}px: ${under.join("; ")}`)
          }
        }
        if (width === 390) {
          await view("week")
          ok(await tab.run(`(() => { const [h, s] = [$(".head-day"), $(".time-scroll")]; const n = (s.clientWidth - 40) / h.offsetWidth; return n > 2.8 && n < 3.2 && s.scrollWidth > s.clientWidth })()`), "the phone week is not three days you can swipe")
          await view("month")
          ok(await tab.run(`$$(".dots i").length > 0 && getComputedStyle($(".week-row > .ev")).display === "none"`), "the phone month should show dots and a list")
          await view("agenda")
          await tab.run(`void $(".kal-agenda .kal-line").click()`)
          await tab.until(`$(".kal-pop")`)
          ok(await tab.run(`(() => { const r = $(".kal-pop").getBoundingClientRect(); return r.left === 0 && Math.abs(r.bottom - innerHeight) < 2 })()`), "the details are not a sheet on a phone")
          await shot(tab, `sheet-390-${theme}`)
          await tab.run(`void $(".kal-close").click()`)
        }
      }
    }
    await tab.run(`void delete document.documentElement.dataset.theme`)
    await tab.size(1366, 768)
    ok(!tab.problems.length, tab.problems.join("\n"))

    // a studio with nothing in it says so
    const empty = await signIn(seventh.link)
    await open(empty, "calendar/upcoming", ".kal")
    ok(await empty.run(`$(".cal-view").textContent.includes("nothing here")`), "an empty agenda says nothing")
    for (const name of ["month", "week", "day", "year"]) {
      await empty.run(`void $('[aria-label="${name} view"]').click()`)
      await empty.until(`$(".cal-view").dataset.view === "${name}" && !$(".cal-view .ev")`)
    }
    ok(!empty.problems.length, empty.problems.join("\n"))
  }],

  ["calendar: log, look at it, save, undo, and a tab that is behind", async () => {
    const [tab, late] = [await openYear(), await openYear()]
    await open(late, "calendar/2026-12-21", ".day-panel")
    await open(tab, "calendar/2026-12-21", ".day-panel")
    const log = async (t: Tab, name: string) => {
      await t.click(".day-panel .btn", "log something on this day")
      await t.type("#l-names", name)
    }
    await log(tab, "night train")
    await tab.run(`void (() => { const s = $("#l-source"); s.value = "cryptohack"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await yes(tab)
    await tab.until(`byText("dialog .field-error[role=alert]", "already there") && !$("dialog .confirm").hidden`)
    await shot(tab, "calendar-form")
    await tab.type("#l-names", "Browser One")
    await yes(tab)
    await tab.until(`byText("dialog .save-preview", "0 → 1")`)
    ok(!(await tab.run(`$("dialog .totals")`)), "totals that do not move are shown")
    ok(!logged().some((e) => e.title === "Browser One"), "it was saved before the yes")
    await shot(tab, "calendar-review")
    await yes(tab)
    await tab.until(`byText(".notice", "logged.") && byText(".day-panel", "Browser One")`)
    ok(logged().some((e) => e.title === "Browser One" && e.day === "2026-12-21"), "it was not written")
    await log(late, "Too Late")
    await yes(late)
    await late.until(`byText("dialog .field-error[role=alert]", "another tab")`)
    await late.click("dialog .btn", "cancel")
    await tab.click(".notice button", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone")`)
    ok(!logged().some((e) => e.title === "Browser One"), "undo left it there")

    await open(tab, "calendar/look", ".looks")
    await shot(tab, "calendar-look")
    await phone(tab, "calendar-look")
    const before = await tab.run(`$$(".looks > li").length`)
    await tab.run(`void byText(".looks > li", "Low Tide” is there").querySelector(".menu summary").click()`)
    await tab.until(`$(".menu[open]")`)
    await shot(tab, "calendar-look-menu")
    await tab.run(`void $(".menu[open]").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }))`)
    ok((await tab.run("document.activeElement.textContent")) === "it's fine, leave it", "arrow up should reach the last action")
    await tab.run(`void document.activeElement.click()`)
    await tab.until(`byText("summary", "left as they are · 1")`)
    await tab.click(".notice button", "undo")
    await yes(tab)
    await tab.until(`!byText("summary", "left as they are") && $$(".looks > li").length === ${before}`)
    await open(tab, "calendar/undated", ".names")
    await shot(tab, "calendar-undated")
    await phone(tab, "calendar-undated")

    // days for several at once, in the platform's own page
    await tab.click(".cal section a.end", "add days there")
    await tab.until(`$("table.solves") && $('[aria-label="show"]').value === "undated"`)
    ok((await tab.run(`$$("table.solves tbody tr").length`)) === 6, "only the ones without a date should be listed")
    for (const n of [1, 2, 3]) await tab.run(`void $('[aria-label="select Undated Pico ${n}"]').click()`)
    await tab.type('[aria-label="set the solved date"]', "11/12/2026")
    await tab.until(`byText("dialog .save-preview", "never matched to these names")`)
    await shot(tab, "calendar-undated-dates")
    await yes(tab)
    await tab.until(`byText(".notice", "date changed.") && $$("table.solves tbody tr").length === 3`)
    await tab.click(".notice button", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone") && $$("table.solves tbody tr").length === 6`)
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["media: find, sort, both views, a missing picture, and the list is as you left it", async () => {
    const tab = await openShelf()
    await open(tab, "media", ".media-grid")
    const shown = () => tab.run(`$$(".media-item b").map((b) => b.textContent).join(" ")`)
    const pictures = () => tab.until(`$$(".shot").length && $$(".shot").every((s) => s.querySelector("img")?.complete)`)
    ok((await tab.run(`$$(".media-item").length`)) === 8, "eight images should be there")
    await pictures()
    await shot(tab, "media-grid")
    await tab.run(`void (document.documentElement.dataset.theme = "light")`)
    await shot(tab, "media-grid-light")
    await tab.run(`void (document.documentElement.dataset.theme = "dark")`)
    await phone(tab, "media-grid")
    await tab.type("#media-search", "beta own")
    await tab.until(`$$(".media-item").length === 1`)
    ok((await shown()) === "own.png", "searching a write-up and a name should find one")
    await tab.run(`void (() => { const s = $("#media-search"); s.value = ""; s.dispatchEvent(new Event("input", { bubbles: true })) })()`)
    await tab.click(".kind-tabs button", "unused")
    ok((await shown()) === "desk-photo.jpg left-behind.png login-copy.png notes-only.png", `unused should be four: ${await shown()}`)
    await tab.click(".tool", "list")
    await tab.until(`$(".media-list")`)
    await tab.run(`void $('[aria-label="select login-copy.png"]').click()`)
    await tab.click(".media-item a", "login-copy.png")
    await tab.until(`$(".media-one .zoom-frame img")`)
    await tab.click(".back", "← media")
    await tab.until(`$(".media-list")`)
    ok((await tab.run(`$$(".media-item").length`)) === 4 && (await tab.run(`$(".batch b").textContent`)) === "1 selected", "filter and selection should still be there")
    await tab.click(".kind-tabs button", "all")
    await pictures()
    await shot(tab, "media-list")
    await phone(tab, "media-list")
    await tab.click(".tool", "grid")
    await tab.click(".batch button", "clear")
    await tab.click(".kind-tabs button", "missing")
    await tab.until(`byText(".missing li", "gone.png")`)
    await shot(tab, "media-missing")
    await tab.click(".missing .btn", "choose a picture")
    await yes(tab)
    await tab.until(`byText("dialog .changes", "./assets/own.png")`)
    ok(words("drafts/demo-ctf/beta/index.md").includes("./assets/gone.png"), "it was saved before the yes")
    await yes(tab)
    await tab.until(`byText(".notice", "fixed.")`)
    await tab.click(".notice button", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone") && byText(".missing li", "gone.png")`)
    await tab.click(".kind-tabs button", "all")
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["media: paste a screenshot into a draft, name it, redact a secret, describe it, insert", async () => {
    const tab = await openShelf()
    // pasting goes straight in by default. here every picture is looked at first
    await tab.run(`void localStorage.setItem("studio-editor", JSON.stringify({ askPictures: true }))`)
    await open(tab, "edit/demo-ctf/alpha", ".pane-edit .cm-content")
    const picture = (await terminal(SECRET)).toString("base64")
    const paste = (target: string) => tab.run(`void (async () => { const bytes = Uint8Array.from(atob("${picture}"), (c) => c.charCodeAt(0)); const d = new DataTransfer(); d.items.add(new File([bytes], "image.png", { type: "image/png" })); (${target}).dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })) })()`)
    await paste(`$(".pane-edit .cm-content")`)
    await tab.until(`$("#img-alt") && $(".import-card .preview").naturalWidth`)
    ok((await tab.run(`$("#img-name").value`)) === "", "a pasted picture has no name of its own")
    await tab.type("#img-alt", "The session cookie & admin page")
    await tab.until(`$("#img-name").value === "the-session-cookie-admin-page"`)
    await tab.click("#img-edit")
    await tab.until(`$(".draw-sheet > img")?.naturalWidth && $(".draw-sheet").offsetWidth > 100`)
    await tab.drag(".draw-sheet", [0.19, 0.2], [0.75, 0.26])
    await tab.until(`$$(".box.redact").length === 1`)
    await shot(tab, "media-redact")
    await tab.run(`void $(".box.redact").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }))`)
    await phone(tab, "media-redact")
    await tab.run(`void [...document.querySelectorAll("dialog")].at(-1).querySelector("button[type=submit]").click()`)
    // only the result, until the original is asked for: someone may be watching the screen
    await tab.until(`$("dialog img[alt='the result']")?.naturalWidth`)
    ok(await tab.run(`!$(".both") && !$$("dialog img").some((i) => i.alt === "before") && !$(".draw-sheet")`), "the original is on the screen without asking")
    await shot(tab, "media-result")
    await tab.run(`void [...document.querySelectorAll("dialog")].at(-1).querySelector(".view-foot .back").click()`)
    await tab.until(`$(".both img")?.naturalWidth && $(".slide input")`)
    await shot(tab, "media-compare")
    await tab.click("dialog .back", "hide the original")
    await tab.until(`!$(".both") && $("dialog img[alt='the result']")`)
    await tab.run(`void [...document.querySelectorAll("dialog")].at(-1).querySelector("button[type=submit]").click()`)
    await tab.until(`document.querySelectorAll("dialog").length === 1`)
    await Bun.sleep(300)
    await shot(tab, "media-insert")
    await phone(tab, "media-insert")
    const file = `${ALPHA}/assets/the-session-cookie-admin-page.png`
    ok(!existsSync(join(shelf, file)), "the picture was written before the yes")
    await yes(tab)
    await status(tab, "saved")
    await tab.until(`!$("dialog") && $(".pane-edit .cm-content").textContent.includes("the-session-cookie-admin-page.png")`)
    for (let n = 0; n < 60 && !words(`${ALPHA}/index.md`).includes("the-session-cookie"); n++) await Bun.sleep(100)
    ok(words(`${ALPHA}/index.md`).includes("![The session cookie \\& admin page](./assets/the-session-cookie-admin-page.png)"), "the line in the text is not right")
    // the pixels themselves, in the file that was written
    const { data, info } = await sharp(join(shelf, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let left = 0
    for (let y = Math.ceil(info.height * 0.205); y < info.height * 0.255; y++) for (let x = Math.ceil(info.width * 0.195); x < info.width * 0.745; x++) left += data[(y * info.width + x) * 3]
    ok(left === 0, "something of the redacted part is still in the file")
    const original = Buffer.from(picture, "base64")
    const everywhere = [...new Bun.Glob("**/*").scanSync({ cwd: shelf, dot: true })].filter((p) => readFileSync(join(shelf, p)).equals(original))
    ok(!everywhere.length, `the picture before redacting was written to ${everywhere}`)

    // the same picture again is noticed, and used instead of a copy
    await paste(`$(".pane-edit .cm-content")`)
    await tab.until(`$("#img-alt")`)
    await tab.click("dialog .btn", "cancel")
    await tab.until(`!$("dialog")`)
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["media: one image. alt text, rename, replace, metadata, insert, delete, undo", async () => {
    const tab = await openShelf()
    const before = words(`${ALPHA}/index.md`)
    await open(tab, `media/${ALPHA}/assets/login-page.png`, ".media-one .zoom-frame img")
    await Bun.sleep(200)
    await shot(tab, "media-image")
    await tab.run(`void (document.documentElement.dataset.theme = "light")`)
    await shot(tab, "media-image-light")
    await tab.run(`void (document.documentElement.dataset.theme = "dark")`)
    await phone(tab, "media-image")
    const wide = () => tab.run(`$(".zoom-frame img").offsetWidth`)
    // back from the phone size, the picture takes a moment to fill the page again
    await tab.until(`$(".zoom-frame img")?.offsetWidth > 500`)
    const fit = await wide()
    await tab.run(`void $(".zoom-frame").dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }))`)
    ok((await wide()) > fit, "plus should bring it closer")
    await tab.run(`void $(".zoom-frame").dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }))`)
    ok((await wide()) === (await tab.run(`$(".zoom-frame img").naturalWidth`)), "1 should show it at 100%")
    await tab.click(".zoom-tools .tool", "fit")
    ok((await wide()) === fit, `fit should fit it again: ${await wide()} and not ${fit}`)
    await tab.click(".zoom-tools .tool", "100%")
    await tab.run(`void $(".zoom-frame").dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }))`)

    await tab.run(`void (() => { const i = $$(".use-alt input")[1]; i.value = "the same page, later"; i.dispatchEvent(new Event("input", { bubbles: true })) })()`)
    await tab.click(".use-alt .btn:not([hidden])", "save")
    await tab.until(`byText(".notice", "alt text saved")`)
    ok(words(`${ALPHA}/index.md`) === before.replace("![](./assets/login-page.png", "![the same page, later](./assets/login-page.png"), "more than the alt text changed")

    const more = async (name: string) => { await tab.run(`void $(".media-one .menu summary").click()`); await tab.click(".menu-items button", name) }
    await more("rename")
    await tab.type("#new-name", "burp-request")
    await yes(tab)
    await tab.until(`byText("dialog .field-error", "is free")`)
    await tab.type("#new-name", "shop-login")
    await yes(tab)
    await tab.until(`byText("dialog .changes", "./assets/shop-login.png")`)
    await shot(tab, "media-rename")
    await yes(tab)
    await tab.until(`byText(".notice", "renamed.") && $(".media-one h1").textContent === "shop-login.png"`)
    ok(!words(`${ALPHA}/index.md`).includes("(./assets/login-page.png \"") && words(`${ALPHA}/index.md`).includes("![never a picture](./assets/login-page.png)"), "the references are not right")
    ok((await tab.run("location.hash")).endsWith("shop-login.png"), "the address should follow the name")
    await tab.click(".notice button", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone")`)
    ok(words(`${ALPHA}/index.md`).includes("(./assets/login-page.png") && !words(`${ALPHA}/index.md`).includes("shop-login.png"), "undo did not give the old name back")
    ok(existsSync(join(shelf, `${ALPHA}/assets/login-page.png`)) && !existsSync(join(shelf, `${ALPHA}/assets/shop-login.png`)), "undo did not move the file back")

    await open(tab, `media/${ALPHA}/assets/desk-photo.jpg`, ".media-one .zoom-frame img")
    ok(await tab.run(`byText(".day-facts dd", "a location") !== undefined`), "the location should be named")
    await shot(tab, "media-metadata")
    await more("take metadata out")
    await tab.until(`$(".draw-more input")?.checked`)
    await yes(tab)
    await tab.until(`$("dialog img[alt='the result']")?.naturalWidth && !$(".both")`)
    await yes(tab)
    await tab.until(`byText("dialog .changes", "desk-photo.jpg gets new contents")`)
    await yes(tab)
    await tab.until(`byText(".notice", "replaced.") && byText(".day-facts dd", "none found")`)
    ok(!readFileSync(join(shelf, `${ALPHA}/assets/desk-photo.jpg`)).includes("Demo Phones"), "the phone is still in the file")

    // into another write-up: it gets its own copy, and the line is put in
    await tab.click(".media-one .btn.solid", "insert")
    await tab.until(`$("#img-doc")`)
    await tab.run(`void (() => { const s = $("#img-doc"); s.value = "demo-ctf/beta"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.type("#img-alt", "my desk")
    await tab.until(`byText("dialog .says", "next to “Alpha”")`)
    await shot(tab, "media-insert-other")
    await yes(tab)
    await tab.until(`$(".pane-edit .cm-content")?.textContent.includes("![my desk](./assets/desk-photo.jpg)")`)
    await status(tab, "saved")
    ok(existsSync(join(shelf, "drafts/demo-ctf/beta/assets/desk-photo.jpg")), "beta has no copy of its own")

    await open(tab, "media", ".media-grid")
    await tab.click(".kind-tabs button", "all")
    for (const name of ["login-copy.png", "notes-only.png"]) await tab.run(`void $('[aria-label="select ${name}"]').click()`)
    await tab.click("#bulk-delete")
    await tab.until(`byText("dialog .says.error", "may be used after all")`)
    await yes(tab)
    await tab.until(`byText("dialog .field-error", "look at the notes")`)
    await shot(tab, "media-delete")
    await tab.run(`void $("dialog .confirm input").click()`)
    await tab.until(`!$("dialog .says.error") && $("dialog .says.warning")`)
    await yes(tab)
    await tab.until(`byText(".notice", "deleted 2 images")`)
    ok(!existsSync(join(shelf, `${ALPHA}/assets/login-copy.png`)), "it is still there")
    await tab.click(".notice button", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone") && byText(".media-item b", "login-copy.png")`)

    await tab.click(".kind-tabs button", "draft")
    await tab.run(`void $(".batch .menu summary")?.click()`)
    await tab.run(`void $('[aria-label="select burp-request.png"]').click()`)
    await tab.run(`void $(".batch .menu summary").click()`)
    await tab.click(".batch .menu-items button", "smaller")
    await tab.until(`byText("dialog .changes", "burp-request.webp")`)
    await shot(tab, "media-smaller")
    await tab.click("dialog .btn", "cancel")
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["media: a tab that is behind is told, and a published article waits in its working copy", async () => {
    const [tab, late] = [await openShelf(), await openShelf()]
    const live = "src/content/writeups/demo-ctf/live/assets/curve.png"
    const public_ = readFileSync(join(shelf, live))
    for (const t of [tab, late]) await open(t, `media/${ALPHA}/assets/burp-request.png`, ".media-one .zoom-frame img")
    for (const t of [tab, late]) {
      await t.run(`void $(".media-one .menu summary").click()`)
      await t.click(".menu-items button", "rename")
      await t.type("#new-name", "request")
      await yes(t)
      await t.until(`$("dialog .changes")`)
    }
    await yes(tab)
    await tab.until(`byText(".notice", "renamed.")`)
    await yes(late)
    await late.until(`$("dialog .field-error").textContent.length > 5`)
    await open(tab, `media/${live}`, ".media-one .zoom-frame img")
    await tab.run(`void $(".media-one .menu summary").click()`)
    await tab.click(".menu-items button", "rename")
    await tab.type("#new-name", "elliptic-curve")
    await yes(tab)
    await tab.until(`byText("dialog .says.info", "working copy")`)
    await shot(tab, "media-published")
    await yes(tab)
    await tab.until(`byText(".notice", "renamed.")`)
    ok(readFileSync(join(shelf, live)).equals(public_) && words("src/content/writeups/demo-ctf/live/index.md").includes("curve.png"), "the public files should not have moved")
    ok(existsSync(join(shelf, "drafts/_working/demo-ctf/live/assets/elliptic-curve.png")), "the next version is not there")
    ok(![...tab.problems, ...late.problems].length, [...tab.problems, ...late.problems].join("\n"))
  }],

  ["settings: every section, saved once, kept after a reload, and nothing leaves unsaved without asking", async () => {
    const tab = await openDesk()
    const html = "document.documentElement.dataset"
    for (const [section, ready] of [["", "#startup, .set select"], ["/connections", ".connection"], ["/editor", ".type-sample"], ["/privacy", ".open-list"], ["/backup", ".facts-list"], ["/about", ".facts-list"]]) {
      await open(tab, `settings${section}`, `.settings ${ready}`)
      const name = `settings${section.replace("/", "-") || "-general"}`
      await tab.run(`void (${html}.theme = "dark")`)
      await tab.until(`document.fonts.status === "loaded"`)
      await shot(tab, name)
      await tab.run(`void (${html}.theme = "light")`)
      await Bun.sleep(320)
      await shot(tab, `${name}-light`)
      await tab.run(`void (${html}.theme = "dark")`)
      await phone(tab, name)
      ok(await tab.run(`$$(".settings :is(input:not([type=file]), select, textarea)").every((e) => e.labels?.length || e.ariaLabel)`), `a field without a name in ${name}`)
    }
    await open(tab, "settings", ".settings form")
    ok(await tab.run(`byText(".save-bar .btn", "save").disabled && !$("[data-dirty]")`), "nothing changed yet")
    const choose = (label: string, value: string) => tab.run(`void (() => { const s = document.getElementById(byText(".settings label", ${JSON.stringify(label)}).htmlFor); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await choose("a week starts on", "monday")
    await choose("dates", "iso")
    await choose("the calendar opens as", "month")
    await tab.until(`byText(".save-bar[data-dirty]", "2 unsaved changes") || byText(".save-bar[data-dirty]", "3 unsaved changes")`)
    ok((await tab.run(`$$("[data-changed]").length`)) === 3, "the changed lines are not marked")
    await shot(tab, "settings-unsaved")
    // leaving asks. staying keeps what you chose
    await tab.run(`void (location.hash = "#/media")`)
    await tab.until(`byText("dialog h2", "leave without saving?")`)
    await tab.click("dialog .btn", "cancel")
    await tab.until(`location.hash === "#/settings" && $("[data-dirty]")`)
    await tab.click(".save-bar .btn", "save")
    await tab.until(`byText(".notice", "saved.") && !$("[data-dirty]")`)
    ok(JSON.parse(readFileSync(join(den, ".studio/settings.json"), "utf8")).general.weekStart === "monday", "it was not written")
    await tab.reload()
    await tab.until(`byText(".save-bar", "everything is saved")`)
    await open(tab, "calendar", ".cal-month")
    ok((await tab.run(`$(".cal-month .month-name").textContent`)) === "mon", "the week should start on monday")
    ok(/^\d{4}-\d\d-\d\d/.test(await tab.run(`$("#day-title").textContent`)), "the date should look as chosen")
    ok(await tab.run(`!/ on/.test($(".filter-count")?.textContent ?? "")`), "a setting ended up as a filter")
    await shot(tab, "settings-calendar-monday")
    // the way back
    await open(tab, "settings", ".settings form")
    await tab.click(".save-bar .back", "use the defaults")
    await tab.until(`byText(".notice", "back to the defaults")`)
    await tab.click(".notice .back", "undo")
    await tab.until(`byText(".notice", "undone")`)
    await tab.click(".save-bar .back", "use the defaults")
    await tab.until(`byText(".notice", "back to the defaults")`)
    // less motion counts in the page and for the cat
    await choose("motion", "reduce")
    ok(await tab.run(`matchMedia("(prefers-reduced-motion: reduce)").matches && getComputedStyle($(".nav")).animationDuration !== "1s"`), "less motion is not heard")
    await choose("motion", "")
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["settings: the time zone solves are counted in is reviewed first, and can be undone", async () => {
    const tab = await openDesk()
    await open(tab, "settings", ".settings form")
    const before = readFileSync(join(den, "data/activity/manual.json"), "utf8")
    await tab.run(`void (() => { const s = $('select[aria-label^="time zone solves"]'); s.value = "Asia/Jakarta"; s.dispatchEvent(new Event("change")) })()`)
    await tab.click(".set .btn", "see what changes")
    await tab.until(`byText("dialog", "keep that day")`)
    ok(!existsSync(join(den, "data/site.json")), "it was written before the yes")
    await shot(tab, "settings-zone")
    await phone(tab, "settings-zone")
    await yes(tab)
    await tab.until(`byText(".notice", "Asia/Jakarta now")`)
    ok(readFileSync(join(den, "data/activity/manual.json"), "utf8") === before, "a record changed")
    await tab.click(".notice .back", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone")`)
    ok(!existsSync(join(den, "data/site.json")), "undo did not take the file away")
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["settings: another username is asked about, a test saves nothing, and daily numbers are looked at first", async () => {
    const tab = await openDesk()
    const accounts = () => JSON.parse(readFileSync(join(den, "data/activity/private/accounts.json"), "utf8"))
    await open(tab, "settings/connections", ".connection")
    await tab.click('[data-platform="cryptohack"] .btn', "change or test")
    await tab.click("dialog .btn", "test it")
    await tab.until(`byText("dialog .hint", "no solves were saved")`)
    await tab.type("#c-username", "other-player")
    await tab.until(`!$(".owner").hidden`)
    await yes(tab)
    await tab.until(`byText("dialog .field-error", "whose solves")`)
    await shot(tab, "settings-account")
    await phone(tab, "settings-account")
    await tab.run(`void $('.owner input[value="other"]').click()`)
    await yes(tab)
    await tab.until(`byText("dialog .says.warning", "belong to the other account")`)
    await shot(tab, "settings-account-review")
    await yes(tab)
    await tab.until(`byText('[data-platform="cryptohack"]', "account mismatch")`)
    ok(accounts().cryptohack.username === "other-player" && !accounts().cryptohack.enabled, "the accounts were not kept apart")
    await tab.click(".notice .back", "undo")
    await yes(tab)
    await tab.until(`byText('[data-platform="cryptohack"]', "verified") && byText(".notice", "undone")`)
    ok(accounts().cryptohack.username === "dummy-player", "undo did not bring the username back")

    writeFileSync(join(base, "daily.json"), JSON.stringify({ "2026-02-10": 8, "2026-02-11": 2, "2026-03-10": 1 }))
    await tab.upload('.settings input[type="file"]', join(base, "daily.json"))
    await tab.until(`byText("dialog .changes", "2026-02-11: 2 solves")`)
    ok(await tab.run(`!!byText("dialog .says.warning", "lower number")`), "the lower day is not said")
    await shot(tab, "settings-picoctf")
    await yes(tab)
    await tab.until(`byText(".notice", "daily numbers saved")`)
    await tab.click(".notice .back", "undo")
    await yes(tab)
    await tab.until(`byText(".notice", "undone")`)
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["settings: the editor and new pictures do what you chose, and a second tab is told", async () => {
    const [tab, late] = [await openDesk(), await openDesk()]
    const field = (label: string) => `document.getElementById(byText(".settings label", ${JSON.stringify(label)}).htmlFor)`
    for (const t of [tab, late]) await open(t, "settings/editor", ".type-sample")
    const number = (t: Tab, label: string, value: string) => t.run(`void (() => { const e = ${field(label)}; e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })) })()`)
    await number(tab, "text size", "18")
    for (const label of ["check spelling", "wrap long lines", "ask when alt text"]) await tab.run(`void ${field(label)}.click()`)
    await tab.run(`void (() => { const e = ${field("opens in")}; e.value = "write"; e.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    const forms = `$$(".settings form")`
    await tab.run(`void ${forms}[0].requestSubmit()`)
    await tab.until(`byText(".notice", "saved.")`)
    ok(await tab.run(`${field("ask when alt text")}.checked && $$("[data-changed]").length === 1`), "saving one section dropped what was not saved in the other")
    await tab.run(`void (() => { const e = ${field("format")}; e.value = "webp"; e.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.run(`void ${forms}[1].requestSubmit()`)
    await tab.until(`byText(".notice", "saved.") && !$("[data-dirty]")`)
    await number(late, "line height", "2")
    await late.run(`void ${forms}[0].requestSubmit()`)
    await late.until(`byText(".notice.problem", "another tab") && $("[data-dirty]")`)
    ok(await late.run(`${field("text size")}.value === "18" && ${field("line height")}.value === "2"`), "the second tab should show both")
    await shot(late, "settings-conflict")
    await late.run(`void ${forms}[0].requestSubmit()`)
    await late.until(`byText(".notice", "saved.") && !$("[data-dirty]")`)
    ok(JSON.parse(readFileSync(join(den, ".studio/settings.json"), "utf8")).editor.fontSize === 18, "the first tab's choice was lost")

    await tab.reload()
    await tab.until(`$(".type-sample")`)
    await tab.run(`void localStorage.setItem("studio-editor", JSON.stringify({ askPictures: true }))`)
    await open(tab, "edit/loose-notes/quiet-draft", ".pane-edit .cm-content")
    const look = await tab.run(`(() => { const c = $(".pane-edit .cm-content"), s = getComputedStyle($(".pane-edit .cm-scroller")); return { size: s.fontSize, height: s.lineHeight, spell: c.getAttribute("spellcheck"), wrap: c.classList.contains("cm-lineWrapping"), mode: $(".editor").dataset.mode } })()`)
    ok(JSON.stringify(look) === JSON.stringify({ size: "18px", height: "36px", spell: "true", wrap: false, mode: "write" }), `the editor looks like ${JSON.stringify(look)}`)
    const picture = (await terminal(["$ a made-up screen"])).toString("base64")
    await tab.run(`void (async () => { const bytes = Uint8Array.from(atob("${picture}"), (c) => c.charCodeAt(0)); const d = new DataTransfer(); d.items.add(new File([bytes], "image.png", { type: "image/png" })); $(".pane-edit .cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })) })()`)
    await tab.until(`byText(".import-card .made", "made webp")`)
    await yes(tab)
    await tab.until(`byText("dialog .field-error", "no alt text")`)
    await shot(tab, "settings-import")
    await tab.click("dialog .btn", "cancel")
    // and without asking: straight in, your format still applied, alt text written afterwards
    await tab.run(`void localStorage.removeItem("studio-editor")`)
    await tab.reload()
    await open(tab, "edit/loose-notes/quiet-draft", ".pane-edit .cm-content")
    await tab.run(`void (async () => { const bytes = Uint8Array.from(atob("${picture}"), (c) => c.charCodeAt(0)); const d = new DataTransfer(); d.items.add(new File([bytes], "image.png", { type: "image/png" })); $(".pane-edit .cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })) })()`)
    await tab.until(`$(".context-bar input") && $(".pane-edit .cm-content").textContent.includes("./assets/quiet-draft-1.webp")`)
    ok(await tab.run(`!$("dialog[open]")`), "pasting should not ask anything")
    await open(tab, "settings/editor", ".type-sample")
    for (const n of [0, 1]) { await tab.run(`void ${forms}[${n}].querySelector(".back").click()`); await tab.until(`byText(".notice", "back to the defaults")`) }
    ok(![...tab.problems, ...late.problems].length, [...tab.problems, ...late.problems].join("\n"))
  }],

  ["settings: your checklist before publishing, and a lock when nobody is there", async () => {
    const tab = await openDesk()
    await open(tab, "settings/privacy", ".open-list")
    await tab.click(".lines .back", "names of teammates")
    await tab.click(".lines .back", "every screenshot")
    await tab.run(`void (() => { const e = document.getElementById(byText(".settings label", "lock when").htmlFor); e.value = "15"; e.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.click(".save-bar .btn", "save")
    await tab.until(`byText(".notice", "saved.")`)
    await open(tab, "review/loose-notes/quiet-draft", ".checklist")
    await tab.run(`void $$(".publish-bar > .confirm input").forEach((b) => b.click())`)
    ok(await tab.run(`$(".publish-bar .btn.solid").disabled`), "the checklist does not hold it back")
    await tab.run(`void $$(".checklist input").forEach((b) => b.click())`)
    ok(await tab.run(`!$(".publish-bar .btn.solid").disabled`), "everything is ticked")
    await shot(tab, "settings-checklist")
    await phone(tab, "settings-checklist")

    await open(tab, "edit/loose-notes/quiet-draft", ".pane-edit .cm-content")
    await write(tab, "LAST WORDS ")
    await tab.run(`void localStorage.setItem("studio-active", String(Date.now() - 16 * 60_000))`)
    await tab.run(`void window.dispatchEvent(new PointerEvent("pointermove"))`)
    await tab.until(`byText("#veil", "nothing happened for a while")`)
    ok(readFileSync(join(den, "drafts/loose-notes/quiet-draft/index.md"), "utf8").includes("LAST WORDS"), "the open text was not saved first")
    ok(await tab.run(`!sessionStorage.getItem("studio-session") && !$(".cm-content")`), "the session or the text is still there")
    await shot(tab, "settings-locked")
    await tab.goto(fourth.link())
    await tab.until(`!$("#veil") && $(".pane-edit .cm-content")`)
    // a new link is you being here: a window that comes forward while it signs in must not lock it again
    await tab.run(`void localStorage.setItem("studio-active", String(Date.now() - 16 * 60_000))`)
    await tab.run(`void (() => { const real = window.fetch; window.fetch = async (...a) => {
      if (String(a[0]).includes("/api/settings/start")) { window.fetch = real; document.dispatchEvent(new Event("visibilitychange")); await new Promise((r) => setTimeout(r, 500)) }
      return real(...a) } })()`)
    await tab.goto(fourth.link())
    await Bun.sleep(1500)
    ok(await tab.run(`!!sessionStorage.getItem("studio-session") && !$("#veil")`), "a fresh link was locked at once, on an old idle time")
    ok(!tab.problems.filter((p) => !p.includes("401")).length, tab.problems.join("\n"))
  }],

  ["settings: look at everything, take preferences along, and a damaged file", async () => {
    const tab = await openDesk()
    await open(tab, "settings/backup", ".facts-list")
    await tab.click(".settings .btn", "back up now")
    await tab.until(`byText(".notice", "backed up")`)
    await tab.click(".settings .btn", "look now")
    await tab.until(`byText(".findings", "newest backup")`)
    await shot(tab, "settings-looked")
    writeFileSync(join(base, "prefs.json"), JSON.stringify({ what: "rinverse studio preferences", version: 1, general: { clock: "12" }, editor: { fontSize: 900 } }))
    await tab.upload('.settings input[type="file"]', join(base, "prefs.json"))
    await tab.until(`byText("dialog .changes", "clock: 24  →  12") && byText("dialog", "editor.fontSize")`)
    await shot(tab, "settings-take-along")
    await yes(tab)
    await tab.until(`byText(".notice", "taken over")`)
    ok(/ [ap]m/.test(await tab.run(`$(".findings").previousSibling.textContent`)), "the clock should be the chosen one")
    writeFileSync(join(den, ".studio/settings.json"), "{ broken")
    await open(tab, "settings", ".settings form")
    await tab.until(`byText(".banner", "damaged")`)
    await shot(tab, "settings-damaged")
    await tab.click(".banner .btn", "version before")
    await tab.until(`byText(".notice", "kept as")`)
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],

  ["upcoming: watchlist, discover, the calendar, one competition, reminders, files and the dashboard", async () => {
    const tab = await openAhead()
    const html = "document.documentElement.dataset"
    const list = () => JSON.parse(readFileSync(join(ahead, "data/activity/private/upcoming.json"), "utf8")).events as { id: string; name: string; status: string; reminders?: unknown[]; competition?: string; start?: string; notes?: string }[]
    const one = (id: string) => list().find((e) => e.id === id)!
    const views = async (name: string) => {
      await tab.run(`void (${html}.theme = "dark")`)
      await tab.until(`document.fonts.status === "loaded"`)
      // tall, so the list under the reminders is in the picture too
      await tab.size(1366, 1300)
      await Bun.sleep(300)
      await shot(tab, `up-${name}`)
      await tab.run(`void (${html}.theme = "light")`)
      await Bun.sleep(320)
      await shot(tab, `up-${name}-light`)
      await tab.run(`void (${html}.theme = "dark")`)
      await phone(tab, `up-${name}`)
    }

    await tab.until(`$(".coming li")`)
    ok(await tab.run(`["live now", "next competition", "registration closes", "write-ups due", "schedule overlap"].every((t) => $(".coming").textContent.includes(t))`), "the dashboard does not say what is ahead")
    await views("dashboard")

    await open(tab, "calendar/upcoming/watchlist", ".comps .comp")
    ok(await tab.run(`$(".reminders") && $(".reminders").textContent.includes("missed")`), "no reminders, or nothing missed")
    await views("watchlist")
    // folded on a phone until you say otherwise, and your choice is kept
    await tab.size(390, 844)
    await open(tab, "calendar/upcoming/watchlist", ".reminders")
    ok(!(await tab.run(`$(".reminders").open`)), "the reminders should start folded on a phone")
    await tab.size(1366, 768)
    await open(tab, "calendar/upcoming/watchlist", ".reminders")
    await tab.click(".reminders summary")
    await open(tab, "calendar/upcoming/watchlist", ".reminders")
    ok(!(await tab.run(`$(".reminders").open`)), "folding was forgotten")
    await tab.click(".reminders summary")
    await tab.until(`$(".reminders").open`)
    ok(await tab.run(`!$(".reminders").textContent.includes("it ends 16 days ago") && $(".reminders").textContent.includes("it ended 16 days ago")`), "the grammar of what is over")
    ok(await tab.run(`$(".comps").textContent.includes("8 hours left")`), "a running one does not say how long it has left")
    await tab.click(".chips .toggle", "next weekend")
    await tab.until(`!$(".comps")?.textContent.includes("Lantern CTF")`)
    await tab.click(".chips .toggle", "next weekend")
    await tab.click(".chips .toggle", "this weekend")
    await tab.until(`$(".comps").textContent.includes("Paper Lock CTF") && !$(".comps").textContent.includes("Lantern CTF")`)
    await tab.click(".chips .toggle", "this weekend")
    await tab.until(`$(".comps").textContent.includes("Lantern CTF")`)
    await tab.click(".reminders .btn", "dismiss")
    await tab.until(`byText(".notice", "dismissed")`)

    await open(tab, "calendar/upcoming/discover", ".source")
    ok(!(await tab.run(`$(".comps")`)), "nothing may be asked before refresh")
    await tab.click(".source .btn", "refresh")
    await tab.until(`$$(".comps .comp").length === 3`)
    await tab.click('[aria-label="save Winter Byte Jam"]')
    await tab.until(`$('[aria-label="remove Winter Byte Jam"]')`)
    ok(list().length === 5, "it was not saved")
    await views("discover")
    await tab.click('[aria-label="remove Winter Byte Jam"]')
    await tab.until(`byText(".notice", "removed")`)
    ok(list().length === 4, "it was not removed")
    await tab.type('.up-filters [type="search"]', "cold")
    await tab.until(`$$(".comps .comp").length === 1`)
    await tab.type('.up-filters [type="search"]', "")
    await tab.until(`$$(".comps .comp").length === 3`)

    await open(tab, "calendar/upcoming", ".kal")
    ok(await tab.run(`$(".up-clashes").textContent.includes("overlaps for 14 hours with")`), "the overlap is not said")
    await views("calendar")

    await open(tab, "calendar/upcoming/e/next", ".up-facts")
    ok(await tab.run(`$(".banner").textContent.includes("ctftime says something else")`), "the news is not said")
    await views("event")
    await tab.click(".banner .btn", "look at it")
    await tab.until(`byText("dialog", "from ctftime")`)
    ok(await tab.run(`$$("dialog input[type=checkbox]").every((e) => !e.checked || !e.parentElement.textContent.includes("you changed this"))`), "what you typed was ticked for you")
    await tab.run(`void byText("dialog .confirm", "starts:").querySelector("input").click()`)
    await Bun.sleep(320); await shot(tab, "up-news")
    await yes(tab)
    await tab.until(`byText(".notice", "saved.") && !$(".banner")`)
    ok(one("next").start === "2026-12-26T03:00:00Z" && one("next").notes === "ask about the team first." && (one("next") as { organizer?: string }).organizer === "Demo Team", "the news was taken over wrongly")
    await tab.click(".reminder-rows .toggle", "6 hours")
    await tab.until(`byText(".toggle[aria-pressed=true]", "6 hours")`)
    await tab.run(`void (() => { const s = $('[aria-label="your status"]'); s.value = "registered"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
    await tab.until(`byText(".notice", "marked as registered")`)
    await tab.click(".notice .back", "undo")
    await tab.until(`byText(".notice", "undone")`)
    ok(one("next").status === "watching", "undo did not work")

    await tab.click("header .btn", "add a competition")
    await tab.until(`$("#u-name")`)
    await Bun.sleep(320); await shot(tab, "up-form")
    await tab.type("#u-name", "Quiet Orchard CTF")
    await tab.type("#u-start", "26/12/2026")
    await yes(tab)
    await tab.until(`byText("dialog", "add this competition?")`)
    await Bun.sleep(320); await shot(tab, "up-review")
    await yes(tab)
    await tab.until(`byText(".notice", "added to your watchlist")`)
    ok(list().some((e) => e.name === "Quiet Orchard CTF" && e.start === "2026-12-26"), "a day without a time should stay a day")

    await open(tab, "calendar/upcoming/watchlist", ".up-actions")
    await tab.upload('.up-actions input[type="file"]', join(base, "new.ics"))
    await tab.until(`byText("dialog .takes", "Fig Leaf CTF")`)
    await Bun.sleep(320); await shot(tab, "up-import")
    await yes(tab)
    await tab.until(`byText(".comps", "Fig Leaf CTF")`)
    await tab.click(".up-actions .btn", "export all")
    await tab.until(`byText("dialog", "one copy made now")`)
    await Bun.sleep(320); await shot(tab, "up-export")
    await tab.run(`void byText("dialog .btn", "cancel").click()`)
    // a question that opens while you are in another tab is fully there when you come back
    const elsewhere = await browser.tab()
    await elsewhere.goto("about:blank")
    await elsewhere.picture(join(base, "elsewhere.png"))
    await tab.click(".up-actions .btn", "export all")
    await tab.until(`$("dialog[open]")`)
    await tab.hover("dialog h2")
    await Bun.sleep(400)
    ok(await tab.run(`getComputedStyle($("dialog")).opacity`) === "1", "the question stayed faded")
    await tab.run(`void byText("dialog .btn", "cancel").click()`)

    await open(tab, "calendar/upcoming/e/past", ".up-facts")
    await tab.click("section .btn", "create a record")
    await tab.until(`byText("dialog", "Old Kettle CTF")`)
    await yes(tab)
    await tab.until(`byText("dialog", "link it to this one?")`)
    await yes(tab)
    await tab.until(`byText("section", "linked to")`)
    const records = JSON.parse(readFileSync(join(ahead, "data/activity/private/ctfd.json"), "utf8"))
    ok(records.length === 1 && records[0].solves.length === 0 && one("past").competition, "a record without solves, linked")
    ok(!existsSync(join(ahead, "data/activity/manual.json")), "activity was recorded")

    await open(tab, "calendar/upcoming/watchlist", ".comps .comp")
    ok(await tab.run(`$$("#main :is(input:not([type=file]), select, textarea)").every((e) => e.labels?.length || e.ariaLabel)`), "a field without a name")
    ok(await tab.run(`getComputedStyle($(".page.up .view")).animationName`) === "none" || await tab.run(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), "movement despite the system setting")
    await tab.run(`void (${html}.motion = "reduce")`)
    await open(tab, "calendar/upcoming/discover", ".source")
    ok(await tab.run(`getComputedStyle($(".page.up .view")).animationName`) === "none", "movement although you asked for less")
    ok(!tab.problems.length, tab.problems.join("\n"))
  }],
  ["statistics: five tabs, the radar, filters, drill-down, themes, a phone, and nothing at all", async () => {
    const tab = await signIn(sixth.link)
    const html = "document.documentElement.dataset"
    const figure = (label: string) => tab.run(`$$(".stats .figure").find((f) => f.querySelector("dt").textContent === ${JSON.stringify(label)})?.querySelector("dd").textContent`)
    const calm = async () => { await Bun.sleep(450) }
    const theme = async (name: string) => { await tab.run(`void (${html}.theme = ${JSON.stringify(name)})`); await tab.until(`document.fonts.status === "loaded"`) }
    /** the whole page in one picture */
    const whole = async (name: string, width = 1366) => {
      const height = await tab.run(`document.documentElement.scrollHeight`)
      await tab.size(width, Math.min(Math.max(height, 700), 3600))
      await calm()
      await shot(tab, name)
      await tab.size(width, width < 500 ? 844 : 768)
    }
    const fits = async (where: string) => ok(await tab.run("document.documentElement.scrollWidth - innerWidth") <= 0, `${where} is wider than the screen`)
    const period = (value: string) => tab.run(`void ($('[aria-label="period"]').value = ${JSON.stringify(value)}, $('[aria-label="period"]').dispatchEvent(new Event("change", { bubbles: true })))`)

    await open(tab, "statistics", ".stats .radar")
    await theme("dark")
    ok(await tab.run(`$$("#nav .nav").some((b) => b.title === "statistics" && b.getAttribute("aria-current") === "page" && b.querySelector("svg"))`), "no sidebar entry")
    ok(await figure("total solves") === "38", `total: ${await figure("total solves")}`)
    ok(await figure("competition") === "10" && await figure("competitions") === "2", "competition figures")
    ok(await tab.run(`$$(".radar .vertex").length === 5 && $$(".radar .vertex").every((v) => v.getAttribute("tabindex") === "0" && v.getAttribute("aria-label"))`), "the radar cannot be reached")
    ok(await tab.run(`$(".stats .outside").textContent.includes("general skills") && $(".stats .outside").textContent.includes("web")`), "what is left off the radar is not said")
    ok(await tab.run(`$$(".radar text").every((t) => { const a = t.getBoundingClientRect(), b = $(".radar").getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 })`), "a radar label is cut off")
    await whole("st-overview")

    await tab.hover(`.radar .vertex[data-axis="crypto"] .hit`)
    await tab.until(`$(".radar-figure .readout").textContent.includes("Cryptography") && $(".radar-figure .readout").textContent.includes("of the five on the radar") && /of all \\d+ solves/.test($(".radar-figure .readout").textContent)`)
    ok(await tab.run(`(() => { const r = $(".radar-figure .readout").getBoundingClientRect(); return $$(".radar text").every((t) => t.getBoundingClientRect().bottom <= r.top) })()`), "the details cover a label")
    await calm(); await shot(tab, "st-radar-tooltip")
    await tab.run(`void $('.radar .vertex[data-axis="pwn"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`)
    await tab.until(`$(".stats .drill")?.textContent.includes("Binary Exploitation") && $(".stats .drill .solves")`)
    await tab.run(`void $('.radar .axis-name[data-axis="rev"]').dispatchEvent(new MouseEvent("click", { bubbles: true }))`)
    await tab.until(`$(".stats .drill").textContent.includes("Reverse Engineering")`)
    await tab.click(`.stats [aria-label="radar shows: competitions"]`)
    await tab.until(`$(".radar").dataset.series === "competition"`)

    await period("30")
    await tab.until(`$(".stats .view").textContent.includes("without a date")`)
    await tab.click(".stats .toggle", "compare with before")
    await tab.until(`$(".radar .was")`)
    await tab.click(`.stats [aria-label="radar shows: together"]`)
    await tab.until(`$(".radar").dataset.series === "combined"`)
    ok(await tab.run(`$$(".stats .delta").length >= 4`), "no comparison in the figures")
    await whole("st-compare")
    await period("all")
    await tab.until(`!$(".radar .was") && !$(".stats .delta")`)

    await tab.click(".stats .quality > summary")
    await tab.click(".stats .issues summary", "solves without a date")
    ok(await tab.run(`$(".stats .quality").textContent.includes("against your website")`), "no comparison with the website")
    await tab.run(`void $(".stats .quality").scrollIntoView()`)
    await calm(); await shot(tab, "st-quality")

    await tab.click(".stats .tabs a", "categories")
    await tab.until(`$(".stats .detail")`)
    await tab.click(".stats .hbars button", "forensics")
    await tab.until(`$(".stats .detail h2").textContent.startsWith("forensics")`)
    await whole("st-categories")
    await tab.click(".stats .tabs a", "practice")
    await tab.until(`$(".stats table.data") && $(".stats .platforms")`)
    await whole("st-practice")
    await tab.click(".stats .tabs a", "competitions")
    await tab.until(`byText(".stats table.data", "Lantern CTF 2026")`)
    ok(await tab.run(`$(".stats table.data").textContent.includes("4 of 80") && $(".stats table.data").textContent.includes("650")`), "place and your own points")
    await whole("st-competitions")
    await tab.click(".stats .tabs a", "write-ups")
    await tab.until(`$(".stats .meter")`)
    ok(await figure("published") === "2" && await figure("drafts") === "2", "write-up figures")
    await whole("st-writeups")

    await theme("light")
    await open(tab, "statistics", ".stats .radar")
    await whole("st-light")
    await theme("dark")

    await tab.size(390, 844)
    for (const [route, ready, name] of [["statistics", ".radar", "overview"], ["statistics/categories", ".detail", "categories"], ["statistics/practice", ".platforms", "practice"], ["statistics/competitions", "table.data", "competitions"], ["statistics/writeups", ".meter", "writeups"]]) {
      await open(tab, route, `.stats ${ready}`)
      await fits(`${name} on a phone`)
      await whole(`st-phone-${name}`, 390)
    }
    await open(tab, "statistics", ".stats .radar")
    // a touch is a press: the number is there without a mouse
    await tab.run(`void $('.radar .vertex[data-axis="crypto"]').dispatchEvent(new MouseEvent("click", { bubbles: true }))`)
    await tab.until(`$(".stats .drill")`)
    await tab.size(1366, 768)

    await tab.run(`void (${html}.motion = "reduce")`)
    await open(tab, "statistics/categories", ".stats .detail")
    await open(tab, "statistics", ".stats .radar")
    // less motion cuts a transition to .01ms, and one that short is still listed until the next frame
    ok(await tab.run(`document.getAnimations().filter((a) => a.effect?.target?.closest?.(".stats") && a.effect.getTiming().duration > 1).length`) === 0, "movement although you asked for less")
    ok(!tab.problems.length, tab.problems.join("\n"))

    const blank = await signIn(seventh.link)
    await open(blank, "statistics", ".stats .nothing")
    await blank.run(`void (${html}.theme = "dark")`)
    await shot(blank, "st-empty")
    ok(!blank.problems.length, blank.problems.join("\n"))
  }],
  ["article preview: the website's styles in both themes, nothing wider than the page", async (tab) => {
    const sample = ["## part", "U2FsdGVkX1" + "9aQmZ0c3Ry".repeat(30), `[a link](https://example.com/${"long-".repeat(60)})`, "| a | b |\n| - | - |\n| 1 | 0x" + "deadbeef".repeat(12) + " |", "$$\nx = " + Array.from({ length: 30 }, (_, n) => `a_{${n}}`).join(" + ") + "\n$$", '```python\nflag = "' + "x".repeat(200) + '"\n```', ":::spoiler\nhidden\n:::", "| step | value | type | note |\n| --- | --- | --- | --- |\n| 1 | p and q | prime | given |\n| 2 | n = p * q | public | got it :D |"].join("\n\n")
    const { html } = await renderArticle({ body: sample, meta: { title: "Paper Boat", category: "crypto", tags: ["rsa"] }, group: "Demo CTF 2026", draft: true })
    await tab.goto(`${url}preview.html`)
    await tab.until(`window.enhanceArticle && document.querySelector("#content")`)
    await tab.run(`void postMessage(${JSON.stringify({ type: "show", html, images: {}, theme: "dark", still: true })}, "*")`)
    await tab.until(`$("article h1")`)
    const look = () => tab.run(`(() => {
      const of = (s, p) => getComputedStyle($(s))[p]
      const light = (c) => c.match(/[0-9.]+/g).slice(0, 3).reduce((n, v) => n + Number(v), 0) / 3
      return { paper: light(of("body", "backgroundColor")), ink: light(of("article h1", "color")), font: of("article h1", "fontFamily"), crumbs: of(".breadcrumbs ol", "display"), list: of(".breadcrumbs li", "listStyleType"), spoiler: of(".spoiler-block", "borderTopStyle"), copy: $(".copy button").getBoundingClientRect().width, small: (t => t.scrollWidth - t.clientWidth)($$("article table").at(-1)), face: $$("article table").at(-1).textContent.includes("got it :D"), wide: document.documentElement.scrollWidth - innerWidth }
    })()`)
    for (const width of [390, 900, 1440]) {
      await tab.size(width, 900)
      for (const theme of ["dark", "light"]) {
        await tab.run(`void postMessage({ type: "theme", theme: ${JSON.stringify(theme)} }, "*")`)
        await tab.until(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`)
        const seen = await look()
        ok(seen.font.includes("IBM Plex"), `the website's font is missing: ${seen.font}`)
        ok(theme === "dark" ? seen.paper < 60 && seen.ink > 180 : seen.paper > 200 && seen.ink < 80, `wrong colours for ${theme}: ${JSON.stringify(seen)}`)
        ok(seen.crumbs === "flex" && seen.spoiler !== "none" && seen.copy > 20, `a stylesheet is missing: ${JSON.stringify(seen)}`)
        ok(seen.wide <= 0, `the preview is ${seen.wide}px too wide at ${width}px`)
        ok(seen.face, "an emoticon was swallowed")
        // four short columns fit even a phone
        ok(seen.small <= 0, `a small four-column table scrolls by ${seen.small}px at ${width}px`)
        await shot(tab, `preview-${theme}-${width}`)
      }
    }
    await tab.size(1440, 900)
    await signBack(tab)
    await open(tab, "writeups", "a.title")
    await tab.click("a.title", "Paper Boat")
    await tab.until(`$(".pane-preview iframe[data-shown]")`)
    for (const [mode, device] of [["split", "desktop"], ["split", "mobile"], ["preview", "mobile"], ["preview", "desktop"]]) {
      await tab.click(`[data-mode=${mode}]`)
      await tab.click(".editor-top .menu > summary")
    await tab.click(`[data-device=${device}]`)
      await tab.until(`(r => r.width > 300 && r.height > 300)($(".pane-preview iframe").getBoundingClientRect())`)
      ok((await tab.run("document.documentElement.scrollWidth - innerWidth")) <= 0, `the editor is too wide in ${mode} ${device}`)
    }
    await tab.click("[data-mode=split]")
    for (const name of ["light", "dark", "auto"]) {
      await tab.click("[data-preview-theme]")
      await tab.until(`$("[data-preview-theme]").textContent === "theme: ${name}"`)
    }
    await shot(tab, "editor-preview")
  }],
]

/** another sign-in, to the studio with competitions to come */
const openAhead = () => signIn(fifth.link)

/** another sign-in, to the studio whose settings are changed */
const openDesk = () => signIn(fourth.link)
/** another sign-in, to the studio with the pictures */
const openShelf = () => signIn(third.link)
/** another sign-in, to the studio of the made-up year */
const openYear = () => signIn(other.link)
steps.push(["site: draft, order, links, projects, numbers, sharing, a real preview, review and apply", async () => {
  const tab = await signIn(eighth.link)
  const at = (route: string, ready: string) => open(tab, route, ready)
  const fill = (selector: string, value: string) => tab.run(`void ((f) => { f.value = ${JSON.stringify(value)}; f.dispatchEvent(new Event("input", { bubbles: true })) })($(${JSON.stringify(selector)}))`)
  const field = (path: string) => `[data-path="${path}"] :is(input, textarea)`
  const draft = (words: string) => tab.until(`$(".draft-bar .state-text")?.textContent.includes(${JSON.stringify(words)})`)
  const before = readFileSync(join(sitep, "data/site-content.json"), "utf8")

  await at("site", ".site .tabs")
  await shot(tab, "site-general")
  await fill(field("home.heading"), "made up heading")
  await draft("private draft · 1 change")
  ok(readFileSync(join(sitep, "data/site-content.json"), "utf8") === before, "typing changed the website")
  await phone(tab, "site-general")

  await at("site/home", ".section-row")
  await tab.run(`void $('[data-move="recent write-ups:up"]').click()`)
  await draft("2 changes")
  ok(await tab.run(`document.activeElement?.getAttribute("data-move") === "recent write-ups:up"`), "focus did not stay on the arrow")
  ok(await tab.run(`$$(".reads .token").length === 4 && !$(".reads").textContent.includes("{")`), "the introduction does not read as words")
  await shot(tab, "site-homepage")
  await phone(tab, "site-homepage")

  await at("site/links", ".site-row")
  await fill(`[data-path="header.2"] input[aria-label^="where"]`, "javascript:alert(1)")
  await tab.until(`$$(".says .bad").length`)
  ok(await tab.run(`$$(".says .bad").some((n) => n.textContent.startsWith("Header link 3 — destination"))`), "the problem is not named")
  await shot(tab, "site-navigation")
  await fill(`[data-path="header.2"] input[aria-label^="where"]`, "/tags")
  await tab.until(`!$$(".says .bad").length`)
  await phone(tab, "site-navigation")

  await at("site/projects", ".empty-projects")
  await shot(tab, "site-projects-empty")
  await tab.click(".btn.solid", "new project")
  await tab.until(`$("#project-name")`)
  await fill("#project-name", "Made Up Tool")
  await yes(tab)
  await tab.until(`$("#project-description")`)
  await fill("#project-description", "does nothing, on purpose")
  await fill("#project-demo", "https://example.com/tool")
  await fill("#project-stack", "typescript, bun")
  await tab.type(".project-editor .cm-content", "## notes\n\nwritten only for this test.")
  await tab.upload(`.site input[type="file"]`, join(base, "cover.png"))
  await tab.until(`$(".shots figure img")?.src.startsWith("data:")`)
  await tab.run(`void ((s) => { s.value = s.options[1].value; s.dispatchEvent(new Event("change")) })($("#project-image"))`)
  await tab.click(".btn.solid", "save privately")
  await tab.until(`$(".site header .state-text")?.textContent.includes("saved")`)
  await tab.click(".btn", "preview text")
  await Bun.sleep(900)
  await shot(tab, "site-project-editor")
  await phone(tab, "site-project-editor")
  await at("site/projects", ".site-group li")
  await shot(tab, "site-projects")

  await at("site/charts", ".tick")
  await tab.run(`void $$(".site-body .tick input").slice(1, 4).forEach((b) => b.click())`)
  await tab.run(`void byText(".site-body .tick", "show that section").querySelector("input").click()`)
  await draft("private draft")
  await shot(tab, "site-numbers")

  await at("site/sharing", ".serp")
  await tab.until(`$(".og-full")?.naturalWidth === 1200`)
  await shot(tab, "site-sharing")
  await tab.run(`void $(".serp").closest("section").scrollIntoView()`)
  await shot(tab, "site-sharing-cards")
  await phone(tab, "site-sharing")

  await at("site/preview", ".preview-tools")
  await tab.run(`void byText(".tick", "private project drafts").querySelector("input").click()`)
  await tab.click(".preview-tools .btn", "build preview")
  for (let n = 0; !(await tab.run(`!!$(".viewport iframe") && $(".preview-tab .state-text").textContent.includes("up to date")`)); n++) {
    ok(n < 240, `the preview was not built: ${await tab.run(`$(".preview-tab").textContent.slice(0, 900)`)}`)
    await Bun.sleep(500)
  }
  await Bun.sleep(1500)
  ok(await tab.run(`$(".private-note")?.textContent.includes("1 private project draft")`), "the preview does not say it holds a private draft")
  await shot(tab, "site-preview-desktop")
  ok(await tab.run(`$$("#preview-page option").some((o) => o.value === "/projects/made-up-tool")`), "the private draft has no page in the preview")
  for (const [button, name] of [["side by side", "site-preview-both"], ["mobile", "site-preview-mobile"], ["dark", "site-preview-dark"]]) {
    await tab.click(".segments button", button)
    await Bun.sleep(1500)
    await shot(tab, name)
  }
  await tab.run(`void byText(".tick", "scroll both together").querySelector("input").click()`)
  await tab.run(`void (window.__moved = [], addEventListener("message", (e) => e.data?.rinScroll > 0 && window.__moved.push(e.data.rinScroll)))`)
  await tab.wheel(".stage figure[data-which=current] iframe", 500)
  await tab.until(`window.__moved.length`)
  await Bun.sleep(900)
  await shot(tab, "site-preview-scrolled")
  await tab.click(".segments button", "light")
  await Bun.sleep(1500)
  await shot(tab, "site-preview-light")
  await tab.click(".segments button", "dark")
  await tab.run(`void ((s) => { s.value = "/projects"; s.dispatchEvent(new Event("change")) })($("#preview-page"))`)
  await Bun.sleep(1500)
  await shot(tab, "site-preview-projects")
  ok(!existsSync(join(sitep, "dist")), "the preview wrote into the project")

  await at("site/review", ".diffs")
  ok(await tab.run(`$$(".diff-name").some((n) => n.textContent === "Homepage heading") && $$(".diffs ins").some((n) => n.textContent === "made up heading") && $$(".diffs del").some((n) => n.textContent === "rinverse")`), "the review does not say what changes")
  ok(await tab.run(`!$(".site").textContent.includes("[object")`), "something is shown as an object")
  await shot(tab, "site-review")
  await phone(tab, "site-review")
  await tab.run(`void (document.documentElement.dataset.theme = "light")`)
  await shot(tab, "site-review-light")
  await tab.run(`void (document.documentElement.dataset.theme = "dark")`)
  await shot(tab, "site-review-dark")
  await tab.run(`void delete document.documentElement.dataset.theme`)
  await tab.run(`void $(".apply input").click()`)
  await tab.click(".apply .btn.solid")
  await tab.until(`$(".notice")?.textContent.includes("applied on this computer")`)
  ok(readFileSync(join(sitep, "data/site-content.json"), "utf8").includes("made up heading"), "nothing was applied")
}], ["sidebar: groups fold and stay folded, the page you are on always shows, and a phone gets a bar", async (tab) => {
  const shown = (name: string) => tab.run(`(() => { const e = $('#nav .nav[title="${name}"]'); return !!e && e.getClientRects().length > 0 })()`)
  const current = () => tab.run(`$$("#nav .nav[aria-current]").map((e) => e.title).join()`)
  const head = (group: string) => `[data-group="${group}"] .group-head`
  const look = (theme: string) => tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
  await tab.size(1366, 768)
  await tab.run(`void (localStorage.removeItem("studio-groups"), localStorage.removeItem("studio-sidebar"), document.documentElement.classList.remove("collapsed"))`)
  await open(tab, "", ".home")
  await tab.reload()
  await tab.until(`$(".home") && $(".group-head")`)
  for (const theme of ["dark", "light"]) {
    await look(theme)
    await shot(tab, `nav-home-${theme}`)
    await open(tab, "calendar", ".cal-year")
    await shot(tab, `nav-activity-${theme}`)
    await open(tab, "", ".home")
  }
  ok((await tab.run(`$("#lock").getClientRects().length > 0 && $("#lock").getBoundingClientRect().bottom <= innerHeight`)), "lock studio is off the screen")

  await tab.click(head("website"))
  ok(!(await shown("projects")) && !(await shown("site editor")), "a folded group still lists its pages")
  await open(tab, "site/projects", ".tab-projects-page")
  ok((await shown("projects")) && !(await shown("site editor")), "the page you are on should show in its folded group, and only that one")
  ok((await current()) === "projects", `projects should be the current page, not ${await current()}`)
  ok((await tab.run(`$("#main h1").textContent`)) === "projects", "the projects page should say so")
  await shot(tab, "nav-folded-projects-light")
  await tab.reload()
  await tab.until(`$(".tab-projects-page") && $(".group-head")`)
  ok((await tab.run(`$('${head("website")}').getAttribute("aria-expanded")`)) === "false", "the fold was forgotten after a reload")
  await tab.click('#nav .nav[title="upcoming"]')
  await tab.until(`$(".page.up")`)
  ok((await current()) === "upcoming" && !(await shown("projects")), "upcoming should be current, and projects folded away")
  await tab.click('#nav .nav[title="backups"]')
  await tab.until(`$(".path")`)
  ok((await current()) === "backups", "backups should light up its own entry")

  await tab.click("#collapse")
  ok((await shown("projects")) && (await shown("site editor")), "the narrow rail has nothing to unfold with, so it shows everything")
  await shot(tab, "nav-rail-light")
  await tab.click("#collapse")
  await tab.click(head("website"))
  ok(await shown("site editor"), "unfolding did not bring the pages back")

  await tab.size(390, 844)
  await open(tab, "", ".home")
  ok((await tab.run(`$("#side").getClientRects().length === 0 && $$("#dock > *").map((e) => e.getAttribute("title") ?? e.textContent).join() === "home,write-ups,+,practice,all"`)), "a phone should have home, write-ups, create, practice, all, and no sidebar")
  for (const theme of ["dark", "light"]) {
    await look(theme)
    await shot(tab, `nav-phone-home-${theme}`)
    await tab.click("#dock .nav", "all")
    await tab.until(`$("#sheet")?.open`)
    ok((await tab.run(`$$("#sheet .nav").length`)) === 15, "everything should be in the sheet")
    ok(await tab.run(`["theme", "lock studio"].every((t) => byText("#sheet .btn", t))`), "theme and lock belong in the sheet")
    await shot(tab, `nav-phone-all-${theme}`)
    await tab.click("#sheet .quiet")
    await tab.until(`!$("#sheet")`)
  }
  await tab.click("#dock .nav", "all")
  await tab.click("#sheet .nav", "statistics")
  await tab.until(`$(".stats") || $("#main h1")?.textContent === "statistics"`)
  ok(!(await tab.run(`!!$("#sheet")`)), "the sheet should close once you go somewhere")
  ok((await tab.run(`byText("#dock .nav", "all").getAttribute("aria-current")`)) === "true", "all should be marked when the page is inside it")
  await tab.click("#dock .nav", "practice")
  await tab.until(`$(".records")`)
  ok((await tab.run(`$("#dock .nav[aria-current]").title`)) === "practice", "the bar should mark where you are")
  await open(tab, "settings", ".settings form")
  await tab.run(`void $(".settings form select, .settings form input").dispatchEvent(new Event("change", { bubbles: true }))`)
  await tab.run(`void scrollTo(0, 0)`)
  ok(await tab.run(`[...document.querySelectorAll(".save-bar[data-dirty]")].every((e) => e.getBoundingClientRect().bottom <= $("#dock").getBoundingClientRect().top + 1)`), "the bar covers a save button")
  await open(tab, "edit/demo-ctf-2026/paper-boat", ".pane-edit .cm-content")
  ok((await tab.run(`$("#dock").getClientRects().length`)) === 0, "the editor should keep the whole phone screen")

  await open(tab, "", ".home")
  await tab.click("#dock .nav", "all")
  await tab.click("#sheet .btn", "lock studio")
  await tab.until(`!$("#sheet") && $("#main").textContent.includes("studio is locked") && !$("#dock .nav") && !$("#nav .nav")`)
  await shot(tab, "nav-phone-locked")
  await tab.size(1366, 768)
}], ["ctf archive: a draft becomes an old solve, counts once as practice and never as playing", async (tab) => {
    const set = (selector: string, value: string) => tab.run(`void (() => { const e = $(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event(e.tagName === "SELECT" ? "change" : "input", { bubbles: true })) })()`)
    const submit = () => tab.run(`void $("#main form button[type=submit]").click()`)
    const closed = () => tab.until(`!$("dialog[open]")`)
    const OLD = "drafts/harbor-demo-2023/tide-clock/index.md"
    put("project/drafts/harbor-demo-2023/event.yaml", "name: Harbor Demo 2023\nkind: competition\n")
    put(`project/${OLD}`, "---\ntitle: Tide Clock\ncategory: crypto\ndraft: true\n---\n\nwind it back an hour ^^\n")
    await signBack(tab)
    await tab.size(1366, 768)
    const before = Number(await total(tab))
    await shot(tab, "archive-1-dashboard-before")
    await open(tab, "competitions", ".records")
    await shot(tab, "archive-1-competitions-before")
    const events = await tab.run(`$$("#main table.records tbody tr").length`)

    // from the write-up: everything it already says is filled in
    await open(tab, "edit/harbor-demo-2023/tide-clock", ".pane-edit .cm-content")
    await tab.click("#link-record")
    await tab.until(`$(".link-panel")`)
    await shot(tab, "archive-2-link-panel")
    await tab.click(`[data-record="archive"]`)
    await tab.until(`$("#r-name")`)
    ok(await tab.run(`$("#r-name").value === "Tide Clock" && $("#r-event").value === "Harbor Demo" && $("#r-year").value === "2023" && $("#r-category").value === "crypto"`), "the write-up's details were not filled in")
    await set("#r-day", "02/05/2026")
    await shot(tab, "archive-3-record-form")
    await submit()
    await tab.until(`$("dialog[open] button[type=submit]")`)
    await shot(tab, "archive-4-summary")
    await yes(tab)
    await tab.until(`location.hash === "#/edit/harbor-demo-2023/tide-clock" && $(".pane-edit .cm-content") && !$("dialog[open]")`)
    ok(text(OLD).includes("archive: true") && text(OLD).includes("uid: practice:") && text(OLD).includes("wind it back an hour ^^"), "the draft was not linked as an archived solve")

    ok(Number(await total(tab)) === before + 1, "one solve, counted once")
    ok(await tab.run(`$("#main").textContent.includes("private archive solve")`), "the dashboard should say what the website does not show")
    await shot(tab, "archive-5-dashboard-after")
    await open(tab, "competitions", ".records")
    ok((await tab.run(`$$("#main table.records tbody tr").length`)) === events, "an archived solve added a competition")
    await shot(tab, "archive-5-competitions-after")

    // the same event again, without typing it twice: one without a date, one not solved yet
    for (const [name, state] of [["Low Water", "solved"], ["Spring Tide", "doing"]]) {
      await open(tab, "practice/archive", ".event")
      await tab.click(".event .btn", "+ challenge")
      await tab.until(`$("#r-name")`)
      await set("#r-name", name)
      await set("#r-category", "forensics")
      if (state !== "solved") await set("#r-status", state)
      await submit()
      await yes(tab)
      await closed()
      await tab.until(`location.hash !== "#/record/archive" && !location.hash.startsWith("#/record")`)
    }
    await open(tab, "practice/archive", ".event")
    const listed = await tab.run(`$(".event").textContent`)
    ok(listed.includes("2 solved") && listed.includes("1 to go") && listed.includes("solved, date unknown") && listed.includes("in progress"), `the archive shows something else: ${listed}`)
    ok(Number(await total(tab)) === before + 2, "an unsolved challenge must not count")
    for (const theme of ["dark", "light"]) {
      await open(tab, "practice/archive", ".event")
      await tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
      await shot(tab, `archive-6-archive-${theme}`)
    }
    await tab.run(`void (document.documentElement.dataset.theme = "dark")`)
    await phone(tab, "archive")

    // recording it a second time is noticed
    await open(tab, "practice/archive", ".event")
    await tab.click(".event .btn", "+ challenge")
    await tab.until(`$("#r-name")`)
    await set("#r-name", "Tide Clock")
    await submit()
    await tab.until(`$("dialog[open]")`)
    ok(await tab.run(`/same|already/i.test($("dialog[open]").textContent)`), "a second record of the same challenge went unnoticed")
    await shot(tab, "archive-7-duplicate")
    await tab.click("dialog[open] .ask-actions button", "cancel")
    await closed()
    await phone(tab, "record")

    // a new write-up asks which solve it is about, and goes on to the filled form
    await open(tab, "new", "#f-about")
    await tab.type("#f-title", "Neap Tide")
    await set("#f-about", "archive")
    await tab.click("#main form button[type=submit]")
    await tab.until(`$("#r-name")?.value === "Neap Tide" && location.hash.startsWith("#/record/archive?writeup=")`)

    // a competition solve you really got afterwards can be moved, after you see it
    const played = Number(await total(tab))
    await open(tab, "competition/demo-ctf-2026", ".solves")
    await tab.click(".solves .section-name", "Tin Drum")
    await tab.until(`byText("dialog[open] button", "move it to the ctf archive")`)
    await shot(tab, "archive-8-move-offer")
    await tab.click("dialog[open] button", "move it to the ctf archive")
    await tab.until(`byText("dialog[open] h2", "move it to the ctf archive?")`)
    await shot(tab, "archive-9-move-summary")
    await yes(tab)
    await closed()
    ok(Number(await total(tab)) === played, "moving a solve changed how many there are")

    // the website never learns the names
    for (const file of ["data/practice.json", "data/activity/practice.json", "data/competitions.json"]) {
      if (existsSync(join(root, file))) ok(!/Tide Clock|Low Water|Spring Tide|Harbor Demo/i.test(text(file)), `${file} names a private archive record`)
    }
  }],["create, search and help: nine choices, words in two languages, keys that stay out of the way, and nothing while locked", async (tab) => {
  const look = (theme: string) => tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
  const press = (key: string, more = "") => tab.run(`void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", bubbles: true, cancelable: true, ${more} }))`)
  const ctrlK = () => press("k", `code: "KeyK", ctrlKey: true`)
  const type = async (words: string) => { await tab.run(`void ($(".search-panel input").value = ${JSON.stringify(words)}, $(".search-panel input").dispatchEvent(new Event("input")))`); await Bun.sleep(60) }
  const gone = () => tab.until(`!$("dialog.assist")`)
  const noOverflow = async (what: string) => ok((await tab.run(`(() => { const d = $("dialog.assist[open]"); return d ? d.scrollWidth - d.clientWidth : document.documentElement.scrollWidth - innerWidth })()`)) <= 0, `${what} scrolls sideways`)
  const OWN = "drafts/demo-ctf-2026/kite-string/index.md"
  put(`project/${OWN}`, "---\ntitle: Kite String\ncategory: crypto\ndraft: true\n---\n\nlet it out slowly.\n")
  // earlier steps leave other tabs in front, and a tab behind them delivers no close events
  await tab.ask("Page.bringToFront")
  await signBack(tab)
  await tab.size(1366, 768)
  await open(tab, "", ".home")
  await tab.until(`!$("#create").hidden`)

  for (const theme of ["dark", "light"]) {
    await look(theme)
    await tab.click("#create")
    ok((await tab.run(`$$(".create-panel [data-create]").length`)) === 9, "create should offer nine things")
    await shot(tab, `create-${theme}`)
    await tab.click(".create-panel .quiet")
    await gone()
    await ctrlK()
    await tab.until(`$(".search-panel") && !$(".assist-state").textContent`)
    await shot(tab, `search-empty-${theme}`)
    await type("kite")
    ok(await tab.run(`$$(".hit-group h3").map((h) => h.textContent).includes("write-ups") && $$(".hit-row").some((h) => h.textContent.includes("Kite String"))`), "your write-up was not found")
    await shot(tab, `search-${theme}`)
    await type("lomba")
    ok(await tab.run(`$$(".hit-row b").some((b) => b.textContent === "I participated in a competition")`), "lomba found nothing about competitions")
    await type("not showing on website")
    ok((await tab.run(`$(".hit-row[aria-selected=true] b").textContent`)) === "why is my write-up not on the website?", "the website question should come first")
    await type("qqqzzz")
    ok(await tab.run(`!!$(".no-hits")`), "no empty state")
    await tab.run(`void $("dialog.assist").close()`)
    await gone()
    await tab.click("#page-help")
    await shot(tab, `help-${theme}`)
    await tab.run(`void $("dialog.assist").close()`)
    await gone()
  }

  // the keyboard: arrows move, enter goes, and what you used is remembered without any names
  await open(tab, "", ".home")
  ok(await tab.run(`$("#nav").scrollHeight <= $("#nav").clientHeight`), "the sidebar has to be scrolled at 768px")
  await ctrlK()
  await type("statistics")
  await press("Enter")
  await tab.until(`location.hash === "#/statistics" && !$("dialog.assist")`)
  await press("/")
  await tab.until(`$(".search-panel")`)
  await type("")
  ok((await tab.run(`$(".hit-group h3").textContent`)) === "recent" && (await tab.run(`$(".hit-row b").textContent`)) === "statistics", "recent actions are missing")
  await press("ArrowDown")
  ok((await tab.run(`$$(".hit-row").findIndex((h) => h.getAttribute("aria-selected") === "true")`)) === 1, "arrow down should move: " + await tab.run(`JSON.stringify([$$(".hit-row").map((h) => h.getAttribute("aria-selected")), document.activeElement?.outerHTML.slice(0, 120)])`))
  await type("kite string")
  await press("Enter")
  await tab.until(`$(".pane-edit .cm-content")`)
  ok(!(await tab.run(`localStorage.getItem("studio-recent").includes("Kite")`)), "a record's name was kept in the browser")

  // in the text, ctrl+k stays a link, and single keys are just letters
  await tab.run(`void $(".pane-edit .cm-content").focus()`)
  await ctrlK()
  await press("c")
  await Bun.sleep(150)
  ok(!(await tab.run(`!!$("dialog.assist")`)), "a shortcut opened over the editor's own")
  ok((await tab.run(`$("#page-help").getAttribute("aria-label")`)) === "help for editor", "the editor has no help of its own")
  await shot(tab, "help-in-editor")
  // words typed and then left through create are saved first
  await write(tab, "KEPT THROUGH CREATE ")
  await tab.click("#create")
  await tab.click('[data-create="writeup"]')
  await tab.until(`$("#f-title")`)
  ok(text(OWN).includes("KEPT THROUGH CREATE"), "leaving through create lost words")

  // each choice lands on a real page or a real form
  const choose = async (id: string, ready: string) => {
    await open(tab, "", ".home")
    await tab.click("#create")
    await tab.click(`[data-create="${id}"]`)
    await tab.until(ready)
    await tab.run(`void [...document.querySelectorAll("dialog[open]")].forEach((d) => (d.leave ? d.leave(null) : d.close()))`)
  }
  await choose("practice", `location.hash === "#/record/practice" && $("#r-name")`)
  await choose("import", `location.hash === "#/import" && $(".drop input")`)
  await choose("upcoming", `location.hash === "#/calendar/upcoming" && $("#u-name")`)
  await choose("project", `location.hash === "#/site/projects" && $("#project-name")`)
  await choose("competition", `$(".assist h2")?.textContent === "a competition"`)
  await choose("media", `$(".assist h2")?.textContent === "which write-up is it for?" && $(".assist [data-create]")`)
  await choose("old", `location.hash === "#/record/archive" && $("#r-name") && !$("dialog.assist")`)
  cpSync(join(REPO, "data/site-content.json"), join(root, "data/site-content.json"))
  createProject(root, "Tiny Tool", "tiny-tool")
  await open(tab, "", ".home")
  await open(tab, "site/projects", ".site .site-group")
  ok((await tab.run(`$("#main").textContent`)).includes("Tiny Tool"), "the made-up project is not listed")
  ok(!(await tab.run(`!!$('nav[aria-label="site sections"]')`)), "projects should not carry the site editor's tabs")
  await shot(tab, "projects-dedicated")

  await open(tab, "help", ".help-center")
  await tab.run(`void ($(".help-center input").value = "backup", $(".help-center input").dispatchEvent(new Event("input")))`)
  ok(await tab.run(`$$(".answer summary").some((s) => s.textContent.includes("back up"))`), "the help center did not find backup")
  await shot(tab, "help-center")
  await open(tab, "help/0", ".help-center")
  ok(await tab.run(`$(".answer[open] summary").textContent.includes("not on the website")`), "a question from search should arrive open")

  // less motion: the panel does not move
  await tab.run(`void (document.documentElement.dataset.motion = "reduce")`)
  await tab.click("#create")
  ok((await tab.run(`getComputedStyle($("dialog.assist")).animationName`)) === "none", "the panel moves although motion is off")
  await tab.run(`void ($("dialog.assist").close(), delete document.documentElement.dataset.motion)`)

  await tab.size(390, 844)
  for (const theme of ["dark", "light"]) {
    await look(theme)
    await open(tab, "", ".home")
    await tab.click("#dock .plus")
    await noOverflow("create on a phone")
    await shot(tab, `phone-create-${theme}`)
    await tab.run(`void $("dialog.assist").close()`)
    await gone()
    await tab.click("#dock .nav", "all")
    await tab.click("#sheet .sheet-find")
    await type("kite")
    await noOverflow("search on a phone")
    await shot(tab, `phone-search-${theme}`)
    await tab.run(`void $("dialog.assist").close()`)
    await gone()
    await tab.click("#page-help")
    await noOverflow("help on a phone")
    await shot(tab, `phone-help-${theme}`)
    await tab.run(`void $("dialog.assist").close()`)
    await gone()
  }
  await tab.size(1366, 768)

  // locked: the open search goes, and nothing opens again
  await open(tab, "", ".home")
  await ctrlK()
  await type("kite")
  await tab.run(`void $$(".hit-row").length`)
  await tab.run(`void $("#lock").click()`)
  await tab.until(`$("#main").textContent.includes("studio is locked")`)
  ok(await tab.run(`!$("dialog.assist") && !$("#page-help") && $("#create").hidden && $("#find").hidden && !$("#main").textContent.includes("Kite")`), "something stayed after locking")
  await ctrlK()
  await press("c")
  await Bun.sleep(150)
  ok(!(await tab.run(`!!$("dialog.assist")`)), "a panel opened while locked")
}], ["after 13c: import with an archive solve and undo it, move a published write-up, show and hide the archive", async (tab) => {
  const closed = () => tab.until(`!$("dialog[open]")`)
  const theme = (name: string) => tab.run(`void (document.documentElement.dataset.theme = "${name}")`)
  await tab.ask("Page.bringToFront")
  await signBack(tab)
  await tab.size(1366, 768)
  const before = Number(await total(tab))

  put("reef/reef-knot.md", "---\ntitle: Reef Knot\ncategory: crypto\n---\n\nleft over right, then right over left.\n")
  await open(tab, "import", ".drop input")
  await tab.upload(".drop input", join(base, "reef/reef-knot.md"))
  await tab.until(`$("#setup-save")`)
  await tab.run(`(() => { const s = $("#setup-event"); s.value = [...s.options].at(-1).value; s.dispatchEvent(new Event("change", { bubbles: true })); const n = $("#setup-event-name"); n.value = "Reef Demo 2022"; n.dispatchEvent(new Event("change", { bubbles: true })) })()`)
  await tab.until(`$("#setup-archive")`)
  await tab.click("#setup-archive")
  await tab.click("#setup-save")
  await tab.until(`$("#desk-review")`)
  await tab.click("#desk-review")
  await tab.until(`$("#record-solves")`)
  await tab.click("#record-solves")
  await tab.until(`$("#all-archive")`)
  await tab.click("#all-archive")
  await tab.until(`$(".as-solve select").value.startsWith("archive") && $(".save-preview .totals")`)
  await shot(tab, "13c-import-archive")
  await phone(tab, "13c-import-archive")
  await tab.run(`void $$(".stack-small input").forEach((b) => b.click())`)
  await tab.click("#make-drafts")
  await tab.until(`$("#undo-import")`)
  await shot(tab, "13c-import-done")
  ok(Number(await total(tab)) === before + 1, "the imported solve should count once")

  // the whole import can be taken back from the backups page
  await open(tab, "backups", "[data-undo]")
  await shot(tab, "13c-undo-list")
  await tab.click("[data-undo]")
  await tab.until(`$("dialog[open] button[type=submit]")`)
  await shot(tab, "13c-undo-review")
  await yes(tab)
  await closed()
  ok(!existsSync(join(root, "drafts/reef-demo-2022/reef-knot/index.md")), "undo left the draft behind")
  ok(Number(await total(tab)) === before, "undo left the solve behind")

  // a published write-up becomes archived practice, at the same address
  const WRITE = "src/content/writeups/reef-demo-2022/coral-key/index.md"
  put("project/drafts/reef-demo-2022/event.yaml", "name: Reef Demo 2022\nkind: competition\n")
  put("project/drafts/reef-demo-2022/coral-key/index.md", "---\ntitle: Coral Key\ncategory: crypto\ndraft: true\n---\n\nturn it under the water.\n")
  const live = { id: "reef-demo-2022/coral-key", action: "publish" as const, solve: NO_SOLVE }
  await publish({ ...live, root, backupDir: join(base, "backups"), token: plan(root, live, NOW).token, now: NOW, build: async () => ({ ok: true, log: "" }) })
  await open(tab, "edit/reef-demo-2022/coral-key", ".pane-edit .cm-content")
  await tab.click("#reclassify")
  await tab.until(`$("dialog[open] #rc-show")`)
  await shot(tab, "13c-reclassify-ask")
  await yes(tab)
  await tab.until(`$("dialog[open] .save-preview")`)
  await shot(tab, "13c-reclassify-review")
  await yes(tab)
  await closed()
  await tab.until(`!$("#reclassify") && $("#main .notice")?.textContent.includes("archived practice")`)
  await shot(tab, "13c-reclassify-done")
  ok(text(WRITE).includes("archive: true") && text(WRITE).includes("turn it under the water."), "the article was not moved as it was")
  ok(Number(await total(tab)) === before + 1, "the moved solve should count once")

  // counting an event on the website is one button, both ways, and never names anything
  await open(tab, "practice/archive", "[data-visibility]")
  for (const [name, state] of [["13c-archive-private", ""], ["13c-archive-public", "public"]]) {
    if (state) {
      await tab.click(`[data-visibility]`)
      await yes(tab)
      await closed()
      await tab.until(`[...document.querySelectorAll("[data-visibility]")].some((b) => b.textContent === "make private")`)
      ok(text("data/practice.json").includes("ctf archive") && !/Coral|Reef/.test(text("data/practice.json")), "the website should get one nameless row")
    }
    for (const look of ["dark", "light"]) {
      await theme(look)
      await shot(tab, `${name}-${look}`)
      await tab.size(390, 844)
      await Bun.sleep(150)
      await shot(tab, `phone-${name}-${look}`)
      await tab.run(`void scrollTo(0, document.documentElement.scrollHeight)`)
      await Bun.sleep(150)
      ok(await tab.run(`(() => { const last = $$("#main .event").at(-1).getBoundingClientRect(); return last.bottom <= $("#dock").getBoundingClientRect().top + 1 })()`), "the bottom bar covers the last event")
      await tab.size(1366, 768)
    }
    await theme("dark")
  }
  await phone(tab, "13c-archive")

  // without a mouse: the filters and the event's buttons are all reachable
  ok(await tab.run(`$$(".archive-filters input, .archive-filters select, .archive-filters button, [data-visibility]").every((e) => e.tabIndex >= 0)`), "something on the archive cannot be reached by keyboard")
}], ["home: one thing to resume, nothing scrolls sideways, and it all works without a mouse", async (tab) => {
  for (const [name, width, height] of [["desktop", 1366, 768], ["phone", 390, 844]] as const) {
    await tab.size(width, height)
    await open(tab, "", ".home-page .heat i")
    ok(await tab.run(`$(".heat-box").scrollWidth <= $(".heat-box").clientWidth && document.documentElement.scrollWidth <= innerWidth`), `${name}: something on home scrolls sideways`)
    ok(await tab.run(`$$(".home-page .btn.solid").length <= 1 && $$(".home-page .hero .btn").length === 1 && !!$(".hero a.capture-go[href='#/capture']")`), "home has quick capture and no row of actions")
    ok(await tab.run(`$$(".needs a").every((a) => a.getAttribute("href").startsWith("#/"))`), "everything that needs attention should lead somewhere")
    for (const theme of ["dark", "light"]) {
      await tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
      await shot(tab, `13d-home-${name}-${theme}`)
    }
    await tab.run(`void delete document.documentElement.dataset.theme`)
  }
  await tab.size(1366, 768)
  await open(tab, "", "#add-upcoming")
  await tab.click("#add-upcoming")
  await tab.until(`$("dialog[open] form")`)
  await tab.ask("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 })
  await tab.until(`!$("dialog[open]")`)

  // the card to resume is a link: focus it, see the ring, press enter
  await open(tab, "", "a.resume")
  const to = await tab.run(`$("a.resume").getAttribute("href")`)
  await tab.run(`void $("a.resume").focus({ focusVisible: true })`)
  ok((await tab.run(`getComputedStyle($("a.resume")).outlineStyle`)) !== "none", "no focus ring on the card")
  for (const type of ["keyDown", "keyUp"]) await tab.ask("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) })
  await tab.until(`location.hash === "${to}" && $(".pane-edit .cm-content")`)
}], ["publishing: review, publish, commands, pushed, checked live, unpublished and restored", async () => {
  const work = join(base, "publishing")
  cpSync(join(root, "src"), join(work, "src"), { recursive: true, filter: (from) => !/content[\\/](writeups|projects)/.test(from) })
  homeProject(work, join(base, "backups-publishing"))
  // a made-up website: it holds whatever was last "deployed", and can be unplugged
  let online: Record<string, unknown> | null = {}
  const deploy = () => (online = Object.fromEntries(listWriteups(work).filter((w) => !w.draft).map((w) => [w.id, { version: writeupVersion(work, w.path), title: w.title }])))
  const asked: string[] = []
  const site = startStudio({ root: work, backupDir: join(base, "backups-publishing"), port: 0, now: () => HOME_NOW, build: async () => ({ ok: true, log: "" }), net: { get: async (at: string) => {
    asked.push(new URL(at).pathname)
    if (!online) throw new Error("offline")
    return new URL(at).pathname === "/writeups-version.json" ? Response.json(online) : new Response("no", { status: 404 })
  } } })
  const tab = await signIn(site.link)
  const fits = async (what: string) => ok((await tab.run("document.documentElement.scrollWidth - innerWidth")) <= 0, `${what} scrolls sideways`)
  const both = async (name: string) => {
    for (const [device, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
      await tab.size(width, height)
      await Bun.sleep(150)
      await fits(`${name} on ${device}`)
      for (const theme of ["dark", "light"]) {
        await tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
        await shot(tab, `13e-${name}-${device}-${theme}`)
      }
    }
    await tab.run(`void delete document.documentElement.dataset.theme`)
    await tab.size(1366, 768)
  }
  const publishIt = async (route: string) => {
    await open(tab, route, ".publish-bar")
    await tab.run(`void $$('.publish-bar input[type="checkbox"], .confirm input').forEach((b) => b.checked || b.click())`)
    await tab.click(".publish-bar .btn.solid")
    await yes(tab)
    await tab.until(`$("#to-publishing")`)
  }
  const row = (title: string) => `$$(".articles li").find((l) => l.querySelector(".title").textContent === ${JSON.stringify(title)})`

  await open(tab, "publishing", ".publishing")
  ok(await tab.run(`!$(".commands") && byText("#to-push", "nothing changed")`), "nothing should wait at first")
  await both("publishing-quiet")

  await open(tab, "writeups", ".shelf")
  await both("writeups")
  await tab.run(`void ($('select[aria-label="status"]').value = "draft", $('select[aria-label="status"]').dispatchEvent(new Event("change")))`)
  ok(await tab.run(`$$(".shelf li").length > 0 && $$(".shelf .states").every((s) => s.textContent.includes("private draft"))`), "the draft filter shows something else")
  await tab.run(`void ($('select[aria-label="status"]').value = "all", $('select[aria-label="status"]').dispatchEvent(new Event("change")))`)

  await open(tab, "edit/demo-ctf-2026/tin-drum", ".pane-edit .cm-content")
  await tab.until(`$(".where").textContent === "private draft"`)
  await both("editor")
  await open(tab, "edit/demo-ctf-2026/tin-drum", ".pane-edit .cm-content")
  await tab.click(".editor-top .menu > summary")
  ok(await tab.run(`$$(".editor-top .menu-items button").length >= 4`), "the view menu is missing its choices")

  await open(tab, "review/demo-ctf-2026/tin-drum", ".outcome-lines")
  ok(await tab.run(`byText(".outcome-lines", "a new article") && byText(".outcome-lines", "your numbers")`), "the review does not say what will happen")
  await both("review")
  await publishIt("review/demo-ctf-2026/tin-drum")
  await tab.click("#to-publishing")
  await tab.until(`$(".commands")`)
  const commands = await tab.run(`$$(".commands code").map((c) => c.textContent).join("\\n")`) as string
  ok(commands.includes("src/content/writeups/demo-ctf-2026/tin-drum/index.md") && !/drafts\/|\.studio|private|git add \./.test(commands), `the commands are wrong:\n${commands}`)
  ok(await tab.run(`${row("Tin Drum")}.textContent.includes("waiting to push")`), "it should be waiting")
  await both("publishing-waiting")

  await tab.click("#mark-pushed")
  await yes(tab)
  await tab.until(`!$(".commands") && ${row("Tin Drum")}.textContent.includes("pushed, you said")`)

  // the site has not been built yet, so it is not verified
  await tab.run(`void ${row("Tin Drum")}.querySelector("button").click()`)
  await tab.until(`${row("Tin Drum")}?.textContent.includes("not on the live site")`)
  deploy()
  await tab.click("#main .btn.solid", "check all on the live site")
  await tab.until(`${row("Tin Drum")}?.textContent.includes("verified live")`)
  await both("publishing-live")
  ok(asked.every((path) => path === "/writeups-version.json"), `studio asked for more than it needs: ${asked.join(" ")}`)

  // an older copy online
  ;(online!["demo-ctf-2026/tin-drum"] as { version: string }).version = "older"
  await tab.click("#main .btn.solid", "check all on the live site")
  await tab.until(`${row("Tin Drum")}?.textContent.includes("live version differs")`)
  online = null
  await tab.click("#main .btn.solid", "check all on the live site")
  await tab.until(`byText(".articles", "could not be reached")`)
  ok(!await tab.run(`byText(".articles", "verified live")`), "offline must not stay verified")

  deploy()
  await publishIt("unpublish/demo-ctf-2026/tin-drum")
  await tab.click("#to-publishing")
  await tab.until(`${row("Tin Drum")}?.textContent.includes("unpublished here, not pushed")`)
  ok(existsSync(join(work, "drafts/demo-ctf-2026/tin-drum/index.md")), "unpublishing lost the text")
  await tab.run(`void ${row("Tin Drum")}.querySelector("button").click()`)
  await tab.until(`${row("Tin Drum")}?.textContent.includes("still on the live site")`)
  await publishIt("review/demo-ctf-2026/tin-drum")
  ok(existsSync(join(work, "src/content/writeups/demo-ctf-2026/tin-drum/index.md")), "it could not be published again")
  ok(!tab.problems.length, tab.problems.join("\n"))
  site.server.stop(true)
}], ["first time: the welcome, the guides, phone tools, the write-up menu, keys, backup warnings and a new picture", async () => {
  // an empty place is greeted, one with records is not
  const bare = join(base, "welcome")
  cpSync(join(root, "src"), join(bare, "src"), { recursive: true, filter: (from) => !/content[\\/](writeups|projects)/.test(from) })
  writeFileSync(join(bare, ".gitignore"), "/drafts/\n/.studio/\ndata/activity/private/\n")
  const empty = startStudio({ root: bare, backupDir: join(base, "backups-welcome"), port: 0, now: () => HOME_NOW, build: async () => ({ ok: true, log: "" }) })
  const tab = await signIn(empty.link)
  await tab.ask("Page.bringToFront")
  await tab.until(`$(".welcome .welcome-steps a")`)
  ok((await tab.run(`$$(".welcome .welcome-steps a").length`)) === 5, "the welcome should show five things to do")
  await shot(tab, "13f-welcome-home")
  await tab.run(`void $(".welcome > .btn").click()`)
  ok(!(await tab.run(`!!$(".welcome")`)), "the welcome did not go")
  await open(tab, "writeups", "#main h1")
  await open(tab, "", ".home-page")
  ok(!(await tab.run(`!!$(".welcome")`)), "a welcome put away came back")
  await open(tab, "help", ".help-center")
  await tab.click("#show-welcome")
  await tab.until(`$(".welcome-panel .welcome-steps")`)
  await shot(tab, "13f-welcome-again")
  await tab.run(`void $(".welcome-panel").close()`)
  await tab.run(`void localStorage.removeItem("studio-welcomed")`)
  empty.server.stop(true)

  const work = join(base, "polish")
  cpSync(join(root, "src"), join(work, "src"), { recursive: true, filter: (from) => !/content[\\/](writeups|projects)/.test(from) })
  homeProject(work, join(base, "backups-polish"))
  // studio copies your work by itself each day, so the warning is seen when it cannot: a file where the folder should be
  writeFileSync(join(base, "no-backups-here"), "in the way")
  const studio = startStudio({ root: work, backupDir: join(base, "no-backups-here"), port: 0, now: () => HOME_NOW, build: async () => ({ ok: true, log: "" }) })
  await tab.goto(studio.link())
  await tab.until(`$(".home-page .heat i")`)
  ok(!(await tab.run(`!!$(".welcome")`)), "a place with records was greeted")
  ok(await tab.run(`/nothing is backed up yet|the last backup is \\d+ days old/.test($("#main").textContent)`), "an old backup is not said")
  await shot(tab, "13f-old-backup")

  // the menu of a write-up: each choice goes somewhere
  await open(tab, "writeups", ".shelf .menu")
  const pick = async (label: string, ready: string) => {
    await open(tab, "writeups", ".shelf .menu")
    await tab.run(`(() => { const li = $$(".shelf li").find((l) => l.querySelector(".title").textContent === "Moth Light"); li.querySelector("summary").click(); [...li.querySelectorAll(".menu-items button")].find((b) => b.textContent === ${JSON.stringify(label)}).click() })()`)
    await tab.until(ready)
  }
  await pick("edit", `$(".pane-edit .cm-content")`)
  await pick("review & publish", `location.hash.startsWith("#/review/") && $("#main h1")`)
  await pick("history", `location.hash.startsWith("#/history/")`)
  await pick("duplicate", `location.hash.startsWith("#/edit/") && !location.hash.endsWith("/moth-light") && $(".pane-edit .cm-content")`)
  await pick("delete draft…", `$("dialog button[type=submit]")`)
  await tab.run(`void [...document.querySelectorAll("dialog[open]")].forEach((d) => (d.leave ? d.leave(null) : d.close()))`)

  // the keys dialog
  await open(tab, "edit/lantern-ctf-2026/moth-light", ".toolbar")
  await tab.run(`void $(".toolbar [aria-label*='keyboard']").click()`)
  await tab.until(`$("dialog[open] table")?.textContent.includes("ctrl+s")`)
  await tab.run(`void [...document.querySelectorAll("dialog[open]")].forEach((d) => (d.leave ? d.leave(null) : d.close()))`)

  // a phone: few tools first, all of them one press away, help in the same row
  await tab.size(390, 844)
  await open(tab, "edit/lantern-ctf-2026/moth-light", ".toolbar")
  const tools = () => tab.run(`$$(".toolbar .tool").filter((b) => b.offsetParent).length`) as Promise<number>
  const few = await tools()
  ok((await tab.run(`$(".toolbar").scrollWidth <= $(".toolbar").clientWidth`)), "the tools scroll sideways")
  // help shares a row with other buttons, and covers none of them
  for (const width of [320, 390]) {
    await tab.size(width, 844)
    await Bun.sleep(150)
    ok(await tab.run(`(() => { const h = $("#page-help").getBoundingClientRect(); const rest = $$(".editor-top :is(button, a, summary)").filter((e) => e.id !== "page-help" && e.offsetParent).map((e) => e.getBoundingClientRect()).filter((r) => r.width)
      return rest.some((r) => r.top < h.bottom - 8 && r.bottom > h.top + 8) && !rest.some((r) => r.left < h.right - 1 && r.right > h.left + 1 && r.top < h.bottom - 1 && r.bottom > h.top + 1) })()`), `help in the editor at ${width}px: alone on a row, or on top of a button`)
  }
  await shot(tab, "13f-phone-tools")
  await tab.run(`void $(".toolbar .more").click()`)
  ok((await tools()) > few + 8 && (await tab.run(`$(".toolbar .more").getAttribute("aria-expanded")`)) === "true", "more did not show the rest")
  await shot(tab, "13f-phone-tools-all")
  await open(tab, "writeups", ".shelf")
  ok(await tab.run(`!$(".more-filters").open && $(".more-filters summary").offsetParent`), "the filters should be folded on a phone")
  await open(tab, "", ".home-page .heat i")
  ok(await tab.run(`!$(".lately").open && $("#main").textContent.includes("the last 18 weeks")`), "home on a phone")
  await tab.size(1366, 768)

  // a picture, chosen from the create menu. the chooser is put on the page so a file can be handed to it
  const png = join(base, "chosen.png")
  await sharp({ create: { width: 24, height: 24, channels: 3, background: "#c4a8ec" } }).png().toFile(png)
  await open(tab, "", ".home-page")
  await tab.run(`void (window.__click = HTMLInputElement.prototype.click, HTMLInputElement.prototype.click = function () { if (this.type === "file" && !this.isConnected) return document.body.append(this); return window.__click.call(this) })`)
  await tab.click("#create")
  await tab.click('[data-create="media"]')
  await tab.until(`$(".assist h2")?.textContent === "which write-up is it for?" && $(".assist [data-create]")`)
  await tab.run(`void $(".assist [data-create]").click()`)
  await tab.upload("body > input[type=file]", png)
  await tab.until(`$("dialog[open] input")`)
  await shot(tab, "13f-add-media")
  await tab.run(`void $$("dialog[open] button").find((b) => b.textContent === "add").click()`)
  await tab.until(`location.hash.startsWith("#/edit/") && $("#main .notice, .notice")?.textContent.includes("saved next to this write-up")`)
  await tab.run(`void (HTMLInputElement.prototype.click = window.__click)`)
  ok(!tab.problems.length, tab.problems.join("\n"))
  studio.server.stop(true)
}])
steps.push(["a damaged data file: said in words, with the way to backups, and left as it was", async (tab) => {
  const list = join(root, "data/activity/private/ctfd.json")
  const good = readFileSync(list)
  writeFileSync(list, `{"not":"a list"}`)
  try {
    await open(tab, "competitions", "#main a.go-backups")
    ok(await tab.run(`$("#main").textContent.includes("is not what studio expects") && $("#main").textContent.includes("left exactly as it is")`), "the reason is not said")
    await shot(tab, "damaged-data")
    await tab.click("#main a.go-backups")
    await tab.until(`location.hash === "#/backups" && $("#main h1")`)
    ok(readFileSync(list, "utf8") === `{"not":"a list"}`, "the damaged file was written over")
    tab.problems.length = 0 // the refused request is the point
  } finally {
    writeFileSync(list, good)
  }
}])
steps.push(["google calendar: connect, keep in step, what came in, what left, disconnect", async () => {
  // a made-up address, store and calendar. the real Credential Manager is never given to these
  const work = join(base, "gcal")
  cpSync(join(root, "src"), join(work, "src"), { recursive: true, filter: (from) => !/content[\\/](writeups|projects)/.test(from) })
  writeFileSync(join(work, ".gitignore"), "/drafts/\n/.studio/\ndata/activity/private/\n")
  const KEY = `private-${"0".repeat(32)}`
  const ADDRESS = `https://calendar.google.com/calendar/ical/dummy%40group.calendar.google.com/${KEY}/basic.ics`
  const vevent = (uid: string, title: string, at: string, end?: string) => ["BEGIN:VEVENT", `UID:${uid}@google.com`, `DTSTART:${at}`, ...(end ? [`DTEND:${end}`] : []), `SUMMARY:${title}`, "DESCRIPTION:made up for this check, with-a-very-long-word-that-has-to-wrap-somewhere-or-the-phone-scrolls", "END:VEVENT"]
  const lantern = (at: string) => vevent("a", "Lantern Finals CTF", at, "20261227T130000Z")
  const rest = [vevent("b", "[REG] Lantern Finals CTF", "20261225T155900Z"), vevent("d", "[PRACTICE] web night", "20261228T113000Z", "20261228T130000Z")]
  let events = [lantern("20261226T010000Z"), ...rest, vevent("e", "[write] heap notes", "20261229T020000Z", "20261229T030000Z")]
  let asked = 0
  let offline = false
  let later = 0
  const kept = new Map<string, string>()
  const studio = startStudio({
    root: work, backupDir: join(base, "backups-gcal"), port: 0, now: () => new Date(Date.parse("2026-12-24T02:00:00Z") + asked * 61_000 + later),
    secrets: { get: async (o: { name: string }) => kept.get(o.name) ?? null, set: async (o: { name: string; value: string }) => void kept.set(o.name, o.value), delete: async (o: { name: string }) => kept.delete(o.name) },
    feed: (async () => {
      asked++
      if (offline) throw new Error(`no route to ${ADDRESS}`)
      return new Response(["BEGIN:VCALENDAR", "X-WR-CALNAME:CTF", ...events.flat(), "END:VCALENDAR", ""].join("\r\n"))
    }) as unknown as typeof fetch,
  })
  const tab = await signIn(studio.link)
  const unseen = async () => ok(!(await tab.run(`(document.documentElement.outerHTML + JSON.stringify({ ...localStorage, ...sessionStorage }) + $$("input").map((i) => i.value).join()).includes(${JSON.stringify(KEY)})`)), "the address is on the page")
  const clear = async (name: string) => {
    // the settings section is below the fold
    await tab.run(`void ($("#google-address, #google-every")?.closest("section").scrollIntoView())`)
    await shot(tab, `f3-${name}`)
    await phone(tab, `f3-${name}`)
  }

  await open(tab, "settings/connections", "#google-address")
  await clear("connect")
  await tab.type("#google-address", "https://calendar.google.com/nope")
  await tab.click(".google-paste button")
  await tab.until(`$("#main .notice.problem")?.textContent.includes("secret address in iCal format")`)
  await tab.type("#google-address", ADDRESS)
  await tab.click(".google-paste button")
  await tab.until(`$("#main .notice")?.textContent.includes("connected to") && $("#google-every")`)
  await unseen()
  await clear("connected")
  await tab.run(`void ($("#google-every").value = "30", $("#google-every").dispatchEvent(new Event("change")))`)
  await tab.until(`$("#main .notice")?.textContent.includes("saved") && $("#google-every").value === "30"`)

  await open(tab, "calendar/upcoming/watchlist", ".google-sessions")
  ok(await tab.run(`$$(".google-sessions .session").length === 2 && $(".comps .comp .badges").textContent.includes("google") && $(".google-status").textContent.includes("synced")`), "what came in is not shown")
  await unseen()
  await clear("upcoming")
  await open(tab, "calendar/upcoming", ".kal")
  await clear("calendar")

  // moved in google, a session deleted there
  events = [lantern("20261226T030000Z"), ...rest]
  await open(tab, "calendar/upcoming/watchlist", ".google-sessions")
  await tab.click("#google-sync")
  await tab.until(`$(".google-needs")?.textContent.includes("heap notes")`)
  await clear("needs-you")

  await tab.run(`void $(".comps .comp a.title").click()`)
  await tab.until(`$(".google-section a[href^='https://calendar.google.com/calendar/event?eid=']") && $(".google-section a[href='https://calendar.google.com/calendar/r/day/2026/12/26']")`)
  await unseen()
  await clear("event")

  // offline: what was read stays, and the reason is said without the address
  offline = true
  await open(tab, "calendar/upcoming/watchlist", ".google-sessions")
  await tab.click("#google-sync")
  await tab.until(`$(".google-status .problem")?.textContent.includes("could not reach google")`)
  ok(await tab.run(`$$(".google-sessions .session").length === 2 && $$(".comps .comp").length === 1`), "going offline lost something")
  await unseen()
  await clear("offline")
  offline = false
  await tab.run(`void dispatchEvent(new Event("online"))`)
  await tab.until(`$(".google-status") && !$(".google-status .problem")`)

  // opening studio again, some minutes on, reads it by itself
  later += 600_000
  const before = asked
  const again = await signIn(studio.link)
  for (let n = 0; asked === before && n < 100; n++) await Bun.sleep(50)
  ok(asked > before, "opening studio did not read the calendar")
  ok(!again.problems.length, again.problems.join("\n"))
  // back to the tab that is looked at
  await tab.ask("Page.bringToFront")

  await open(tab, "settings/connections", "#google-every")
  await tab.run(`void byText("#main button", "disconnect").click()`)
  await yes(tab)
  await tab.until(`$("#google-address") && byText("#main button", "remove it")`)
  ok(kept.size === 0, "disconnecting kept the address")
  await clear("disconnected")
  await tab.run(`void byText("#main button", "remove it").click()`)
  await yes(tab)
  await tab.until(`$("#google-address") && !byText("#main button", "remove it")`)
  ok(!tab.problems.length, tab.problems.join("\n"))
  studio.server.stop(true)
}])
steps.push(["batch: choose several, leave out the broken one, send once, keep writing meanwhile", async () => {
  const at = join(base, "together")
  cpSync(join(root, "src"), join(at, "src"), { recursive: true })
  const PUB = "src/content/writeups/demo-ctf"
  const article = (title: string, category: string, body: string) => `---\ntitle: ${title}\ncategory: ${category}\nsolved: 2026-05-02\ndraft: true\n---\n\n${body}\n`
  put("together/.gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("together/drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("together/drafts/demo-ctf/paper-boat/index.md", article("Paper Boat", "crypto", "## the idea\n\nfold it twice, then look at the crease."))
  put("together/drafts/demo-ctf/tin-drum/index.md", article("Tin Drum", "web", "## the idea\n\nthe drum answers to any header."))
  put("together/drafts/demo-ctf/cage/index.md", article("Cage", "misc", "![the bars](./assets/missing.png)"))
  put("together/drafts/notes/later/index.md", article("For Later", "notes", "not part of this."))
  put("together/.studio/publish-sandbox.json", JSON.stringify({ engine: engineHash() }))
  const repo = fakeGit(at)
  let finish = () => {}
  const versions: Record<string, unknown> = {}
  let time = new Date("2026-06-15T04:00:00Z")
  const studio = startStudio({
    root: at, backupDir: join(base, "backups-together"), port: 0, now: () => time, git: repo.git,
    net: { get: async (address) => (address.endsWith("/writeups-version.json") ? Response.json(versions) : Response.json({ workflow_runs: [] })) },
    build: () => new Promise((done) => (finish = () => done({ ok: true, log: "" }))),
  })
  writeFileSync(join(at, ".studio/auto-publish.json"), JSON.stringify({ remote: repo.state.url, branch: repo.state.branch }))
  const tab = await signIn(studio.link)
  const pick = (value: string) => tab.run(`(() => { const s = $('select[aria-label="event"]'); s.value = "${value}"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)

  await open(tab, "writeups", ".shelf li")
  ok(!(await tab.run(`$(".shelf .pick")`)), "selecting should be off until asked for")
  await tab.click("#pick-mode")
  await pick("demo-ctf")
  await tab.click("#pick-all")
  await tab.until(`$("#picked-count").textContent === "3 selected"`)
  await pick("notes")
  await tab.until(`$("#picked-count").textContent === "3 selected · 3 not shown by these filters"`)
  await pick("all")
  await shot(tab, "batch-1-select")
  await phone(tab, "batch-select")

  await tab.click("#pick-review")
  await tab.until(`$$(".batch-item").length === 3`)
  ok(await tab.run(`$('#nav [aria-current]').title === "write-ups" && [...document.querySelector(".together").children].every((e) => e.getBoundingClientRect().left === document.querySelector(".together > header").getBoundingClientRect().left)`), "the review should be one column, under write-ups")
  ok(await tab.run(`$("#batch-website").disabled && $("#batch-local").disabled`), "an article with a problem must stop the batch")
  ok(await tab.run(`$('.batch-item[data-state="blocked"]').textContent.includes("missing.png")`), "it does not say what is wrong")
  ok(!(await tab.run(`$(".article-frame")`)), "previews should wait until asked")
  await shot(tab, "batch-2-problem")
  await tab.click('.batch-item[data-id="demo-ctf/cage"] button', "leave out")
  await tab.until(`$$(".batch-item").length === 2 && $('[data-left="demo-ctf/cage"]') && !$("#batch-website").disabled`)
  ok(!(await tab.run(`$("#batch-public").textContent.includes("cage")`)), "a left out article is listed as going public")
  await tab.run(`void ($('.batch-item[data-id="demo-ctf/paper-boat"] details').open = true)`)
  await tab.click('.batch-item[data-id="demo-ctf/paper-boat"] button', "preview the article")
  await tab.until(`$$(".article-frame").length === 1 && parseFloat($(".article-frame").style.height) > 100`)
  for (const theme of ["light", "dark"]) {
    await tab.run(`void (document.documentElement.dataset.theme = "${theme}")`)
    await shot(tab, `batch-3-review-${theme}`)
  }
  await tab.run(`void delete document.documentElement.dataset.theme`)
  await phone(tab, "batch-review")

  await tab.click("#batch-website")
  await tab.until(`$("dialog .auto-files")`)
  await shot(tab, "batch-4-confirm")
  await yes(tab)
  await tab.until(`$("#auto-chip")?.dataset.stage === "building"`)
  await open(tab, "edit/notes/later", ".pane-edit .cm-content")
  await write(tab, "still writing ")
  await status(tab, "saved")
  ok(readFileSync(join(at, "drafts/notes/later/index.md"), "utf8").includes("still writing"), "another draft could not be saved during the build")
  await shot(tab, "batch-5-writing-meanwhile")
  finish()
  await tab.until(`$("#auto-chip")?.dataset.stage !== "building"`)
  await open(tab, "publishing", ".auto-articles li")
  await tab.until(`$$(".auto-articles li").length === 2`)
  ok(repo.state.calls.filter((c) => c[0] === "push").length === 1, "one push was expected")
  ok(!existsSync(join(at, `${PUB}/cage`)), "the left out article was published")

  versions["demo-ctf/paper-boat"] = { version: writeupVersion(at, `${PUB}/paper-boat/index.md`) }
  time = new Date("2026-06-15T04:05:00Z")
  await open(tab, "publishing", ".auto-articles li")
  await tab.until(`$$('.auto-articles li[data-live="true"]').length === 1`)
  await shot(tab, "batch-6-one-live")
  await phone(tab, "batch-publishing")
  versions["demo-ctf/tin-drum"] = { version: writeupVersion(at, `${PUB}/tin-drum/index.md`) }
  time = new Date("2026-06-15T04:10:00Z")
  await open(tab, "publishing", ".auto-articles li")
  await tab.until(`$('.auto-job[data-stage="live"]') && $$('.auto-articles li[data-live="true"]').length === 2`)
  await shot(tab, "batch-7-all-live")
  await open(tab, "writeups", ".shelf li")
  ok((await tab.run(`$("#picked-count")?.textContent ?? ""`)).startsWith("1 selected"), "only the one left out stays selected")
  ok(!tab.problems.length, tab.problems.join("\n"))
  studio.server.stop(true)
}])
steps.push(["the publishing page redraws when a publish moves on behind it", async () => {
  const tab = await openShelf()
  await open(tab, "writeups", ".filters")
  // one publish on its way when the page is drawn, finished a moment later
  await tab.run(`void (() => { const real = window.fetch; let asked = 0; window.fetch = async (url, init) => {
    const answer = await real(url, init)
    if (String(url) !== "/api/auto") return answer
    const first = !asked++
    if (!first) await new Promise((r) => setTimeout(r, 1500))
    return new Response(JSON.stringify({ ...await answer.json(), history: [{ stage: first ? "deploying" : "live", title: "Unblur Me", commit: "0123456789" }] }), { status: 200 })
  }; location.hash = "#/publishing" })()`)
  await tab.until(`$("#to-push")`)
  await tab.run(`void $("#to-push").setAttribute("data-old", "")`)
  await tab.until(`$("#to-push") && !$("#to-push[data-old]")`)
  ok(!tab.problems.length, tab.problems.join("\n"))
}])

steps.push(["a slow answer never takes you back to a page you already left", async () => {
  const tab = await openShelf()
  /** the next request to this address is answered late, the way a busy computer answers */
  const slow = (path: string) => tab.run(`void (() => { const real = window.fetch; window.__late = false; window.fetch = async (url, init) => {
    if (!window.__late && String(url).startsWith("${path}")) { window.__late = true; const answer = await real(url, init); await new Promise((r) => setTimeout(r, 700)); window.__answered = true; return answer }
    return real(url, init)
  } })()`)
  const go = (route: string) => tab.run(`void (location.hash = "#/${route}")`)
  const settle = async () => { await tab.until(`window.__answered`); await Bun.sleep(400) }
  const image = (name: string) => `media/${ALPHA}/assets/${name}`

  // one picture is slow, you go on to another
  await open(tab, "media", ".media-grid")
  await slow("/api/media")
  await go(image("burp-request.png"))
  await Bun.sleep(100)
  await go(image("notes-only.png"))
  await tab.until(`$(".media-one h1")?.textContent === "notes-only.png"`)
  await settle()
  ok((await tab.run(`$(".media-one h1").textContent`)) === "notes-only.png", "an older picture replaced the one you opened")

  // a picture that is gone is slow: it must not drag you, or your address, back to the list
  await tab.run(`void (window.__answered = false)`)
  await open(tab, "media", ".media-grid")
  await slow("/api/media")
  await go(image("never-there.png"))
  await Bun.sleep(100)
  await go("writeups")
  await tab.until(`$(".filters")`)
  await settle()
  ok((await tab.run(`location.hash`)) === "#/writeups" && (await tab.run(`!!$(".filters")`)), "you were taken away from the write-ups")

  // and the same anywhere else. the write-ups are still on screen when you go back, so their draws are counted
  /** addresses answered late, each by its own time, and as a failure when asked */
  const late = (waits: Record<string, number>, fails = false) => tab.run(`void (() => { window.__real ??= window.fetch; const left = new Map(Object.entries(${JSON.stringify(waits)})); window.fetch = async (url, init) => {
    const path = [...left.keys()].find((p) => String(url).startsWith(p))
    if (!path) return window.__real(url, init)
    const ms = left.get(path); left.delete(path)
    const answer = ${fails} ? new Response('{"error":"too late"}', { status: 500 }) : await window.__real(url, init)
    await new Promise((r) => setTimeout(r, ms))
    return answer
  } })()`)

  await late({ "/api/statistics": 700, "/api/writeups": 400 })
  await go("statistics")
  await Bun.sleep(100)
  await tab.run(`void (window.__drawn = 0, new MutationObserver((all) => { window.__drawn += all.flatMap((c) => [...c.addedNodes]).filter((n) => n.querySelector?.(".filters")).length }).observe($("#main"), { childList: true }), location.hash = "#/writeups")`)
  await Bun.sleep(1800)
  ok((await tab.run(`window.__drawn`)) === 1, "the write-ups were drawn " + await tab.run(`window.__drawn`) + " times")

  // a restore preview asked for, and not waited for
  await tab.run(`void (window.__answered = false)`)
  await open(tab, "backups", ".path")
  if (!(await tab.run(`!!byText("#main button", "preview restore")`))) {
    await tab.click("#main .btn", "back up")
    await tab.until(`byText("#main button", "preview restore")`)
  }
  await slow("/api/backups/")
  await tab.click("#main button", "preview restore")
  await go("writeups")
  await tab.until(`$(".filters")`)
  await settle()
  ok((await tab.run(`location.hash`)) === "#/writeups" && (await tab.run(`!!$(".filters")`)), "the restore preview took over the write-ups")

  // a page you left fails afterwards: that is not said over the page you are on
  await late({ "/api/statistics": 500 }, true)
  await go("statistics")
  await Bun.sleep(100)
  await go("writeups")
  await tab.until(`$(".filters")`)
  await Bun.sleep(900)
  ok(await tab.run(`!!$(".filters")`), "an old page's error replaced the write-ups")

  // something asked for on the next page waits for that page, whatever finishes before it
  await late({ "/api/statistics": 500, "/api/upcoming": 1500 })
  await go("statistics")
  await Bun.sleep(100)
  await tab.run(`void byText("#side button", "create").click()`)
  await tab.click(`[data-create="upcoming"]`)
  await Bun.sleep(900)
  ok(!(await tab.run(`!!$("dialog[open]")`)), "the form opened before its page was there")
  await tab.until(`$("dialog[open]")`)
  await tab.run(`void $("dialog[open]").close()`)
  ok(!tab.problems.length, tab.problems.join("\n"))
}])
/* every page, three widths, both themes: nothing sideways, nothing nameless, nothing on top of something else */
steps.push(["every page at three sizes and both themes: fits, is named, and nothing sits on anything", async () => {
  const PAGES = ["", "writeups", "batch", "publishing", "new", "capture", "import", "competitions", "competitions/new", "competitions/add",
    "practice", "practice/archive", "practice/new", "practice/add", "practice/backlog", "practice/sync",
    "calendar", "calendar/upcoming", "calendar/undated", "calendar/look", "media", "media/unused", "statistics",
    "site", "backups", "help", "settings"]
  /** pages that need an id: one of each, taken from the links studio itself draws */
  const KINDS = /^#\/(edit|history|review|competition|platform|record|media|help|settings|site)\/[^/]/
  const findings = new Set<string>()
  const look = `(() => {
    const seen = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 1 && r.height > 1 && c.visibility !== "hidden" && c.opacity !== "0" && !e.closest("[inert],[hidden],details:not([open]) > :not(summary),dialog:not([open])") }
    const all = $$("button, a[href], input:not([type=hidden]):not([type=file]), select, textarea, summary").filter(seen)
    const name = (e) => (e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.textContent.trim() || e.labels?.[0]?.textContent.trim() || e.getAttribute("title") || e.getAttribute("placeholder") || e.querySelector("img[alt]")?.alt || "").trim()
    const tag = (e) => e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.trim().replaceAll(" ", ".") : "")
    const out = []
    const wide = document.documentElement.scrollWidth - innerWidth
    if (wide > 0) out.push("sideways by " + wide + "px: " + $$("#main *").filter((e) => e.getBoundingClientRect().right > innerWidth).slice(0, 3).map(tag).join(", "))
    for (const e of all) if (!name(e)) out.push("no name: " + tag(e))
    const h1 = $$("#main h1").length
    if (h1 !== 1) out.push(h1 + " headings of level one")
    // two controls on the same spot: what is on top of the middle of one is another
    for (const e of all) {
      e.scrollIntoView({ block: "center", inline: "nearest" })
      const r = e.getBoundingClientRect()
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      if (!top || e === top || e.contains(top) || top.contains(e) || top.closest("label")?.contains(e) || e.closest("label")?.contains(top)) continue
      const other = top.closest("button, a[href], input, select, textarea, summary, label")
      if (other && other !== e) out.push("covered: " + tag(e) + " '" + name(e).slice(0, 30) + "' by " + tag(other) + " '" + name(other).slice(0, 30) + "'")
    }
    scrollTo(0, 0)
    return out
  })()`
  for (const [studio, start] of [["year", openYear], ["shelf", openShelf], ["ahead", openAhead]] as const) {
    const tab = await start()
    const queue = [...PAGES]
    const taken = new Set<string>()
    for (const theme of ["dark", "light"]) {
      for (let at = 0; at < queue.length; at++) {
        const route = queue[at]!
        // signing in and going around can leave a question or an editor behind
        await tab.run(`void (location.hash = ${JSON.stringify(`#/${route}`)})`)
        await tab.until(`location.hash === ${JSON.stringify(`#/${route}`)} || ${JSON.stringify(route)} === ""`)
        await Bun.sleep(300)
        await tab.run(`void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`)
        for (const [width, height] of [[1366, 768], [820, 1100], [390, 844]] as const) {
          await tab.size(width, height)
          await Bun.sleep(120)
          for (const what of (await tab.run(look)) as string[]) findings.add(`${studio} #/${route} ${width}: ${what}`)
          if (process.env.SHOTS && studio === "year" && theme === "dark" && width !== 820) await shot(tab, `sweep-${width}-${route.replaceAll("/", "-").replace(/[^a-z0-9.-]/gi, "_") || "home"}`)
        }
        await tab.size(1366, 768)
        for (const href of (await tab.run(`$$("#main a[href^='#/']").map((a) => a.getAttribute("href"))`)) as string[]) {
          const kind = KINDS.exec(href)?.[1]
          if (!kind || taken.has(`${studio}:${kind}`)) continue
          taken.add(`${studio}:${kind}`)
          queue.push(href.slice(2))
        }
      }
    }
    for (const problem of tab.problems) findings.add(`${studio} console: ${problem}`)
  }
  ok(!findings.size, `\n${[...findings].slice(0, 60).join("\n")}\n(${findings.size} in all)`)
}])
steps.push(["escape closes a question opened from a menu, and the keyboard is back where it was", async () => {
  const tab = await openShelf()
  const escape = async () => {
    await tab.ask("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 })
    await tab.ask("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 })
  }
  const through = async (route: string, ready: string, item: string) => {
    await open(tab, route, ready)
    // the menu that really has this action
    const menu = ".menu[data-here] summary"
    await tab.run(`void byText(".menu-items button", ${JSON.stringify(item)}).closest(".menu").setAttribute("data-here", "")`)
    await tab.run(`void ((s) => { s.focus(); s.click() })($(${JSON.stringify(menu)}))`)
    await tab.run(`void ((b) => { b.focus(); b.click() })($$(".menu[data-here] .menu-items button").find((b) => b.textContent === ${JSON.stringify(item)}))`)
    await tab.until(`$("dialog[open]")`)
    await escape()
    await tab.until(`!$("dialog[open]")`)
    const where = await tab.run(`document.activeElement === $(${JSON.stringify(menu)}) ? "back" : document.activeElement?.outerHTML.slice(0, 80)`)
    ok(where === "back", `after “${item}” the keyboard was left on: ${where}`)
  }
  await open(tab, "media", ".media-grid a")
  await through((await tab.run(`$(".media-grid a").getAttribute("href")`)).slice(2), ".media-one .zoom-frame img", "rename")
  await through("writeups", ".filters", "delete draft…")
  ok(!tab.problems.length, tab.problems.join("\n"))
}])
let failed = 0
const main = await signIn()
const wanted = steps.filter(([name]) => new RegExp(process.env.ONLY ?? "").test(name))
for (const [name, step] of wanted) {
  const started = Date.now()
  try {
    main.problems.length = 0
    await step(main)
    ok(!main.problems.length, `errors in the console:\n${main.problems.join("\n")}`)
    console.log(`ok    ${name}  (${((Date.now() - started) / 1000).toFixed(1)}s)`)
  } catch (error) {
    failed++
    const shot = join(process.env.SHOTS || base, `failed-${failed}.png`)
    await main.picture(shot).catch(() => {})
    console.log(`FAIL  ${name}\n      ${(error as Error).message.replaceAll("\n", "\n      ")}\n      picture: ${shot}`)
  }
}
await browser.close()
server.stop(true)
other.server.stop(true)
third.server.stop(true)
fourth.server.stop(true)
fifth.server.stop(true)
sixth.server.stop(true)
seventh.server.stop(true)
eighth.server.stop(true)
sites.stop()
// the browser lets go of its profile a little after it has closed. KEEP=1 leaves the folders to look at
for (const folder of process.env.KEEP ? [] : [sitep, base]) {
  for (let n = 0; !removeTemp(folder); n++) {
    if (n > 60) {
      console.log(`could not delete ${folder}`)
      break
    }
    await Bun.sleep(250)
  }
}
console.log(failed ? `\n${failed} of ${wanted.length} did not work` : `\nall ${wanted.length} work`)
process.exit(failed ? 1 : 0)
