// Practice: the platforms, one of them, and what you solved there.
import { act, ago, api, art, count, drawing, el, $, go, moveTo, notice, section, send, when } from "./ui.js"
import { prefs } from "./prefs.js"
import { zoneLabel } from "../../src/lib/time.ts"
import { dateInput, prettyDay } from "./parts.js"
import { CATEGORIES } from "./writeups.js"
import { modal, review, savedNotice } from "./save-preview.js"
import { interrupted, picker } from "./competitions.js"
import { SAME } from "./entry-table.js"
import { OTHER, rowOf } from "../services/practice/rows.ts"
import { recordRoute } from "./record.js"

export const load = () => api("/api/practice")
const on = (route) => location.hash === route
const icon = (name) => drawing("icon", art.icons[name])
const faint = (text) => el("span", { class: "faint" }, text)

/** how a platform is tracked, in a word and in a sentence */
export const METHODS = {
  individual: ["one by one", "every solve is a row here, and the total is how many there are"],
  manual: ["by hand", "for a platform nothing can sync with: you write down what you solved"],
  aggregate: ["a total", "the platform's own number counts. solves you list in detail are part of it"],
  synced: ["synced", "the platform is asked, and you confirm what is new. you can add notes, tags and links"],
}
const day = (n) => count(n, "active day")
/** what is in the calendar, which is not always every solve */
const dates = (p) => (p.heat ? `${p.heat.count} on ${day(p.heat.days)}` : p.dated ? `${p.dated} on ${day(p.days)}` : "")
/** why the two numbers of a platform are not the same, when they are not */
const gap = (p) => {
  if (p.heat) return p.heat.count === p.total ? "" : `its calendar and its list count apart (${p.heat.count} and ${p.total})`
  return p.dated && p.dated < p.total ? `${p.total - p.dated} more ${p.total - p.dated === 1 ? "has" : "have"} no known day` : ""
}
const words = (data) => el("details", { id: "words" }, el("summary", {}, "what these words mean"),
  el("dl", {}, [
    ["solve", "one challenge or lab. it counts once, however often you come back to it."],
    ["in the calendar", "solves with a known day. the others count too, they are just on no day."],
    ["active day", "a day with at least one of them. three solves on one day are one active day."],
    ["last sync", "when you were last up to date with the platform, from here or the terminal."],
    ["last updated", "when you last changed the list here. it says nothing about the platform."],
    ...(data.platforms.some((p) => p.heat) ? [["picoctf", "gives two things that are not the same: the list of challenges you solved, and a calendar that only says how many per day. they can differ, and studio shows both as they are."]] : []),
  ].flatMap(([word, text]) => [el("dt", {}, word), el("dd", {}, text)])))

/** goes to another page, and waits until it is there: a message belongs on the new one */
export { moveTo }

/** one change, looked at first. what only you can know is asked before the numbers are shown */
export async function change(op, data, { title, label = "save", text, again, after = again }) {
  let done
  try {
    for (;;) {
      const { preview } = await send("/api/practice/plan", { op, base: data.base })
      const single = op.type === "todo-solve" || ((op.type === "add" || op.type === "archive") && op.rows?.length === 1)
      const open = single && preview.rows.find((r) => r.state === "decide")
      if (!open) break
      const same = open.ask !== "covered"
      let answer = ""
      const sure = await modal(same ? "is it the same one?" : "is it in the total already?", el("div", { class: "form" },
        el("p", { class: "soft" }, same ? `${open.why}: ${open.recorded}` : open.why),
        picker("your answer", "", open.ask === "elsewhere" ? [["", "what now?"], ["skip", "same one: don't add it"], ["add", "different: add it anyway"]] : same ? SAME("decide") : COVERED, (v) => (answer = v))),
        { label: "go on", run: () => { if (!answer) throw new Error("choose one first"); return true } })
      if (!sure) return false
      const key = same ? "decision" : "covered"
      op = op.type === "todo-solve" ? { ...op, [key]: answer } : { ...op, rows: [{ ...op.rows[0], [key]: answer }] }
    }
    done = await review(op, data.base, title, label, "practice")
  } catch (error) {
    if (error.status !== 409) throw error
    await again()
    return void notice(`${error.message}. this page is up to date again.`, true)
  }
  if (!done) return false
  await again(done)
  savedNotice(text, done, after)
  return done
}

