// The competitions you played: the list, one of them, and what you solved there.
import { act, api, art, count, drawing, el, $, go, moveTo, notice, section, send, when } from "./ui.js"
import { showClock } from "./prefs.js"
import { zoneLabel } from "../../src/lib/time.ts"
import { dateInput, prettyDay } from "./parts.js"
import { CATEGORIES } from "./writeups.js"
import { modal, review, savedNotice } from "./save-preview.js"
import { rowOf } from "../services/competitions/rows.ts"

export const SOLVE_CATEGORIES = Object.entries(CATEGORIES).filter(([key]) => key !== "notes")
export const picker = (label, value, options, onchange, props = {}) =>
  el("select", { "aria-label": label, ...props, onchange: (e) => onchange(e.target.value) }, options.map(([key, text]) => el("option", { value: key, selected: key === value }, text)))
export const load = () => api("/api/competitions")
export const icon = (category) => drawing("icon", art.icons[category])
const on = (route) => location.hash === route

export const interrupted = (data, again, where = "competitions") => data.pending &&
  el("div", { class: "banner", role: "alert" },
    el("span", { class: "grow" }, `saving your ${where} was interrupted before it finished.`),
    [["finish", "finish it"], ["undo", "undo it"]].map(([direction, label]) => el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "working…", async () => {
      const { undone, skipped } = await send(`/api/${where}/recover`, { direction })
      await again()
      notice([undone ? "everything is back to before." : "done. everything is saved.", skipped.length && `edited since, so look at them yourself: ${skipped.join(", ")}`].filter(Boolean).join(" "))
    }) }, label)))
const lostBanner = (data) => data.lost && el("div", { class: "banner", role: "alert" },
  el("span", { class: "grow" }, `your private list is missing solves of “${data.lost}” that the website has. nothing can be saved until it is back.`),
  el("button", { class: "btn", type: "button", onclick: () => go("#/backups") }, "open backups"))

