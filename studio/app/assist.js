// + create, the search, and help. They are dialogs over whatever page you are on:
// going somewhere still goes through the same door, which saves or asks first.
import { api, art, count, drawing, el, $, go, moveTo, notice, remember, send, signedIn } from "./ui.js"
import { ANSWERS, CREATE, PAGE_HELP, TOPICS } from "./help-text.js"
import { FIXED, search } from "./search.js"
import { pageOf } from "./nav.js"
import { steps } from "./welcome.js"
import { editForm } from "./upcoming.js"
import { newProject } from "./site.js"

/** what only the shell can do */
let shell = { theme: () => {}, lock: () => {}, then: (route) => go(route) }
export const setUp = (hooks) => (shell = hooks)

export const closeAssist = () => {
  for (const box of document.querySelectorAll("dialog.assist")) box.remove()
}
/** nothing opens while locked, or over a form that waits for an answer */
const free = () => signedIn() && !document.querySelector("dialog[open]:not(.assist)")

function panel(kind, label, ...children) {
  closeAssist()
  const before = document.activeElement
  const box = el("dialog", { class: `assist ${kind}`, "aria-label": label }, ...children)
  box.addEventListener("click", (e) => e.target === box && box.close())
  box.addEventListener("close", () => {
    box.remove()
    if (before?.isConnected) before.focus?.()
  })
  document.body.append(box)
  box.showModal()
  return box
}
const head = (title, line) =>
  el("div", { class: "assist-head" }, el("div", {}, el("h2", {}, title), line && el("p", { class: "soft" }, line)),
    el("button", { class: "quiet", type: "button", "aria-label": "close", onclick: closeAssist }, "✕"))
/** a link that also closes the panel, when it leads to where you already are */
const to = (label, route, cls = "btn") => el("a", { class: cls, href: route, onclick: closeAssist }, label)
const choice = (icon, title, about, onclick, id) =>
  el("li", {}, el("button", { type: "button", "data-create": id, onclick }, drawing("icon", art.icons[icon]), el("span", {}, el("b", {}, title), el("small", {}, about))))

/* create */

const leave = (route) => () => (closeAssist(), go(route))
const CREATORS = {
  practice: leave("#/record/practice"),
  writeup: leave("#/new"),
  capture: leave("#/capture"),
  import: leave("#/import"),
  upcoming: () => (closeAssist(), shell.then("#/calendar/upcoming", () => editForm())),
  project: () => (closeAssist(), shell.then("#/site/projects", () => newProject())),
  old: leave("#/record/archive"),
  competition: () => panel("narrow-panel", "a competition", head("a competition", "which do you have?"),
    el("ul", { class: "choices" },
      choice("trophy", "add what I solved", "pick the competition, or name a new one.", leave("#/competitions/add")),
      choice("pwn", "record the event only", "name, dates, rank. no solves yet.", leave("#/competitions/new")),
      choice("rev", "i solved it after the event", "that is the ctf archive. it counts as practice.", leave("#/record/archive")))),
  media: async () => {
    const [{ docs }, { importPictures, picturePicker }] = await Promise.all([api("/api/media"), import("./media-tools.js")])
    // drafts first: that is where a new picture usually goes
    const shown = [...docs].sort((a, b) => Number(a.status === "published") - Number(b.status === "published")).slice(0, 8)
    const add = (doc) => picturePicker(async (files) => {
      try {
        const done = await importPictures(files, { docs, doc })
        if (!done) return
        await moveTo(`#/edit/${done.doc}`)
        notice(`${count(done.items.length, "image")} saved next to this write-up. next: put ${done.items.length === 1 ? "it" : "them"} where ${done.items.length === 1 ? "it belongs" : "they belong"} with the image button.`)
      } catch (error) {
        if (error.status !== 401) notice(error.message, true)
      }
    }).click()
    panel("narrow-panel", "add media", head("which write-up is it for?", "choose it, then choose your pictures. you name and check them before anything is saved."),
      shown.length
        ? el("ul", { class: "choices" }, shown.map((d) => choice("page", d.title, `${d.group}${d.status === "published" ? " · published" : " · draft"}`, () => (closeAssist(), add(d.id)), d.id)))
        : el("p", { class: "empty" }, "no write-ups yet. a picture needs one to live next to."),
      el("div", { class: "actions" }, to("new write-up", "#/new", shown.length ? "btn" : "btn solid"), to("all media", "#/media")))
  },
}

export function openCreate() {
  if (!free()) return
  panel("narrow-panel create-panel", "create", head("what happened?", "pick the closest. nothing is saved yet."),
    el("ul", { class: "choices" }, CREATE.map((c) => choice(c.icon, c.title, c.about, () => run(`create:${c.id}`), c.id))))
}