/** for what moves no number and no public file, like a backlog: saved at once, with undo. anything else is shown first */
export async function quick(op, data, options) {
  const planned = await send("/api/practice/plan", { op, base: data.base })
  const { preview } = planned
  const moves = preview.visible || preview.platforms.length || preview.totals.all[0] !== preview.totals.all[1]
  if (moves || preview.errors.length || preview.warnings.length) return change(op, data, options)
  if (planned.empty) return void notice(preview.rows.some((r) => r.state === "skip") ? "that is already there." : "nothing to change.")
  const done = await send("/api/practice/save", { op, base: data.base, token: planned.token, confirm: true })
  await options.again(done)
  const skipped = preview.rows.filter((r) => r.state === "skip").length
  savedNotice(`${options.text}${skipped ? ` ${skipped} already there.` : ""}`, { ...done, where: "practice" }, options.again)
  return done
}
export const COVERED = [["", "is it in the total?"], ["in", "yes, already counted"], ["new", "no, it is new"]]

const lostBanner = (p) => el("div", { class: "banner", role: "alert" },
  el("span", { class: "grow" }, `your private list of ${p.name} has ${p.total} solves, and the website has ${p.lost}. bring the list back before you change it.`),
  el("button", { class: "btn", type: "button", onclick: () => go("#/backups") }, "open backups"))

/** `folded`: on a page that is not about those platforms, their warnings wait behind one line */
export const banners = (data, again, { folded } = {}) => {
  const lost = data.platforms.filter((p) => p.lost)
  return [
    interrupted(data, again, "practice"),
    folded && lost.length
      ? el("details", { class: "lost-lists" }, el("summary", {}, `${count(lost.length, "other platform list")} ${lost.length === 1 ? "needs" : "need"} a look`), lost.map(lostBanner))
      : lost.map(lostBanner),
  ].flat()
}
export const tabs = (data, here) => el("nav", { class: "tabs", "aria-label": "practice" },
  [["#/practice", "platforms", data.platforms.filter((p) => !p.archive).length], ["#/practice/archive", "ctf archive", data.platforms.filter((p) => p.archive).reduce((n, p) => n + p.total, 0)], ["#/practice/backlog", "backlog", data.backlog.filter((t) => t.status !== "solved" || t.revisit).length], ["#/practice/sync", "sync"]]
    .map(([to, label, n]) => el("a", { href: to, "aria-current": to === here ? "page" : undefined }, label, " ", n !== undefined && faint(String(n)))))

/* the list */

const filter = { query: "", method: "all", sort: "solves" }
const SORTS = { solves: (a, b) => b.total - a.total, name: () => 0, date: (a, b) => latest(b).localeCompare(latest(a)) }
const latest = (p) => p.items.map((i) => i.day ?? "").sort().at(-1) ?? ""
const freshness = (p) => (p.synced ? [`last sync ${ago(p.synced)}`, p.synced] : p.updated ? [`updated ${p.updated.length > 10 ? ago(p.updated) : prettyDay(p.updated)}`, p.updated] : null)