const byCategory = (solves) => {
  const counts = new Map()
  for (const s of solves) counts.set(s.category, (counts.get(s.category) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}
const breakdown = (solves) => el("span", { class: "breakdown" }, byCategory(solves).map(([c, n]) => el("span", { title: `${n} ${CATEGORIES[c] ?? c}` }, icon(c), String(n), el("span", { class: "sr" }, ` ${CATEGORIES[c] ?? c}`))))
const span = (e) => (e.start && e.end && e.start !== e.end ? `${prettyDay(e.start)} – ${prettyDay(e.end)}` : prettyDay(e.start ?? e.end))
const writeupsOf = (e) => {
  const all = [...e.solves.flatMap((s) => (s.writeup ? [s.writeup] : [])), ...e.others]
  return { linked: e.solves.filter((s) => s.writeup).length, drafts: all.filter((w) => w.status === "draft").length, published: all.filter((w) => w.status === "published").length }
}

/* the list */

const filter = { query: "", year: "all", category: "all", sort: "date" }
const newest = (e) => [e.end, e.start, ...e.solves.map((s) => s.day)].filter(Boolean).sort().at(-1) ?? ""
const SORTS = { date: (a, b) => newest(b).localeCompare(newest(a)), name: (a, b) => a.name.localeCompare(b.name), solves: (a, b) => b.solves.length - a.solves.length }

export async function competitionsPage() {
  const data = await load()
  if (!on("#/competitions")) return
  const list = el("div")
  const blocked = Boolean(data.pending || data.lost)

  const row = (e) => {
    const w = writeupsOf(e)
    return el("tr", {},
      el("th", { scope: "row" }, el("a", { href: `#/competition/${e.id}` }, e.name), e.stage && el("span", { class: "faint" }, ` · ${e.stage}`)),
      el("td", { "data-label": "when" }, span(e) || e.year || el("span", { class: "faint" }, "no date"), e.status && el("span", { class: "pill" }, e.status)),
      el("td", { class: "num", "data-label": "solves" }, String(e.solves.length)),
      el("td", { "data-label": "categories" }, e.solves.length ? breakdown(e.solves) : el("span", { class: "faint" }, "none yet")),
      el("td", { "data-label": "writeups" }, w.drafts + w.published
        ? [w.published && `${w.published} published`, w.drafts && count(w.drafts, "draft")].filter(Boolean).join(", ")
        : el("span", { class: "faint" }, "none")),
      el("td", { class: "end" }, el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `add solves to ${e.name}`, onclick: () => go(`#/competition/${e.id}/add`) }, "add solves")))
  }
  function draw() {
    const q = filter.query.trim().toLowerCase()
    const shown = data.events
      .filter((e) => filter.year === "all" || e.year === filter.year)
      .filter((e) => filter.category === "all" || e.solves.some((s) => s.category === filter.category))
      .filter((e) => !q || `${e.name} ${e.stage ?? ""} ${e.team ?? ""} ${e.solves.map((s) => s.name).join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => SORTS[filter.sort](a, b) || a.name.localeCompare(b.name))
    list.replaceChildren(shown.length
      ? el("table", { class: "records" },
          el("thead", {}, el("tr", {}, ["competition", "when", "solves", "categories", "writeups", ""].map((h) => el("th", { scope: "col", class: h === "solves" ? "num" : undefined }, h)))),
          el("tbody", {}, shown.map(row)))
      : el("p", { class: "empty" }, data.events.length ? "nothing matches that." : "no competitions yet. played one? ^^"))
  }
  draw()
  const years = [...new Set(data.events.map((e) => e.year).filter(Boolean))].sort().reverse()
  const solves = data.events.flatMap((e) => e.solves)

  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "competitions"),
        el("p", { class: "soft" }, solves.length ? `${count(solves.length, "solve")} in ${count(data.events.length, "competition")}. a write-up is always optional.` : "what you solved, whether you wrote about it or not.")),
      el("div", { class: "mini-actions" },
        el("button", { class: "btn", type: "button", disabled: blocked, onclick: () => go("#/competitions/new") }, "new competition"),
        el("button", { class: "btn solid", type: "button", disabled: blocked, onclick: () => go("#/competitions/add") }, "add solves"))),
    interrupted(data, competitionsPage), lostBanner(data),
    el("p", { class: "hint" }, "solved one after its event was over? that goes in the ", el("a", { href: "#/practice/archive" }, "ctf archive"), ", so it never counts as playing."),
    data.events.length > 0 && el("div", { class: "filters" },
      el("input", { type: "search", placeholder: "search competition or challenge", "aria-label": "search competition or challenge", value: filter.query, oninput: (e) => { filter.query = e.target.value; draw() } }),
      picker("year", filter.year, [["all", "every year"], ...years.map((y) => [y, y])], (v) => { filter.year = v; draw() }),
      picker("category", filter.category, [["all", "every category"], ...SOLVE_CATEGORIES], (v) => { filter.category = v; draw() }),
      picker("sort by", filter.sort, [["date", "newest first"], ["name", "name"], ["solves", "most solves"]], (v) => { filter.sort = v; draw() })),
    list,
    data.unrecorded.length > 0 && section("write-ups without a competition", data.unrecorded.length,
      el("ul", {}, data.unrecorded.map((u) => el("li", {}, el("span", { class: "grow" }, u.name, " ", el("span", { class: "faint" }, `· ${count(u.writeups, "writeup")}`)),
        el("button", { class: "btn small", type: "button", disabled: blocked, onclick: () => { sessionStorage.setItem("studio-new-competition", JSON.stringify({ name: u.name, folder: u.slug })); go("#/competitions/new") } }, "add it here")))),
      el("p", { class: "sub" }, "adding one records no solves. those stay up to you.")),
    versions(data)))
}

const versions = (data) => data.versions.length > 0 && !data.pending &&
  el("details", {}, el("summary", {}, `earlier versions · ${data.versions.length}`),
    el("p", { class: "hint" }, "studio keeps one before every change. you see the difference before anything goes back."),
    el("ul", {}, data.versions.map((v) => el("li", {}, el("span", { class: "grow" }, when(v.at), " ", el("span", { class: "faint" }, `· ${count(v.solves, "solve")} in ${count(v.events, "competition")}`)),
      el("button", { class: "btn small", type: "button", onclick: (e) => act(e.target, "", async () => {
        const done = await review({ type: "restore", version: v.version }, data.base, "go back to this version?", "go back")
        if (!done) return
        await competitionsPage()
        savedNotice("back to that version.", done, competitionsPage)
      }) }, "compare")))))

/* the details of one */

const TEXTS = [["name", "name"], ["stage", "round or stage", "qualifier, final…"], ["format", "format", "jeopardy, attack-defense…"], ["url", "official website", "https://"]]
const TEAM = [["team", "team name"], ["rank", "team rank"], ["teams", "teams in total"], ["score", "team score"]]
const NUMBERS = ["rank", "teams", "score"]

/** the fields, and a way to read them: only what was touched is sent */
function detailFields(values, data, { more = true } = {}) {
  const fields = { ...values }
  const wrong = new Set()
  const text = (key, label, placeholder) => {
    const error = el("p", { class: "field-error", role: "alert" })
    return el("div", { class: "field" }, el("label", { for: `k-${key}` }, label),
      el("input", { id: `k-${key}`, value: values[key] ?? "", placeholder, required: key === "name", autofocus: key === "name", inputmode: NUMBERS.includes(key) ? "decimal" : undefined, oninput: (e) => {
        const typed = e.target.value.trim()
        const number = Number(typed.replace(",", "."))
        const bad = NUMBERS.includes(key) && typed && !Number.isFinite(number)
        error.textContent = bad ? "a number, or empty" : ""
        wrong[bad ? "add" : "delete"](key)
        fields[key] = NUMBERS.includes(key) && typed ? number : typed
      } }), error)
  }
  const day = (key, label) => {
    const { input, note } = dateInput(values[key] ?? "", (iso) => (fields[key] = iso), { id: `k-${key}` })
    return el("div", { class: "field" }, el("label", { for: `k-${key}` }, label), input, note)
  }
  // a folder can be chosen while nothing depends on another one
  const folders = data.folders.filter((f) => f.slug === values.folder || !data.events.some((e) => e.folder === f.slug))
  const node = el("div", { class: "form" },
    text(...TEXTS[0]),
    el("div", { class: "two" }, day("start", "it started on"), day("end", "it ended on")),
    el("div", { class: "two" }, text(...TEXTS[1]), text(...TEXTS[2])),
    text(...TEXTS[3]),
    folders.length > 0 && el("div", { class: "field" }, el("label", { for: "k-folder" }, "its write-ups are in"),
      picker("its write-ups are in", values.folder ?? "", [["", values.folder ? "a folder named after it" : "a new folder, when there is one"], ...folders.map((f) => [f.slug, `${f.name} (${f.slug})`])], (v) => (fields.folder = v), { id: "k-folder" })),
    more && el("details", { open: TEAM.some(([k]) => values[k] !== undefined) || Boolean(values.notes) }, el("summary", {}, "your team and notes, private"),
      el("div", { class: "form inner" },
        el("div", { class: "two" }, TEAM.map((t) => text(...t))),
        el("div", { class: "field" }, el("label", { for: "k-notes" }, "notes"), el("textarea", { id: "k-notes", rows: 4, value: values.notes ?? "", oninput: (e) => (fields.notes = e.target.value) })))),
    el("p", { class: "hint" }, "only the name can end up on the website, and only once it has a solve. everything else stays on this computer."))
  return { node, read: () => {
    if (wrong.size) throw new Error("some numbers are not numbers yet")
    return Object.fromEntries(Object.entries(fields).filter(([key, v]) => (values[key] ?? "") !== v))
  } }
}

export async function newCompetition() {
  const data = await load()
  if (!on("#/competitions/new")) return
  if (data.pending || data.lost) return go("#/competitions")
  const start = JSON.parse(sessionStorage.getItem("studio-new-competition") ?? "null") ?? {}
  const known = data.events.find((e) => e.folder === start.folder)
  const form = detailFields(known ? {} : start, data)
  const button = el("button", { class: "btn solid", type: "submit" }, "review")
  $("#main").replaceChildren(el("div", { class: "page narrow" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/competitions") }, "← competitions"), el("h1", {}, "new competition"),
      el("p", { class: "soft" }, "a name is enough. fill in the rest when you know it.")),
    el("form", { class: "form", onsubmit: (e) => {
      e.preventDefault()
      act(button, "", async () => {
        // what came along from an import counts as filled in too
        const fields = { ...(known ? {} : start), ...form.read() }
        const done = await review({ type: "create", fields }, data.base, "add this competition?", "add it")
        if (!done) return
        sessionStorage.removeItem("studio-new-competition")
        await moveTo(`#/competition/${done.opened}`)
        savedNotice("competition added. next: add what you solved in it, or leave it as taken part only.", done, async () => go("#/competitions"))
      })
    } }, form.node, el("div", {}, button))))
  $("#k-name").focus()
}

