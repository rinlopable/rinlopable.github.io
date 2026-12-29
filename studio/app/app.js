// The shell: sidebar, routes, the dashboard and the backup screens.
import { watchPages } from "./motion.js"
import {
  act, ago, api, art, backupsLink, confirmation, count, drawing, el, $, go, guard, notice, onLocked, remember, rows, section, send, signedIn, signIn, signOut, size, when,
} from "./ui.js"
import { openEditor } from "./editor.js"
import { batchPage } from "./batch.js"
import { newWriteup, writeupsPage } from "./writeups.js"
import { historyPage } from "./history.js"
import { interruptedPublish, reviewPage } from "./review.js"
import { importPage, openImport } from "./import.js"
import { competitionPage, competitionsPage, newCompetition } from "./competitions.js"
import { addSolvesPage } from "./add-solves.js"
import { newPlatform, platformPage, practicePage } from "./practice.js"
import { addPracticePage } from "./practice-add.js"
import { archivePage } from "./archive.js"
import { recordPage } from "./record.js"
import { backlogPage } from "./practice-backlog.js"
import { calendarPage, refreshCalendar } from "./calendar.js"
import { keepInStep } from "./google.js"
import { comingUp, editForm, refreshUpcoming } from "./upcoming.js"
import { homePage } from "./home.js"
import { publishingPage } from "./publishing.js"
import { mediaImagePage, mediaPage, refreshMedia, unusedPage } from "./media.js"
import { refreshStatistics, statisticsPage } from "./statistics.js"
import { lookForUpdates, syncPage, syncReviewPage } from "./sync.js"
import { settingsPage } from "./settings.js"
import { sitePage } from "./site.js"
import { quickPage, watchDrops } from "./quick.js"
import { capturePage } from "./capture.js"
import { prefs, take } from "./prefs.js"
import { foldedFrom, GROUPS, pageOf, PHONE } from "./nav.js"
import { closeAssist, helpPage, openCreate, openSearch, placeHelp, setUp } from "./assist.js"

const root = document.documentElement
/** the open editor: it survives a lock, and is asked before you leave it */
let editor = null
let desk = false
let route = location.hash.startsWith("#/") ? location.hash : "#/"

const FOLDED = "studio-groups"
let folded = foldedFrom(localStorage.getItem(FOLDED))
const ITEMS = GROUPS.flatMap(([, items]) => items)

const navItem = ([name, icon, to], here) =>
  el(
    "button",
    { class: "nav", type: "button", title: name, "aria-current": name === here ? "page" : undefined, onclick: () => (closeSheet(), go(to)) },
    drawing("icon", art.icons[icon]),
    el("span", { class: "label" }, name),
  )

/** a folded group still shows the page you are on */
function navGroup([group, items], here) {
  const list = el("div", { class: "group-items", id: `group-${group}` }, items.map((item) => navItem(item, here)))
  const head = el("button", { class: "group-head", type: "button", "aria-controls": list.id }, el("span", { class: "label" }, group), el("span", { class: "chev", "aria-hidden": "true" }))
  const box = el("div", { class: "group", "data-group": group }, head, list)
  const paint = () => {
    box.classList.toggle("folded", folded.has(group))
    head.setAttribute("aria-expanded", String(!folded.has(group)))
  }
  head.addEventListener("click", () => {
    if (!folded.delete(group)) folded.add(group)
    localStorage.setItem(FOLDED, JSON.stringify([...folded]))
    paint()
  })
  paint()
  return box
}

function sidebar() {
  const here = pageOf(route)
  $("#nav").replaceChildren(...GROUPS.map((group) => navGroup(group, here)))
  $("#create").hidden = $("#find").hidden = false
  const quick = PHONE.map((name) => navItem(ITEMS.find(([n]) => n === name), here))
  const plus = el("button", { class: "plus", type: "button", "aria-label": "create", "aria-haspopup": "dialog", onclick: openCreate }, "+")
  $("#dock").replaceChildren(
    ...quick.slice(0, 2), plus, ...quick.slice(2),
    el("button", { class: "nav", type: "button", "aria-haspopup": "dialog", "aria-current": PHONE.includes(here) ? undefined : "true", onclick: openSheet }, drawing("icon", art.icons.window), el("span", { class: "label" }, "all")),
  )
}