export async function practicePage() {
  const data = await load()
  if (!on("#/practice")) return
  const list = el("div")
  const found = el("div")
  const shownPublic = data.platforms.filter((p) => p.public).reduce((n, p) => n + p.total, 0)
  const onlyHere = data.platforms.filter((p) => !p.public).reduce((n, p) => n + p.total, 0)

  const row = (p) => {
    const fresh = freshness(p)
    return el("tr", {},
      el("th", { scope: "row" }, el("span", { class: "with-icon" }, icon(p.icon), el("a", { href: `#/platform/${p.id}` }, p.name), !p.public && el("span", { class: "pill" }, "private"))),
      el("td", { class: "num", "data-label": "solves" }, String(p.total)),
      el("td", { "data-label": "in the calendar", }, el("div", {}, dates(p) || faint("no dates"), gap(p) && el("span", { class: "gap" }, gap(p)))),
      el("td", { "data-label": "tracked", title: METHODS[p.method][1] }, METHODS[p.method][0]),
      el("td", { "data-label": "up to date" }, fresh ? el("span", { title: fresh[1] }, fresh[0]) : faint("unknown")),
      el("td", { class: "end" }, p.kind === "synced" ? el("button", { class: "back", type: "button", disabled: Boolean(data.pending), "aria-label": `sync ${p.name}`, onclick: () => go("#/practice/sync") }, "sync") : el("button", { class: "back", type: "button", disabled: Boolean(data.pending || p.lost), "aria-label": `add solves to ${p.name}`, onclick: () => go(`#/platform/${p.id}/add`) }, "add solves")))
  }
  function draw() {
    const q = filter.query.trim().toLowerCase()
    const shown = data.platforms.filter((p) => !p.archive && (filter.method === "all" || p.method === filter.method))
    const named = shown.filter((p) => !q || p.name.toLowerCase().includes(q)).sort((a, b) => SORTS[filter.sort](a, b) || a.name.localeCompare(b.name))
    const solves = q ? shown.flatMap((p) => p.items.filter((i) => `${i.name} ${i.category} ${(i.tags ?? []).join(" ")}`.toLowerCase().includes(q)).map((i) => [p, i])) : []
    list.replaceChildren(named.length
      ? el("table", { class: "records" },
          el("thead", {}, el("tr", {}, ["platform", "solves", "in the calendar", "tracked", "up to date", ""].map((h) => el("th", { scope: "col", class: h === "solves" ? "num" : undefined }, h)))),
          el("tbody", {}, named.map(row)))
      : solves.length ? "" : el("p", { class: "empty" }, data.platforms.length ? "nothing matches that." : "no practice yet. add the first platform ^^"))
    found.replaceChildren(solves.length ? section("solves with that in them", solves.length, el("ul", {}, solves.slice(0, 12).map(([p, i]) => el("li", {},
      el("a", { class: "grow title", href: `#/platform/${p.id}`, onclick: () => Object.assign(view, { ...FRESH, on: p.id, query: i.name }) }, i.name, " ", faint(`· ${p.name}, ${i.category.toLowerCase()}`)), faint(i.day ? prettyDay(i.day) : "no date")))),
      solves.length > 12 && el("p", { class: "sub" }, `and ${solves.length - 12} more. open a platform to see them all.`)) : "")
  }
  draw()

  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "practice"),
        el("p", { class: "counts" }, [[shownPublic, "on the website"], [onlyHere, "private, only here"], [shownPublic + onlyHere, "practice in all"]].map(([n, label]) => el("span", {}, el("b", {}, String(n)), ` ${label}`))),
        el("p", { class: "hint" }, "competition solves are counted on their own page. names you add here stay on this computer.")),
      el("div", { class: "mini-actions" },
        el("button", { class: "btn", type: "button", disabled: data.pending, onclick: () => go("#/practice/new") }, "add platform"),
        el("button", { class: "btn solid", type: "button", disabled: data.pending, onclick: () => go("#/practice/add") }, "add solves"))),
    banners(data, practicePage), tabs(data, "#/practice"),
    data.platforms.length > 0 && el("div", { class: "filters flat" },
      el("input", { type: "search", placeholder: "search platform, challenge or tag", "aria-label": "search platform, challenge or tag", value: filter.query, oninput: (e) => { filter.query = e.target.value; draw() } }),
      picker("tracked", filter.method, [["all", "tracked any way"], ...Object.entries(METHODS).map(([k, [name]]) => [k, name])], (v) => { filter.method = v; draw() }),
      picker("sort by", filter.sort, [["solves", "most solves"], ["name", "name"], ["date", "newest solve"]], (v) => { filter.sort = v; draw() })),
    list, found,
    data.platforms.length > 0 && words(data),
    versions(data)))
}

const versions = (data) => data.versions.length > 0 && !data.pending &&
  el("details", {}, el("summary", {}, `earlier versions · ${data.versions.length}`),
    el("p", { class: "hint" }, "studio keeps one before every change, per list. you see the difference before anything goes back."),
    el("ul", {}, data.versions.map((v) => el("li", {}, el("span", { class: "grow" }, when(v.at), " ", faint(`· ${v.name}`)),
      el("button", { class: "btn small", type: "button", onclick: (e) => act(e.target, "", () => change({ type: "restore", files: { [v.path]: v.version } }, data, { title: `go back to this version of ${v.name}?`, label: "go back", text: "back to that version.", again: practicePage })) }, "compare")))))

/* the settings of one */

function eventForm(p) {
  const fields = {}
  const now = { event: p.archive.event, year: p.archive.year ?? "", repo: p.archive.repo ?? "", url: p.url ?? "", notes: p.notes ?? "" }
  const text = (key, label, props = {}) => el("div", { class: "field" }, el("label", { for: `p-${key}` }, label),
    el("input", { id: `p-${key}`, value: String(now[key]), ...props, oninput: (e) => (fields[key] = e.target.value.trim()) }))
  return { fields, node: el("div", { class: "form" },
    el("div", { class: "two" }, text("event", "event name", { autofocus: true }), text("year", "year", { inputmode: "numeric" })),
    el("div", { class: "two" }, text("url", "event website", { placeholder: "https://" }), text("repo", "archive or repository", { placeholder: "https://" })),
    el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "p-public", checked: p.public, onchange: (e) => (fields.public = e.target.checked) }), "count its solves on the website"),
    el("p", { class: "hint" }, "off: only you see it. on: numbers per category and the days join one “ctf archive” line. never event or challenge names."),
    el("div", { class: "field" }, el("label", { for: "p-notes" }, "notes, private"), el("textarea", { id: "p-notes", rows: 3, value: now.notes, oninput: (e) => (fields.notes = e.target.value) }))) }
}