/* one competition */

const view = { query: "", category: "all", writeup: "all", day: "all", sort: "date" }
/** the calendar sends you here for solves without a day */
export const lookAtUndated = () => Object.assign(view, { query: "", category: "all", writeup: "all", day: "none" })
const SOLVE_SORTS = {
  date: (a, b) => (b.day ?? "").localeCompare(a.day ?? "") || (b.time ?? "").localeCompare(a.time ?? ""),
  name: (a, b) => a.name.localeCompare(b.name),
  category: (a, b) => a.category.localeCompare(b.category),
  points: (a, b) => (b.points ?? -1) - (a.points ?? -1),
}
const FROM = { hand: "typed in studio", table: "a pasted table", ctfd: "a CTFd file" }

export async function competitionPage(id) {
  const route = `#/competition/${id}`
  const data = await load()
  if (!on(route)) return
  const event = data.events.find((e) => e.id === id)
  if (!event) return $("#main").replaceChildren(el("div", { class: "page narrow" }, el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/competitions") }, "← competitions"), el("h1", {}, "that one is not here")),
    el("p", { class: "soft" }, "it may have been removed. earlier versions are at the bottom of the competitions page.")))
  const again = () => competitionPage(id)
  const blocked = Boolean(data.pending || data.lost)
  const picked = new Set()

  /** one change, looked at first. `false` when you changed your mind */
  async function change(op, title, label, text) {
    let done
    try {
      done = await review(op, data.base, title, label)
    } catch (error) {
      if (error.status !== 409) throw error
      await again()
      return void notice(`${error.message}. this page is up to date again.`, true)
    }
    if (!done) return false
    if (op.type === "delete") location.hash = "#/competitions"
    else await again()
    savedNotice(text, done, op.type === "delete" ? async () => go(route) : again)
    return true
  }
  const attempt = (e, task) => act(e.currentTarget ?? e.target, "", task)

  async function editDetails() {
    const form = detailFields({ ...event, folder: event.folder === event.id ? undefined : event.folder }, data)
    const fields = await modal("competition details", form.node, { label: "review", wide: true, run: () => form.read() })
    if (fields && Object.keys(fields).length) await change({ type: "details", event: id, fields }, "save these details?", "save", "saved.")
  }

  async function editSolve(solve) {
    const row = rowOf(solve)
    let { notes = "" } = solve
    const input = (key, label, props) => el("div", { class: "field" }, el("label", { for: `s-${key}` }, label), el("input", { id: `s-${key}`, ...props, value: row[key], oninput: (e) => (row[key] = e.target.value) }))
    const options = SOLVE_CATEGORIES.some(([k]) => k === solve.category) ? SOLVE_CATEGORIES : [[solve.category, solve.category], ...SOLVE_CATEGORIES]
    const sure = await modal(solve.name, el("div", { class: "form" },
      input("name", "challenge", { required: true, autofocus: true }),
      el("div", { class: "two" },
        el("div", { class: "field" }, el("label", { for: "s-category" }, "category"), picker("category", solve.category, options, (v) => (row.category = v), { id: "s-category" })),
        input("points", "points", { inputmode: "numeric" }),
        input("day", "solved date", { placeholder: "dd/mm/yyyy", inputmode: "numeric" }), input("time", `time, ${zoneLabel()}`, { placeholder: "14:05" }),
        input("author", "challenge author"), input("difficulty", "difficulty", { placeholder: "easy, medium…" })),
      input("tags", "tags", { placeholder: "rsa, lattice" }),
      el("div", { class: "field" }, el("label", { for: "s-notes" }, "notes, private"), el("textarea", { id: "s-notes", rows: 3, value: notes, oninput: (e) => (notes = e.target.value) })),
      el("p", { class: "hint" }, `from ${FROM[solve.from] ?? "the command line or an older list"} · id ${solve.uid}. the id never changes, so its write-up stays linked.`),
      el("p", { class: "hint" }, "did you solve it after the event was over? ",
        el("button", { class: "back", type: "button", onclick: async (e) => {
          e.target.closest("dialog").leave(null)
          const { change: changePractice } = await import("./practice.js")
          changePractice({ type: "classify", to: "archive", uid: solve.uid }, await api("/api/practice"), { title: "move it to the ctf archive?", label: "move it", text: "moved to the ctf archive.", again: async () => competitionPage(id) })
        } }, "move it to the ctf archive"))), { label: "review", wide: true, run: () => true })
    if (sure) await change({ type: "edit", uid: solve.uid, row, notes }, "save this correction?", "save", "corrected.")
  }

  async function addWriteup(solve) {
    const free = data.writeups.filter((w) => !w.linked && !w.uid)
    const near = (w) => (event.others.some((o) => o.id === w.id) ? 0 : 1)
    const options = free.sort((a, b) => near(a) - near(b) || a.title.localeCompare(b.title))
    let chosen = solve.suggestion?.id ?? ""
    const what = await modal(`a write-up for “${solve.name}”`, el("div", { class: "form" },
      el("div", { class: "choice" }, el("p", {}, "start a new private draft, with the details you already recorded."),
        el("button", { class: "btn lav", type: "button", autofocus: true, onclick: (e) => e.target.closest("dialog").leave("draft") }, "create a draft"), " ",
        el("button", { class: "btn", type: "button", onclick: (e) => { e.target.closest("dialog").leave(null); go("#/import") } }, "import a file first")),
      options.length > 0 && el("div", { class: "field" }, el("label", { for: "link-to" }, "or link one you already have"),
        picker("writeup", chosen, [["", "choose a write-up…"], ...options.map((w) => [w.id, `${w.title} · ${w.event} · ${w.status}`])], (v) => (chosen = v), { id: "link-to" }),
        solve.suggestion && el("p", { class: "hint" }, `“${solve.suggestion.title}” has the same name. is it this one?`))),
      { label: options.length ? "link it" : undefined, run: () => { if (!chosen) throw new Error("choose a write-up first"); return "link" } })
    if (what === "draft") {
      const { id: made } = await send("/api/competitions/draft", { uid: solve.uid })
      go(`#/edit/${made}`)
    } else if (what === "link") await change({ type: "link", uid: solve.uid, writeup: chosen }, "link them?", "link", "linked.")
  }

  const row = (s) => el("tr", {},
    el("td", { class: "pick" }, el("input", { type: "checkbox", "aria-label": `select ${s.name}`, checked: picked.has(s.uid), disabled: blocked, onchange: (e) => { picked[e.target.checked ? "add" : "delete"](s.uid); drawBatch() } })),
    el("th", { scope: "row" }, el("button", { class: "section-name", type: "button", disabled: blocked, title: "correct this solve", onclick: (e) => attempt(e, () => editSolve(s)) }, s.name), s.notes && el("span", { class: "faint", title: s.notes }, " · has notes")),
    el("td", { "data-label": "category" }, el("span", { class: "with-icon" }, icon(s.category), CATEGORIES[s.category] ?? s.category)),
    el("td", { "data-label": "solved" }, s.day ? prettyDay(s.day) : el("span", { class: "faint" }, "no date"), s.time && el("span", { class: "faint" }, ` ${showClock(s.time)}`)),
    el("td", { class: "num", "data-label": "points" }, s.points ?? el("span", { class: "faint" }, "–")),
    el("td", { "data-label": "writeup" }, s.writeup
      ? el("span", { class: "with-icon" }, el("a", { href: `#/edit/${s.writeup.id}`, title: s.writeup.title }, s.writeup.status === "draft" ? "open draft" : "open article"), el("span", { class: s.writeup.status === "draft" ? "pill draft" : "pill" }, s.writeup.status),
          el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `unlink the write-up of ${s.name}`, onclick: (e) => attempt(e, () => change({ type: "unlink", uid: s.uid }, "unlink this write-up?", "unlink", "unlinked.")) }, "unlink"))
      : el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `add a write-up for ${s.name}`, onclick: (e) => attempt(e, () => addWriteup(s)) }, s.suggestion ? "link or write…" : "write…")),
    el("td", { class: "end" }, el("button", { class: "back", type: "button", disabled: blocked, "aria-label": `remove ${s.name}`, onclick: (e) => attempt(e, () => remove([s.uid])) }, "remove")))

  const remove = (uids) => change({ type: "remove", uids }, `remove ${count(uids.length, "solve")}?`, "remove", `${count(uids.length, "solve")} removed.`)

  const list = el("div")
  const batch = el("div", { class: "batch", role: "group", "aria-label": "selected solves" })
  let shown = []
  function drawBatch() {
    batch.hidden = !picked.size
    if (!picked.size) return
    const uids = [...picked]
    const { input, note } = dateInput("", (iso) => { if (iso) change({ type: "batch", uids, day: iso.split("-").reverse().join("/") }, `change the date of ${count(uids.length, "solve")}?`, "change", "dates changed.").then((ok) => ok || drawBatch()).catch((e) => notice(e.message, true)) }, { "aria-label": "set the solved date", class: "small" })
    note.className = "sr"
    batch.replaceChildren(el("span", {}, `${picked.size} selected`),
      picker("set the category", "", [["", "set category…"], ...SOLVE_CATEGORIES], (v) => { if (v) change({ type: "batch", uids, category: v }, `change the category of ${count(uids.length, "solve")}?`, "change", "categories changed.").then((ok) => ok || drawBatch()).catch((e) => notice(e.message, true)) }, { class: "small" }),
      el("label", { class: "with-icon" }, el("span", { class: "hint" }, "set date"), input), note,
      el("button", { class: "btn small", type: "button", onclick: (e) => attempt(e, () => remove(uids)) }, "remove"),
      el("button", { class: "back", type: "button", onclick: () => { picked.clear(); draw() } }, "clear"))
  }
  function draw() {
    const q = view.query.trim().toLowerCase()
    shown = event.solves
      .filter((s) => view.category === "all" || s.category === view.category)
      .filter((s) => view.writeup === "all" || (view.writeup === "none" ? !s.writeup : s.writeup?.status === view.writeup))
      .filter((s) => view.day === "all" || !s.day)
      .filter((s) => !q || `${s.name} ${(s.tags ?? []).join(" ")} ${s.author ?? ""} ${s.notes ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => SOLVE_SORTS[view.sort](a, b) || a.name.localeCompare(b.name))
    for (const uid of [...picked]) if (!shown.some((s) => s.uid === uid)) picked.delete(uid)
    list.replaceChildren(shown.length ? el("table", { class: "records solves" },
      el("thead", {}, el("tr", {}, el("th", { class: "pick" }, el("input", { type: "checkbox", "aria-label": "select everything shown", disabled: blocked, checked: picked.size === shown.length, onchange: (e) => { picked.clear(); if (e.target.checked) shown.forEach((s) => picked.add(s.uid)); draw() } })),
        ["challenge", "category", "solved", "points", "writeup", ""].map((h) => el("th", { scope: "col", class: h === "points" ? "num" : undefined }, h)))),
      el("tbody", {}, shown.map(row))) : el("p", { class: "empty" }, event.solves.length ? "nothing matches that." : "no solves yet. add the first one ^^"))
    drawBatch()
  }
  draw()

  const w = writeupsOf(event)
  const facts = [span(event), event.stage, event.format, event.status].filter(Boolean).join(" · ")
  const team = [event.team, event.rank && `rank ${event.rank}${event.teams ? ` of ${event.teams}` : ""}`, event.score !== undefined && `${event.score} points`].filter(Boolean).join(" · ")
  const filters = event.solves.length > 5 || view.query || view.category !== "all" || view.writeup !== "all" || view.day !== "all"
  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "bar" },
      el("div", {}, el("button", { class: "back", type: "button", onclick: () => go("#/competitions") }, "← competitions"), el("h1", {}, event.name),
        facts && el("p", { class: "soft" }, facts),
        el("p", { class: "with-icon tally" }, el("b", {}, count(event.solves.length, "solve")), breakdown(event.solves), el("span", { class: "faint" }, w.drafts + w.published ? [w.published && `${w.published} published`, w.drafts && count(w.drafts, "draft")].filter(Boolean).join(", ") : "no write-ups"))),
      el("div", { class: "mini-actions" },
        event.url && el("a", { class: "btn", href: event.url, target: "_blank", rel: "noreferrer" }, "website ↗"),
        el("button", { class: "btn", type: "button", disabled: blocked, onclick: (e) => attempt(e, editDetails) }, "edit details"),
        el("button", { class: "btn solid", type: "button", disabled: blocked, onclick: () => go(`${route}/add`) }, "add solves"),
        el("button", { class: "btn", type: "button", disabled: blocked, onclick: () => go(`${route}/ctfd`) }, "from its ctfd"))),
    interrupted(data, again), lostBanner(data),
    el("div", { class: "stack tight" },
      filters && el("div", { class: "filters" },
        el("input", { type: "search", placeholder: "search challenge, tag or author", "aria-label": "search challenge, tag or author", value: view.query, oninput: (e) => { view.query = e.target.value; draw() } }),
        picker("category", view.category, [["all", "every category"], ...SOLVE_CATEGORIES], (v) => { view.category = v; draw() }),
        picker("writeup", view.writeup, [["all", "with or without write-up"], ["none", "no write-up"], ["draft", "draft"], ["published", "published"]], (v) => { view.writeup = v; draw() }),
        picker("date", view.day, [["all", "with or without a date"], ["none", "without a date"]], (v) => { view.day = v; draw() }),
        picker("sort by", view.sort, [["date", "newest first"], ["name", "name"], ["category", "category"], ["points", "points"]], (v) => { view.sort = v; draw() })),
      batch, list),
    el("div", { class: "columns" },
      section("only for you", undefined, team || event.notes ? el("div", { class: "private-notes" }, team && el("p", {}, team), event.notes && el("p", { class: "soft" }, event.notes)) : el("p", { class: "empty" }, "no team details or notes."),
        el("p", { class: "sub" }, `id ${event.id} · write-ups in ${event.folder}/ · both stay the same when you rename it`)),
      event.others.length > 0 && section("write-ups here without a solve", event.others.length, el("ul", {}, event.others.map((o) => el("li", {}, el("a", { class: "grow title", href: `#/edit/${o.id}` }, o.title), el("span", { class: o.status === "draft" ? "pill draft" : "pill" }, o.status)))))),
    el("details", {}, el("summary", {}, "remove this competition"),
      el("p", { class: "soft" }, "its solves and private details go. drafts stay, and you can undo it afterwards."),
      el("button", { class: "btn small", type: "button", disabled: blocked, onclick: (e) => attempt(e, () => change({ type: "delete", event: id }, `remove “${event.name}”?`, "remove", `“${event.name}” is removed.`)) }, "remove…"))))
}