/* everything, on a phone: the same groups, and the two things at the foot of the sidebar */
const closeSheet = () => $("#sheet")?.remove()
function openSheet() {
  closeSheet()
  const here = pageOf(route)
  const sheet = el(
    "dialog",
    { id: "sheet", "aria-label": "all pages" },
    el("div", { class: "sheet-head" }, el("h2", {}, "everything"), el("button", { class: "quiet", type: "button", "aria-label": "close", onclick: closeSheet }, "✕")),
    el("button", { class: "btn sheet-find", type: "button", onclick: () => (closeSheet(), openSearch()) }, "search…"),
    el("nav", { "aria-label": "all pages" }, GROUPS.map(([group, items]) => el("div", { class: "group" }, el("h3", {}, group), el("div", { class: "group-items" }, items.map((item) => navItem(item, here)))))),
    el("div", { class: "sheet-foot" },
      el("button", { class: "btn", type: "button", onclick: theme }, "◐ theme"),
      el("button", { class: "btn", type: "button", onclick: () => (closeSheet(), askToLock()) }, "⏻ lock studio")),
  )
  sheet.addEventListener("click", (e) => e.target === sheet && closeSheet())
  sheet.addEventListener("close", () => sheet.remove())
  document.body.append(sheet)
  sheet.showModal()
}
/** nothing to go to while locked */
function clearNav() {
  closeSheet()
  closeAssist()
  $("#page-help")?.remove()
  $("#create").hidden = $("#find").hidden = true
  $("#nav").replaceChildren()
  $("#dock").replaceChildren()
}

/* the homepage cat, with its own styles and script. one node, kept across redraws */
let cat
function pixelCat() {
  if (cat) return cat
  cat = el("button", { class: "cat", id: "rin-cat", type: "button", "aria-label": "pet the cat", title: "pspsps..." })
  cat.innerHTML = art.cat
  return cat
}
const wakeCat = () => {
  if (!$("#cat-script") && $("#rin-cat")) document.body.append(el("script", { id: "cat-script", type: "module", src: "/cat.js" }))
}

const interrupted = () =>
  el(
    "div",
    { class: "banner", role: "alert" },
    el("span", { class: "grow" }, "a restore was interrupted before it finished."),
    el("button", { class: "btn", type: "button", onclick: (e) => fix(e.target, "finish") }, "finish it"),
    el("button", { class: "btn", type: "button", onclick: (e) => fix(e.target, "undo") }, "undo it"),
  )

const backupButton = (label, after) =>
  el("button", { class: "btn lav", type: "button", onclick: (e) => act(e.target, "backing up…", async () => {
    const { count: n } = await send("/api/backups", {})
    await after()
    notice(`backed up ${count(n, "file")}.`)
  }) }, label)

const fix = (button, action) =>
  act(button, "working…", async () => {
    const { skipped } = await send("/api/recovery", { action })
    await showBackups()
    notice(skipped.length ? `done, but left alone because they were edited since: ${skipped.join(", ")}` : "done. everything is consistent again.")
  })

const fileList = (title, files, open) =>
  files.length > 0 && el("details", { open }, el("summary", {}, `${title} · ${files.length}`), el("ul", { class: "files" }, files.map((f) => el("li", {}, f))))

const BACKUP_KINDS = { auto: "automatic", "before-restore": "safety copy", "before-delete": "safety copy", "before-publish": "safety copy", "before-competitions": "safety copy", "before-practice": "safety copy", "before-media": "safety copy", "before-site": "safety copy" }