/* search */

const RECENT = "studio-recent"
const recent = () => remember.get(RECENT, []).filter((id) => typeof id === "string")

const DO = {
  "do:theme": () => (closeAssist(), shell.theme()),
  "do:lock": () => (closeAssist(), shell.lock()),
  "do:welcome": () => openWelcome(),
  "do:backup": async () => {
    closeAssist()
    const { count: n } = await send("/api/backups", {})
    notice(`backed up ${count(n, "file")}.`)
  },
}

/** every action and page by its id; records only by where they lead */
function run(id, route) {
  if (FIXED.some((x) => x.id === id)) remember.set(RECENT, [id, ...recent().filter((x) => x !== id)].slice(0, 5))
  const failed = (error) => error.status !== 401 && notice(error.message, true)
  if (id?.startsWith("create:")) return Promise.resolve(CREATORS[id.slice(7)]()).catch(failed)
  if (DO[id]) return Promise.resolve(DO[id]()).catch(failed)
  closeAssist()
  go(route)
}

export function openSearch() {
  if (!free()) return
  const input = el("input", { type: "search", role: "combobox", "aria-expanded": "true", "aria-controls": "hits", "aria-label": "search studio", placeholder: "what are you looking for? try “lomba” or “not showing on website”", autocomplete: "off", spellcheck: "false" })
  const list = el("div", { id: "hits", role: "listbox", "aria-label": "results" })
  const state = el("p", { class: "faint assist-state", role: "status" }, "reading your records…")
  const box = panel("search-panel", "search", input, list, state, el("p", { class: "faint keys" }, "↑ ↓ move · enter open · esc close"))
  let records = []
  let at = 0
  let options = []

  const select = (next) => {
    at = options.length ? (next + options.length) % options.length : 0
    options.forEach((o, i) => o.node.setAttribute("aria-selected", String(i === at)))
    options[at]?.node.scrollIntoView({ block: "nearest" })
    input.setAttribute("aria-activedescendant", options[at]?.node.id ?? "")
  }
  function paint() {
    const query = input.value.trim()
    let groups
    if (query) groups = search(query, [...FIXED, ...records])
    else {
      const seen = recent().flatMap((id) => FIXED.find((x) => x.id === id) ?? [])
      groups = [["recent", seen], ["actions", FIXED.filter((x) => x.group === "actions" && !seen.includes(x)).slice(0, 8 - seen.length)]].filter(([, items]) => items.length)
    }
    options = []
    list.replaceChildren(...groups.map(([group, items]) => el("div", { class: "hit-group", role: "group", "aria-label": group }, el("h3", { "aria-hidden": "true" }, group),
      items.map((item) => {
        const n = options.length
        const node = el("button", { class: "hit-row", type: "button", role: "option", id: `hit-${n}`, tabindex: "-1", onclick: () => run(item.id, item.to), onmousemove: () => at !== n && select(n) }, el("b", {}, item.title), el("small", {}, item.detail))
        options.push({ node, item })
        return node
      }))))
    if (query && !options.length) {
      list.replaceChildren(el("div", { class: "no-hits" }, el("p", {}, `nothing called “${query}”.`), el("p", { class: "soft" }, "try what you want to do: write, add a solve, publish, backup."),
        el("div", { class: "actions" }, el("button", { class: "btn", type: "button", onclick: () => (closeAssist(), openCreate()) }, "+ create"), to("help center", "#/help"))))
    }
    select(0)
  }
  input.addEventListener("input", paint)
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      select(at + (e.key === "ArrowDown" ? 1 : -1))
    } else if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault()
      const hit = options[at]?.item
      if (hit) run(hit.id, hit.to)
    }
  })
  paint()
  input.focus()
  api("/api/search").then((found) => {
    // closed, or locked, while it was being read
    if (!box.isConnected || !signedIn()) return
    records = found.items
    state.textContent = found.problems.length ? `could not read ${found.problems.join(", ")}. the rest is searched.` : ""
    if (input.value.trim()) paint()
  }).catch((error) => (state.textContent = error.status === 401 ? "" : "your records could not be read. pages and actions still work."))
}

/* help */

export function openWelcome() {
  if (!free()) return
  panel("narrow-panel welcome-panel", "welcome", head("what you can do here", "pick one, or close this and look around."), steps(closeAssist))
}

const facts = (pairs) => el("dl", { class: "help-facts" }, pairs.map(([term, text]) => el("div", {}, el("dt", {}, term), el("dd", {}, text))))
const answer = (a, open) =>
  el("details", { class: "answer", open }, el("summary", {}, a.q), el("ol", {}, a.steps.map((s) => el("li", {}, s))), to(`${a.next[0]} →`, a.next[1], "back"))