function settingsForm(p, { unused = [] } = {}) {
  if (p?.archive) return eventForm(p)
  // your default is only filled in: it is on the form, and in the review
  const fields = !p && prefs.privacy.practicePublic ? { public: true } : {}
  const text = (key, label, props = {}) => el("div", { class: "field" }, el("label", { for: `p-${key}` }, label),
    el("input", { id: `p-${key}`, value: p?.[key] ?? "", ...props, oninput: (e) => (fields[key] = e.target.value.trim()) }))
  const mine = !p || p.kind === "own"
  const looks = el("div", { class: "form" },
    el("div", { class: "field" }, el("label", { for: "p-icon" }, "icon"),
      picker("icon", p?.icon ?? "misc", Object.entries(CATEGORIES).filter(([k]) => k !== "notes"), (v) => (fields.icon = v), { id: "p-icon" })),
    el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "p-public", checked: p ? p.public : fields.public, onchange: (e) => (fields.public = e.target.checked) }), "show it on the website"),
    el("p", { class: "hint" }, "off: only you see it, and it is not in the website's numbers. on: its name, its counts per category and the days, never the names of challenges. an empty one never shows."))
  const total = el("div", { class: "field", hidden: true }, el("label", { for: "p-total" }, "the total it shows you now"),
    el("input", { id: "p-total", inputmode: "numeric", oninput: (e) => (fields.total = e.target.value.trim()) }), el("p", { class: "hint" }, "everything you list later can be part of this number, so nothing counts twice."))
  const known = el("p", { class: "hint", role: "status" })
  const node = el("div", { class: "form" },
    mine ? [text("name", "name", { required: true, autofocus: true, list: "unused-platforms", oninput: (e) => {
      fields.name = e.target.value.trim()
      const built = !p && unused.find((u) => u.name === fields.name.toLowerCase() || u.id === fields.name.toLowerCase())
      looks.hidden = Boolean(built)
      known.textContent = built ? "the website already knows this one: it shows counts only, once something is solved." : ""
    } }), known, el("datalist", { id: "unused-platforms" }, unused.map((u) => el("option", { value: u.name })))] : null,
    p?.kind !== "synced" && p?.method !== "aggregate" && el("div", { class: "field" }, el("label", { for: "p-method" }, "how you track it"),
      picker("how you track it", p?.method ?? "individual", Object.entries(METHODS).filter(([k]) => k !== "synced" && (!p || k !== "aggregate")).map(([k, [name, why]]) => [k, `${name}: ${why}`]), (v) => { fields.method = v; total.hidden = v !== "aggregate" }, { id: "p-method" })),
    !p && total,
    mine && looks,
    el("div", { class: "two" }, text("url", "official website", { placeholder: "https://" }), text("profile", "your profile there, private", { placeholder: "https://" })),
    text("username", "username, private", { autocomplete: "off" }),
    el("div", { class: "field" }, el("label", { for: "p-notes" }, "notes, private"), el("textarea", { id: "p-notes", rows: 3, value: p?.notes ?? "", oninput: (e) => (fields.notes = e.target.value) })))
  return { node, fields }
}

export async function newPlatform() {
  const data = await load()
  if (!on("#/practice/new")) return
  if (data.pending) return go("#/practice")
  const form = settingsForm(null, data)
  const button = el("button", { class: "btn solid", type: "submit" }, "review")
  $("#main").replaceChildren(el("div", { class: "page narrow" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/practice") }, "← practice"), el("h1", {}, "add a platform"),
      el("p", { class: "soft" }, `a name is enough. ${prefs.privacy.practicePublic ? "it starts public, as you chose in settings" : "it starts private"}, and studio never signs in anywhere.`)),
    el("form", { class: "form", onsubmit: (e) => {
      e.preventDefault()
      act(button, "", () => change({ type: "platform-add", fields: form.fields }, data, { title: "add this platform?", label: "add it", text: "added.", again: (done) => moveTo(done ? `#/platform/${done.opened}` : "#/practice"), after: () => moveTo("#/practice") }))
    } }, form.node, el("div", {}, button))))
  $("#p-name").focus()
}

/* one platform */

const FRESH = { query: "", category: "all", state: "all", sort: "date" }
const view = { ...FRESH, on: "" }
/** the calendar sends you here for solves without a day */
export const lookAtUndated = (id) => Object.assign(view, FRESH, { on: id, state: "undated" })
const levelsOf = (p) => p.levels ?? [...new Set(p.items.map((i) => i.difficulty).filter(Boolean))]
const STATES = {
  all: ["everything", () => true],
  dated: ["with a date", (i) => i.day],
  undated: ["without a date", (i) => !i.day],
  revisit: ["to revisit", (i) => i.revisit],
  notes: ["with notes", (i) => i.notes],
  writeup: ["with a write-up", (i) => i.writeup],
}