async function showBackups() {
  const [{ dir, backups, interrupted: broken }, { changes }] = await Promise.all([api("/api/backups"), api("/api/undo")])
  if (location.hash !== "#/backups") return
  const state = { ready: "", undone: "undone", blocked: "changed since" }
  $("#main").replaceChildren(
    el(
      "div",
      { class: "page" },
      el("header", {}, el("h1", {}, "backups"),
        el("p", { class: "soft" }, "copies of your drafts, write-ups and solve data, kept outside the project.")),
      broken && interrupted(),
      el("div", { class: "actions" }, backupButton("back up now", showBackups), el("a", { class: "btn", href: "#/settings/backup" }, "backup settings")),
      changes.length > 0 && section("changes you can take back", undefined,
        el("p", { class: "sub" }, "saves that touched drafts or moved a solve. anything you changed afterwards is never written over."),
        rows(changes.slice(0, 8).map((c) => el("li", {},
          el("span", { class: "grow" }, c.what, " ", el("span", { class: "faint" }, `· ${when(c.at)}, ${count(c.files.length, "file")}`), c.why && el("details", {}, el("summary", {}, "why not?"), el("p", { class: "hint" }, c.why))),
          state[c.state] && el("span", { class: "pill" }, state[c.state]),
          c.state === "ready" && el("button", { class: "btn", type: "button", "data-undo": c.id, onclick: (e) => act(e.target, "checking…", async () => {
            const { takeBack } = await import("./save-preview.js")
            if (await takeBack(c.id)) await showBackups()
          }) }, "undo"))), "")),
      el("div", { class: "columns" },
        el("div", { class: "stack" },
          section("saved backups", backups.length, rows(backups.map((b) =>
            el("li", {},
              el("span", { class: "grow" }, when(b.created), " ", el("span", { class: "faint" }, `· ${count(b.count, "file")}, ${size(b.bytes)}`)),
              BACKUP_KINDS[b.kind] && el("span", { class: "pill" }, BACKUP_KINDS[b.kind]),
              el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "checking…", () => showRestore(b)) }, "preview restore"),
            )), "none yet. make your first one ^^"))),
        el("div", { class: "stack" },
          section("where they are", undefined,
            el("p", { class: "path" }, dir),
            el("p", { class: "sub" }, "one is made automatically the first time you open studio each day, if something changed. you can choose another folder in settings. nothing here is ever deleted automatically."))),
      ),
    ),
  )
}

async function showRestore(backup) {
  const plan = await api(`/api/backups/${backup.id}`)
  if (location.hash !== "#/backups") return
  const total = plan.add.length + plan.replace.length
  const button = el("button", { class: "btn lav", type: "button", disabled: true, onclick: (e) => act(e.target, "restoring…", async () => {
    const result = await send(`/api/backups/${backup.id}/restore`, { token: plan.token, confirm: true })
    await showBackups()
    notice(`restored ${count(result.restored, "file")}. what was there before is saved as a safety copy.`)
  }) }, "restore")

  $("#main").replaceChildren(
    el(
      "div",
      { class: "page narrow" },
      el("header", {}, el("button", { class: "back", type: "button", onclick: showBackups }, "← backups"), el("h1", {}, "restore preview"),
        el("p", { class: "soft" }, `backup from ${when(plan.created)}. checksums are fine. nothing has changed yet.`)),
      total === 0
        ? el("p", { class: "empty" }, "every file in this backup already matches. nothing to restore.")
        : el("div", { class: "stack" },
            el("div", {},
              fileList("will be replaced", plan.replace, true),
              fileList("will be added back", plan.add, true),
              fileList("newer files, left as they are", plan.untouched, false),
              el("p", { class: "sub" }, `${count(plan.same, "file")} already match. a restore never deletes anything, and makes a safety copy first.`)),
            el("label", { class: "confirm" },
              el("input", { type: "checkbox", onchange: (e) => (button.disabled = !e.target.checked) }),
              plan.replace.length ? `yes, overwrite ${count(plan.replace.length, "file")} with the older copy` : `yes, add ${count(plan.add.length, "file")} back`),
            el("div", {}, button)),
    ),
  )
}

const UNSAVED = { competitions: ["saving your competitions", "#/competitions"], practice: ["saving your practice", "#/practice"], calendar: ["saving your calendar", "#/calendar"], media: ["changing your images", "#/media"], import: ["making drafts from a document", "#/import"] }