export function openHelp(page) {
  if (!free()) return
  const name = PAGE_HELP[page] ? page : pageOf(location.hash || "#/")
  const h = PAGE_HELP[name]
  panel("help-panel", `help: ${name}`, head(name, h.what),
    el("h3", {}, "what you can do"), el("ul", { class: "can" }, h.can.map((c) => el("li", {}, c))),
    el("h3", {}, "to start"), el("p", {}, h.start),
    el("h3", {}, "change or remove"), el("p", {}, h.edit),
    el("h3", {}, "if you made a mistake"), el("p", {}, h.undo),
    el("details", {}, el("summary", {}, "what counts, and what becomes public"), facts([["statistics", h.counts], ["public", h.public]])),
    el("h3", {}, "where to next"), el("div", { class: "actions" }, h.next.map(([label, route]) => to(label, route)), to("help center", "#/help", "back")))
}

export function helpPage() {
  const chosen = ANSWERS[Number(location.hash.match(/^#\/help\/(\d+)$/)?.[1] ?? NaN)]
  const box = el("div", { class: "answers" })
  const paint = (query) => {
    const found = query ? (search(query, ANSWERS.map((a, i) => ({ group: "help", title: a.q, words: `${a.words} ${a.steps.join(" ")}`, i })), ANSWERS.length)[0]?.[1] ?? []).map((x) => ANSWERS[x.i]) : ANSWERS
    // searching: best first. otherwise under their headings
    box.replaceChildren(...(!found.length ? [el("p", { class: "empty" }, "no guide like that yet. try fewer words.")]
      : query ? found.map((a) => answer(a, a === chosen))
      : TOPICS.map(([topic, title]) => el("section", {}, el("h3", {}, title), found.filter((a) => a.topic === topic).map((a) => answer(a, a === chosen))))))
  }
  paint("")
  $("#main").replaceChildren(el("div", { class: "page narrow help-center" },
    el("header", {}, el("h1", {}, "help"), el("p", { class: "soft" }, "step by step, kept inside studio. works offline.")),
    el("div", { class: "actions" }, el("button", { class: "btn", type: "button", id: "show-welcome", onclick: openWelcome }, "show the welcome")),
    el("input", { type: "search", "aria-label": "search help", placeholder: "what are you trying to do? english or indonesia", oninput: (e) => paint(e.target.value) }),
    el("section", {}, el("h2", {}, "guides"), box),
    el("section", {}, el("h2", {}, "page by page"), Object.entries(PAGE_HELP).filter(([n]) => n !== "help").map(([n, h]) =>
      el("details", {}, el("summary", {}, n), el("p", {}, h.what), facts([["you can", h.can.join(" · ")], ["start", h.start], ["change", h.edit], ["mistakes", h.undo], ["statistics", h.counts], ["public", h.public]])))),
    el("section", {}, el("h2", {}, "shortcuts, all optional"), facts([["ctrl+k", "search. inside a write-up's text it makes a link instead."], ["/", "search, when you are not typing"], ["c", "create, when you are not typing"], ["?", "help for this page, when you are not typing"], ["esc", "close"]]))))
  if (chosen) box.querySelector("details[open]")?.scrollIntoView({ block: "center" })
}

/** the ? of the page you are on: in the editor's bar, or in the corner */
export function placeHelp(route) {
  $("#page-help")?.remove()
  if (!signedIn()) return
  const bar = $(".editor-top")
  const page = /^#\/(edit|import\/)/.test(route) && bar ? "editor" : pageOf(route)
  const button = el("button", { id: "page-help", class: bar ? "help-dot" : "help-dot corner", type: "button", "aria-label": `help for ${page}`, title: "help for this page", onclick: () => openHelp(page) }, "?")
  ;(bar ?? document.body).append(button)
}

/* optional keys. anything that already used one, the editor's ctrl+k first of all, keeps it */
addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.isComposing) return
  // quick capture, from anywhere, also mid-sentence
  if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.code === "KeyC") {
    if (!free() || !signedIn()) return
    e.preventDefault()
    return go("#/capture")
  }
  const typing = e.target.closest?.("input, textarea, select, [contenteditable], .cm-editor")
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === "KeyK") {
    if (e.target.closest?.(".cm-editor") || !free()) return
    e.preventDefault()
    return openSearch()
  }
  if (e.ctrlKey || e.metaKey || e.altKey || typing || document.querySelector("dialog[open]") || !signedIn()) return
  if (e.key === "/") (e.preventDefault(), openSearch())
  else if (e.key === "c") (e.preventDefault(), openCreate())
  else if (e.key === "?") (e.preventDefault(), openHelp())
})