export async function platformPage(id) {
  const route = `#/platform/${id}`
  const data = await load()
  if (!on(route)) return
  const p = data.platforms.find((x) => x.id === id)
  if (!p) return $("#main").replaceChildren(el("div", { class: "page narrow" }, el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/practice") }, "← practice"), el("h1", {}, "that one is not here")),
    el("p", { class: "soft" }, "it may have been removed. earlier versions are at the bottom of the practice page.")))
  if (view.on !== id) Object.assign(view, FRESH, { on: id })
  const again = () => (on(route) ? platformPage(id) : undefined)
  const blocked = Boolean(data.pending || p.lost)
  const synced = p.kind === "synced"
  const picked = new Set()
  const attempt = (e, task) => act(e.currentTarget ?? e.target, "", task)
  const save = (op, title, label, text) => change({ platform: id, ...op }, data, { title, label, text, again })
  const levels = levelsOf(p)
  const levelOptions = (now) => [["", "unknown"], ...[...new Set([...levels, now].filter(Boolean))].map((l) => [l, l.toLowerCase()])]
  const categories = [...new Set(p.items.map((i) => i.category))].sort()

  async function editSolve(s) {
    const row = rowOf(s)
    let { notes = "", revisit = false } = s
    const input = (key, label, props) => el("div", { class: "field" }, el("label", { for: `s-${key}` }, label), el("input", { id: `s-${key}`, ...props, value: row[key], oninput: (e) => (row[key] = e.target.value) }))
    const more = p.archive && { also: (s.also ?? []).join(", "), points: s.points === undefined ? "" : String(s.points), author: s.author ?? "", repo: s.repo ?? "" }
    const extra = (key, label, props) => el("div", { class: "field" }, el("label", { for: `x-${key}` }, label), el("input", { id: `x-${key}`, ...props, value: more[key], oninput: (e) => (more[key] = e.target.value) }))
    const sure = await modal(s.name, el("div", { class: "form" },
      !synced && [input("name", "challenge or lab", { required: true, autofocus: true }),
        el("div", { class: "two" },
          input("category", "category", { list: "known-categories" }),
          p.levels ? el("div", { class: "field" }, el("label", { for: "s-difficulty" }, "difficulty"), picker("difficulty", row.difficulty, levelOptions(row.difficulty), (v) => (row.difficulty = v), { id: "s-difficulty" })) : input("difficulty", "difficulty"),
          input("day", "solved date", { placeholder: "dd/mm/yyyy, or empty", inputmode: "numeric" }), input("time", `time, ${zoneLabel()}`, { placeholder: "14:05" }))],
      el("div", { class: "two" }, input("url", "link", { placeholder: "https://" }), input("tags", "tags", { placeholder: "sqli, blind" })),
      more && [el("div", { class: "two" }, extra("points", "original points", { inputmode: "numeric" }), extra("author", "challenge author")),
        el("div", { class: "two" }, extra("also", "other categories"), extra("repo", "archive or repository link", { placeholder: "https://" }))],
      el("div", { class: "field" }, el("label", { for: "s-notes" }, "notes, private"), el("textarea", { id: "s-notes", rows: 3, value: notes, oninput: (e) => (notes = e.target.value) })),
      more && el("p", { class: "hint" }, "did you solve it while the event was running? ",
        el("button", { class: "back", type: "button", onclick: (e) => { e.target.closest("dialog").leave(null); change({ type: "classify", to: "competition", platform: id, ref: s.ref }, data, { title: "move it to competitions?", label: "move it", text: "moved to competitions.", again }) } }, "move it to competitions")),
      el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: revisit, onchange: (e) => (revisit = e.target.checked) }), "worth another look (it still counts as solved)"),
      el("p", { class: "hint" }, synced ? "the solve itself comes from the sync and stays as it is. what you write here is kept next to it." : `from ${{ table: "a pasted table", backlog: "your backlog", hand: "studio" }[s.from] ?? "the command line or an older list"}. an unknown date stays empty.`)),
      { label: "review", wide: true, run: () => true })
    if (sure) await save({ type: "edit", ref: s.ref, row, notes, revisit, ...(more && { more }) }, "save this?", "save", "saved.")
  }

  async function addWriteup(s) {
    const options = data.writeups.sort((a, b) => a.title.localeCompare(b.title))
    let chosen = ""
    const what = await modal(`a write-up for “${s.name}”`, el("div", { class: "form" },
      el("div", { class: "choice" }, el("p", {}, "start a new private draft, with what is recorded here."),
        el("button", { class: "btn lav", type: "button", autofocus: true, onclick: (e) => e.target.closest("dialog").leave("draft") }, "create a draft"), " ",
        el("button", { class: "btn", type: "button", onclick: (e) => { e.target.closest("dialog").leave(null); go("#/import") } }, "import a file first")),
      options.length > 0 && el("div", { class: "field" }, el("label", { for: "link-to" }, "or link one you already have"),
        picker("writeup", "", [["", "choose a write-up…"], ...options.map((w) => [w.id, `${w.title} · ${w.group} · ${w.status}`])], (v) => (chosen = v), { id: "link-to" })),
      el("p", { class: "hint" }, "platforms have rules about publishing solutions, and active machines are usually off limits. a draft is always fine.")),
      { label: options.length ? "link it" : undefined, run: () => { if (!chosen) throw new Error("choose a write-up first"); return "link" } })
    if (what === "draft") await change({ type: "draft", platform: id, ref: s.ref }, data, { title: "create this draft?", label: "create it", text: "a new draft.", again: (done) => (done ? moveTo(`#/edit/${done.opened}`) : again()) })
    else if (what === "link") await save({ type: "link", ref: s.ref, writeup: chosen }, "link them?", "link", "linked.")
  }
  const remove = (refs) => save({ type: "remove", refs }, `remove ${count(refs.length, "solve")}?`, "remove", `${count(refs.length, "solve")} removed.`)

  const row = (s) => el("tr", {},
    !synced && el("td", { class: "pick" }, el("input", { type: "checkbox", "aria-label": `select ${s.name}`, checked: picked.has(s.ref), disabled: blocked, onchange: (e) => { picked[e.target.checked ? "add" : "delete"](s.ref); drawBatch() } })),
    el("th", { scope: "row" }, el("button", { class: "section-name", type: "button", disabled: blocked, title: synced ? "your notes about it" : "correct this solve", onclick: (e) => attempt(e, () => editSolve(s)) }, s.name),
      s.revisit && el("span", { class: "pill" }, "revisit"), s.notes && el("span", { class: "faint", title: s.notes }, " · has notes"),
      (s.tags?.length > 0) && faint(` · ${s.tags.join(", ")}`)),
    el("td", { "data-label": "category" }, s.category === OTHER ? faint("unknown") : s.category.toLowerCase()),
    !synced && el("td", { "data-label": "difficulty" }, s.difficulty?.toLowerCase() ?? faint("unknown")),
    el("td", { "data-label": "solved" }, s.day ? prettyDay(s.day) : faint("no date")),
    el("td", { "data-label": "writeup" }, s.writeup
      ? el("span", { class: "with-icon" }, el("a", { href: `#/edit/${s.writeup.id}`, title: s.writeup.title }, s.writeup.status === "draft" ? "open draft" : "open article"), el("span", { class: s.writeup.status === "draft" ? "pill draft" : "pill" }, s.writeup.status),
          el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `unlink the write-up of ${s.name}`, onclick: (e) => attempt(e, () => save({ type: "unlink", ref: s.ref }, "unlink this write-up?", "unlink", "unlinked.")) }, "unlink"))
      : id === "pwncollege" ? el("span", { class: "faint", title: "pwn.college asks everyone not to publish solutions" }, "–")
      : el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `add a write-up for ${s.name}`, onclick: (e) => attempt(e, () => addWriteup(s)) }, "write…")),
    el("td", { class: "end" }, s.url && el("a", { href: s.url, target: "_blank", rel: "noreferrer", "aria-label": `open ${s.name} on its website` }, "open ↗"), " ",
      !synced && el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `remove ${s.name}`, onclick: (e) => attempt(e, () => remove([s.ref])) }, "remove")))

  const list = el("div")
  const batch = el("div", { class: "batch", role: "group", "aria-label": "selected solves" })
  function drawBatch() {
    batch.hidden = !picked.size
    if (!picked.size) return
    const refs = [...picked]
    const n = count(refs.length, "solve")
    const set = (op, what) => save({ type: "batch", refs, ...op }, `change the ${what} of ${n}?`, "change", `${what} changed.`).then((ok) => ok || drawBatch()).catch((e) => notice(e.message, true))
    const { input, note } = dateInput("", (iso) => iso && set({ day: iso.split("-").reverse().join("/") }, "date"), { "aria-label": "set the solved date", class: "small" })
    note.className = "sr"
    batch.replaceChildren(el("span", {}, `${picked.size} selected`),
      el("input", { class: "small", list: "known-categories", placeholder: "set category", "aria-label": "set the category", onchange: (e) => e.target.value.trim() && set({ category: e.target.value.trim() }, "category") }),
      p.levels && picker("set the difficulty", "", [["", "set difficulty…"], ...p.levels.map((l) => [l, l.toLowerCase()])], (v) => v && set({ difficulty: v }, "difficulty"), { class: "small" }),
      el("label", { class: "with-icon" }, el("span", { class: "hint" }, "set date"), input), note,
      el("button", { class: "btn small", type: "button", onclick: () => { const all = p.items.filter((i) => picked.has(i.ref)).every((i) => i.revisit); set({ revisit: !all }, "revisit mark") } }, "revisit"),
      el("button", { class: "btn small", type: "button", onclick: (e) => attempt(e, () => remove(refs)) }, "remove"),
      el("button", { class: "back", type: "button", onclick: () => { picked.clear(); draw() } }, "clear"))
  }
  const LIST_SORTS = {
    date: (a, b) => (b.day ?? "").localeCompare(a.day ?? ""),
    name: () => 0,
    category: (a, b) => a.category.localeCompare(b.category),
    difficulty: (a, b) => (levels.indexOf(b.difficulty) - levels.indexOf(a.difficulty)),
  }
  function draw() {
    const q = view.query.trim().toLowerCase()
    const shown = p.items
      .filter((s) => view.category === "all" || s.category === view.category)
      .filter(STATES[view.state][1])
      .filter((s) => !q || `${s.name} ${s.category} ${(s.tags ?? []).join(" ")} ${s.notes ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => LIST_SORTS[view.sort](a, b) || a.name.localeCompare(b.name, "en", { numeric: true }))
    for (const ref of [...picked]) if (!shown.some((s) => s.ref === ref)) picked.delete(ref)
    const heads = ["challenge", "category", ...(synced ? [] : ["difficulty"]), "solved", "writeup", ""]
    list.replaceChildren(shown.length ? el("table", { class: synced ? "records" : "records solves" },
      el("thead", {}, el("tr", {}, !synced && el("th", { class: "pick" }, el("input", { type: "checkbox", "aria-label": "select everything shown", disabled: blocked, checked: picked.size === shown.length, onchange: (e) => { picked.clear(); if (e.target.checked) shown.forEach((s) => picked.add(s.ref)); draw() } })),
        heads.map((h) => el("th", { scope: "col" }, h)))),
      el("tbody", {}, shown.map(row))) : el("p", { class: "empty" }, p.items.length ? "nothing matches that." : p.total ? "only the total is known. list some solves when you feel like it." : "no solves yet. add the first one ^^"))
    drawBatch()
    undatedHint.hidden = synced || view.state !== "undated" || !shown.length
  }
  const undatedHint = el("p", { class: "hint" }, "select the ones you solved on the same day, then \u201cset date\u201d. you see everything before it is saved, and can undo it. leave the rest empty: no date is better than a guess.")
  draw()

  async function editTotal() {
    let typed = String(p.own ?? p.total)
    const sure = await modal(`the total on ${p.name}`, el("div", { class: "form" },
      el("div", { class: "field" }, el("label", { for: "t-total" }, "solved, as the platform says it now"), el("input", { id: "t-total", inputmode: "numeric", autofocus: true, value: typed, oninput: (e) => (typed = e.target.value.trim()) })),
      el("p", { class: "hint" }, `the ${count(p.listed, "solve")} listed here ${p.listed === 1 ? "is" : "are"} part of it. the days stay as they are: a total has no dates.`),
      p.own !== undefined && el("p", { class: "hint" }, "empty: forget the total, and count only what is listed.")),
      { label: "review", run: () => { if (typed && !/^\d+$/.test(typed)) throw new Error("a whole number, or empty"); return true } })
    if (sure) await save({ type: "total", total: typed ? Number(typed) : null }, "change the total?", "change", "changed.")
  }
  async function editSettings() {
    const form = settingsForm(p)
    if (await modal(`details of ${p.name}`, form.node, { label: "review", wide: true, run: () => true }) && Object.keys(form.fields).length) await save({ type: "platform-edit", fields: form.fields }, "save these details?", "save", "saved.")
  }

  const extra = p.total - p.listed
  const fresh = freshness(p)
  const facts = p.archive ? ["ctf archive", p.public ? "counted on the website, no names" : "private", "counts as practice"] : [METHODS[p.method][0], p.public ? "on the website, counts only" : "private", fresh?.[0]].filter(Boolean)
  const waiting = p.archive ? data.backlog.filter((t) => t.platform === id && t.status !== "solved") : []
  const home = p.archive ? ["#/practice/archive", "← ctf archive"] : ["#/practice", "← practice"]
  if (id === "cryptohack" || id === "pwncollege") facts[1] = "on the website"
  const link = (url) => el("a", { href: url, target: "_blank", rel: "noreferrer" }, url.replace(/^https?:\/\//, ""), " ↗")
  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "bar" },
      el("div", {}, el("button", { class: "back", type: "button", onclick: () => go(home[0]) }, home[1]), el("h1", { class: "with-icon" }, icon(p.icon), p.name),
        el("p", { class: "soft" }, facts.join(" · ")),
        el("p", { class: "with-icon tally" }, el("b", {}, count(p.total, "solve")), faint([p.heat ? `${dates(p)} in its calendar` : p.dated ? `${dates(p)} in the calendar` : "none with a date", extra > 0 && `${extra} not listed here`].filter(Boolean).join(" · "))),
        gap(p) && el("p", { class: "hint" }, p.heat ? `${gap(p)}. that is fine: ` : `${gap(p)}, so they are not in the calendar. they still count.`, p.heat && el("a", { href: "#numbers", onclick: (e) => { e.preventDefault(); document.getElementById("numbers").scrollIntoView({ block: "center" }) } }, "where the numbers come from"))),
      el("div", { class: "mini-actions" },
        p.url && el("a", { class: "btn", href: p.url, target: "_blank", rel: "noreferrer" }, "website ↗"),
        el("button", { class: "btn", type: "button", disabled: blocked, onclick: (e) => attempt(e, editSettings) }, "edit details"),
        synced && el("button", { class: "btn solid", type: "button", disabled: blocked, onclick: (e) => attempt(e, async () => (await import("./sync.js")).checkFor([id])) }, "check for updates"),
        !synced && !p.archive && el("button", { class: "btn", type: "button", disabled: Boolean(data.pending), onclick: (e) => attempt(e, editTotal) }, p.own === undefined ? "set a total" : "update the total"),
        p.archive && el("button", { class: "btn", type: "button", disabled: blocked, onclick: () => go(`${route}/add`) }, "add many"),
        !synced && el("button", { class: "btn solid", type: "button", disabled: blocked, onclick: () => go(p.archive ? recordRoute("archive", { event: id }) : `${route}/add`) }, p.archive ? "add a challenge" : "add solves"))),
    banners({ ...data, platforms: [p] }, again),
    el("datalist", { id: "known-categories" }, categories.map((c) => el("option", { value: c }))),
    el("div", { class: "stack tight" },
      (p.items.length > 5 || view.state !== "all") && el("div", { class: "filters" },
        el("input", { type: "search", placeholder: "search challenge, tag or note", "aria-label": "search challenge, tag or note", value: view.query, oninput: (e) => { view.query = e.target.value; draw() } }),
        picker("category", view.category, [["all", "every category"], ...categories.map((c) => [c, c.toLowerCase()])], (v) => { view.category = v; draw() }),
        picker("show", view.state, Object.entries(STATES).map(([k, [label]]) => [k, label]), (v) => { view.state = v; draw() }),
        picker("sort by", view.sort, [["date", "newest first"], ["name", "name"], ["category", "category"], ...(synced ? [] : [["difficulty", "hardest first"]])], (v) => { view.sort = v; draw() })),
      undatedHint, batch, list),
    waiting.length > 0 && section("not solved yet", "these count nothing until you solve them.",
      el("ul", { class: "waiting" }, waiting.map((t) => el("li", {}, el("span", { class: "grow" }, t.name, " ", faint([t.category, { want: "not tried yet", doing: "in progress", stuck: "stuck" }[t.status]].filter(Boolean).join(" · "))),
        el("a", { class: "back", href: "#/practice/backlog" }, "solved it? backlog")))),
    ),
    el("div", { class: "columns" },
      section("only for you", undefined, el("div", { class: "private-notes" },
        p.username && el("p", {}, `username: ${p.username}`), p.profile && el("p", {}, link(p.profile)), p.notes && el("p", { class: "soft" }, p.notes),
        !(p.username || p.profile || p.notes) && el("p", { class: "empty" }, "no username, profile or notes."))),
      section("where the numbers come from", undefined,
        el("p", { class: "soft", id: "numbers" }, p.archive ? "every row is one solve. it counts as practice, on the day you solved it." : `${METHODS[p.method][1]}.`),
        p.heat && el("p", { class: "sub" }, `${p.name} gives two things. its list of solved challenges has ${p.total}. its calendar only says how many per day: ${p.heat.count} on ${day(p.heat.days)}. ${p.heat.count === p.total ? "they match." : "it does not say which challenge was on which day, so the difference cannot be explained from here. studio shows both and corrects neither."}`),
        el("p", { class: "sub" }, p.source))),
    (p.kind === "own" || (!synced && !p.total)) && el("details", {}, el("summary", {}, p.archive ? "remove this event" : "remove this platform"),
      el("p", { class: "soft" }, "its solves and notes go. drafts stay, and you can undo it afterwards."),
      el("button", { class: "btn small", type: "button", disabled: blocked, onclick: (e) => attempt(e, () => change({ type: "platform-remove", platform: id }, data, { title: `remove “${p.name}”?`, label: "remove", text: `“${p.name}” is removed.`, again: () => moveTo(home[0]), after: () => moveTo(route) })) }, "remove…"))))
}