async function showDashboard() {
  const [data, found, google] = await Promise.all([api("/api/dashboard"), api("/api/upcoming").catch(() => null), api("/api/google").catch(() => null)])
  if (route !== "#/") return
  const banners = [
    data.interrupted && interrupted(),
    data.unsaved && el("div", { class: "banner", role: "alert" }, el("span", { class: "grow" }, `${UNSAVED[data.unsaved][0]} was interrupted.`), el("button", { class: "btn", type: "button", onclick: () => go(UNSAVED[data.unsaved][1]) }, "have a look")),
  ]
  const ahead = found && comingUp(found, () => openThen("#/calendar/upcoming", () => editForm()), google)
  $("#main").replaceChildren(homePage(data, { cat: pixelCat(), banners, ahead, backUp: backupButton("back up", showDashboard) }))
  wakeCat()
  const broken = await interruptedPublish(showDashboard)
  if (broken && route === "#/") $("#main .page").prepend(broken)
}

const message = (text, backups) => $("#main").replaceChildren(el("p", { class: "soft state" }, text, backups && backupsLink()))
const LOCKED = document.documentElement.dataset.desktop === undefined
  ? "studio is locked. press enter in the terminal for a new link."
  : "studio is locked. close this window, then open rinverse Studio again."

function closeEditor() {
  editor?.destroy()
  editor = null
  document.body.classList.remove("editing")
  document.body.classList.toggle("reviewing", /^#\/(history|review|unpublish)\//.test(location.hash))
  root.classList.remove("focus")
}

onLocked(() => {
  // whatever was searched or offered goes first
  closeAssist()
  // with a write-up open, the text stays on screen
  if (editor) return (clearNav(), editor.locked())
  clearNav()
  message(LOCKED)
})

/** something to open once a page is there, so it is never opened over unsaved words */
let waiting = null
const openThen = (to, run) => {
  if (route === to) return run()
  waiting = { to, run }
  go(to)
}

/** the last page that finished drawing, and what it put there */
let drawn = {}

async function show() {
  closeAssist()
  closeEditor()
  guard.dirty = () => false
  // the import desk and a phone-width window need the room. your own choice comes back afterwards
  desk = /^#\/(import|quick)\/./.test(route) || matchMedia("(max-width: 700px)").matches
  collapse(desk || localStorage.getItem("studio-sidebar") === "collapsed")
  sidebar()
  const showing = route
  try {
    if (route.startsWith("#/edit/")) editor = await openEditor(decodeURIComponent(route.slice(7)))
    else if (route.startsWith("#/history/")) await historyPage(decodeURIComponent(route.slice(10)))
    else if (route.startsWith("#/review/")) await reviewPage(decodeURIComponent(route.slice(9)))
    else if (route.startsWith("#/unpublish/")) await reviewPage(decodeURIComponent(route.slice(12)), true)
    else if (route === "#/writeups") await writeupsPage()
    else if (route === "#/batch") await batchPage()
    else if (route === "#/publishing") await publishingPage()
    else if (route === "#/new") await newWriteup()
    else if (route === "#/capture") await capturePage()
    else if (route === "#/import") await importPage(pixelCat)
    else if (route.startsWith("#/quick/")) await quickPage(route.slice(8))
    else if (route.startsWith("#/import/")) editor = await openImport(route.slice(9), (opened) => (editor = opened))
    else if (route === "#/competitions") await competitionsPage()
    else if (route === "#/competitions/new") await newCompetition()
    else if (route === "#/competitions/add") await addSolvesPage()
    else if (/^#\/competition\/[^/]+\/add$/.test(route)) await addSolvesPage(decodeURIComponent(route.split("/")[2]))
    else if (/^#\/competition\/[^/]+\/ctfd$/.test(route)) await addSolvesPage(decodeURIComponent(route.split("/")[2]), true)
    else if (route.startsWith("#/competition/")) await competitionPage(decodeURIComponent(route.slice(14)))
    else if (route === "#/practice") await practicePage()
    else if (route === "#/practice/archive") await archivePage()
    else if (route.startsWith("#/record/")) await recordPage(route)
    else if (route === "#/practice/new") await newPlatform()
    else if (route === "#/practice/add") await addPracticePage()
    else if (route === "#/practice/backlog") await backlogPage()
    else if (route === "#/practice/sync") await syncPage()
    else if (route.startsWith("#/practice/sync/")) await syncReviewPage(decodeURIComponent(route.slice(16)))
    else if (/^#\/platform\/[^/]+\/add$/.test(route)) await addPracticePage(decodeURIComponent(route.split("/")[2]))
    else if (route.startsWith("#/platform/")) await platformPage(decodeURIComponent(route.slice(11)))
    else if (route.startsWith("#/calendar")) await calendarPage()
    else if (route === "#/media") await mediaPage()
    else if (route === "#/media/unused") await unusedPage()
    else if (route.startsWith("#/media/")) await mediaImagePage(decodeURIComponent(route.slice(8)))
    else if (route.startsWith("#/statistics")) await statisticsPage()
    else if (/^#\/site(\/|$)/.test(route)) await sitePage()
    else if (route === "#/backups") await showBackups()
    else if (/^#\/help(\/|$)/.test(route)) helpPage()
    else if (/^#\/settings(\/|$)/.test(route)) await settingsPage()
    else await showDashboard()
    if (showing !== route) {
      // you went on while this one was still loading. only if it drew over the newer page is that one drawn again.
      // nothing below is for a page you left: what you asked for waits for its own page
      const over = drawn.route === route && drawn.node !== $("#main").firstChild && ![showing, route].some((r) => /^#\/(edit|import)\//.test(r))
      return over ? show() : undefined
    }
    drawn = { route, node: $("#main").firstChild }
    wakeCat()
    placeHelp(route)
    const next = waiting
    waiting = null
    if (next?.to === route) await next.run()
  } catch (error) {
    if (showing === route && error.status !== 401) message(`something went wrong: ${error.message}`, error.backups)
  }
}

async function mayLeave() {
  if (editor) return editor.leave()
  return !guard.dirty() || confirmation("leave without saving?", "what you changed on this page is not saved yet.", "leave")
}

async function navigate() {
  if (location.hash.includes("code=")) return open()
  const next = location.hash || "#/"
  if (next === route || !signedIn()) return
  // unsaved words are saved first, or you are asked
  if (!(await mayLeave())) {
    waiting = null
    return history.replaceState(null, "", route)
  }
  route = next
  await show()
}

async function open() {
  // the code leaves the address bar before anything else happens
  const code = location.hash.match(/code=([\w-]+)/)?.[1]
  history.replaceState(null, "", `/${route}`)
  try {
    if (code) {
      try {
        const fresh = await api("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })
        signIn({ token: fresh.token, csrf: fresh.csrf })
        // a new link is you being here. an idle time from before must not lock it straight away
        active()
        if (fresh.backupError) alert(`the automatic backup did not work: ${fresh.backupError}`)
      } catch (error) {
        // an old link in a tab that is still signed in is fine
        if (error.status !== 401 || !signedIn()) throw error
      }
    }
    if (!signedIn()) return message(LOCKED)
    await api("/api/session")
    take(await api("/api/settings/start"))
    // only with a new link: a reload stays where you are
    if (code && !editor && route === "#/" && prefs.general.startPage !== "dashboard") {
      route = `#/${prefs.general.startPage}`
      history.replaceState(null, "", `/${route}`)
    }
    unveil()
    active()
    Object.assign(art, await api("/api/art"))
    inStep()
    // signing in again with a write-up open: carry on where you were
    if (editor) {
      sidebar()
      await editor.resume()
      return placeHelp(route)
    }
    await show()
    // off unless you turned it on. the page is there already, so nothing waits for it
    lookForUpdates().catch(() => {})
  } catch (error) {
    if (error.status === 401) message(LOCKED)
    else message(`something went wrong: ${error.message}`, error.backups)
  }
}

function collapse(on) {
  root.classList.toggle("collapsed", on)
  $("#collapse").textContent = on ? "»" : "«"
  $("#collapse").setAttribute("aria-label", on ? "expand sidebar" : "collapse sidebar")
}

$("#collapse").addEventListener("click", () => {
  const on = !root.classList.contains("collapsed")
  // the width only slides when you fold it yourself, not on a new page or a smaller window
  root.classList.add("folding")
  setTimeout(() => root.classList.remove("folding"), 250)
  collapse(on)
  if (!desk) localStorage.setItem("studio-sidebar", on ? "collapsed" : "expanded")
})
function theme() {
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches
  root.dataset.theme = dark ? "light" : "dark"
  localStorage.setItem("studio-theme", root.dataset.theme)
  editor?.theme()
}
async function askToLock() {
  if (!(await mayLeave())) return
  await lock()
}
$("#theme").addEventListener("click", theme)
$("#create").addEventListener("click", openCreate)
$("#find").addEventListener("click", openSearch)
setUp({ theme, lock: askToLock, then: openThen })
$("#lock").addEventListener("click", askToLock)

/* nobody here for a while: saved, locked, and off the screen */

const ACTIVE = "studio-active"
let pinged = Date.now()
let locking = false
const unveil = () => $("#veil")?.remove()
const idle = () => Date.now() - Number(localStorage.getItem(ACTIVE) ?? 0)
const limit = () => prefs.privacy.lockMinutes * 60_000
/** every tab says when you were last here, so one you are not looking at does not lock you out */
function active() {
  localStorage.setItem(ACTIVE, String(Date.now()))
}
async function watch() {
  if (!signedIn() || locking) return
  if (idle() > limit()) {
    locking = true
    const kept = editor ? await Promise.resolve(editor.save()).catch(() => false) : true
    // what could not be saved stays in this tab, covered
    if (kept) await lock()
    else {
      await send("/api/session/end", {}).catch(() => {})
      signOut()
      editor.locked()
    }
    for (const open of document.querySelectorAll("dialog[open]")) open.leave ? open.leave(null) : open.remove()
    unveil()
    document.body.append(el("div", { id: "veil", role: "alert" }, el("p", { class: "soft" }, `nothing happened for a while, so ${LOCKED}`)))
    locking = false
  } else if (Date.now() - pinged > 30_000 && idle() < 30_000) {
    // reading and typing count too, also when nothing is asked from the server
    pinged = Date.now()
    api("/api/session").catch(() => {})
  }
}
for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) {
  addEventListener(type, () => {
    if (!signedIn() || idle() < 5000) return
    // back after a long time: locked first, whatever was pressed
    if (idle() > limit()) return void watch()
    active()
  }, { capture: true, passive: true })
}
setInterval(watch, 10_000)
document.addEventListener("visibilitychange", () => document.hidden || watch())
addEventListener("beforeunload", (e) => guard.dirty() && e.preventDefault())

async function lock() {
  await send("/api/session/end", {}).catch(() => {})
  signOut()
  closeEditor()
  guard.dirty = () => false
  clearNav()
  message(LOCKED)
}
// pick up changes made in your editor or the commands
addEventListener("focus", () => {
  if (!signedIn()) return
  if (editor) editor.check()
  else if (route === "#/") showDashboard().catch(() => {})
  // also when it became the next day meanwhile
  else if (route.startsWith("#/calendar/upcoming")) refreshUpcoming().catch(() => {})
  else if (route.startsWith("#/calendar")) refreshCalendar().catch(() => {})
  else if (route === "#/media") refreshMedia().catch(() => {})
  else if (route.startsWith("#/statistics")) refreshStatistics().catch(() => {})
})
addEventListener("hashchange", navigate)
// google calendar is read when studio opens and every so often after that
const inStep = keepInStep(() => {
  if (editor) return
  if (route.startsWith("#/calendar/upcoming")) refreshUpcoming(true).catch(() => {})
  else if (route.startsWith("#/calendar")) refreshCalendar(true).catch(() => {})
  else if (route === "#/" && !document.querySelector("dialog")) showDashboard().catch(() => {})
})
// reminders become due while you sit on the page
setInterval(() => {
  if (!signedIn() || document.hidden || editor) return
  if (route.startsWith("#/calendar/upcoming")) refreshUpcoming().catch(() => {})
}, 60_000)

watchPages($("#main"))
watchDrops()
collapse(root.classList.contains("collapsed"))
open()
