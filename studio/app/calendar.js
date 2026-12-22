// The calendar: a year, a month or a timeline of the same days, and what one day is made of.
import { act, api, count, el, $, go, menu, notice, remember, send } from "./ui.js"
import { prefs, solvedClock, weekStart } from "./prefs.js"
import { dateInput, prettyDay } from "./parts.js"
import { CATEGORIES as NAMES } from "./writeups.js"
import { modal, review, savedNotice } from "./save-preview.js"
import { interrupted, lookAtUndated as undatedSolves, picker } from "./competitions.js"
import { lookAtUndated as undatedPractice } from "./practice.js"
import { calendarSwitch, upcomingPage } from "./upcoming.js"
import { addDays, levelOf, SOURCES } from "../../src/lib/activity.ts"
import { byDay, FRESH, inWords, keyMove, monthDays, moveMonths, pick, sums, topicOf, yearDays } from "../services/calendar/view.ts"

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
const CATEGORIES = Object.entries(NAMES)
const VIEWS = ["year", "month", "timeline"]
const KINDS = [["all", "everything"], ["practice", "practice"], ["competition", "competitions"], ["writeup", "write-ups"], ["hand", "logged by hand"]]
const SEEN = [["all", "public and private"], ["public", "public"], ["private", "private"]]
const PAGE = 30

/** kept while studio is open, so changing the view or coming back changes nothing else */
const state = { view: "year", opensAs: undefined, day: "", site: false, shown: PAGE, open: false, ...FRESH }
if (!VIEWS.includes(state.view)) state.view = "year"
let data
let draw = () => {}

const here = () => location.hash.startsWith("#/calendar") && !location.hash.startsWith("#/calendar/upcoming")
const load = async () => (data = await api("/api/calendar"))
const activities = (n) => `${n} ${n === 1 ? "activity" : "activities"}`
const faint = (text) => el("span", { class: "faint" }, text)
const filtered = () => Object.keys(FRESH).filter((k) => state[k] !== FRESH[k]).length
const weekdayName = (day) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).toLowerCase()

/* changes: always looked at first, always with a way back */

async function change(op, title, label, text) {
  const again = async () => { await load(); if (here()) await calendarPage() }
  let done
  try {
    done = await review(op, data.base, title, label, "calendar")
  } catch (error) {
    if (error.status !== 409) throw error
    await again()
    return void notice(`${error.message}. this page is up to date again.`, true)
  }
  if (!done) return false
  await again()
  savedNotice(text, done, again)
  return true
}

/** an answer that only changes what this page asks: saved at once, with undo */
async function settle(op, text) {
  const again = async () => { await load(); await calendarPage() }
  try {
    const { token } = await send("/api/calendar/plan", { op, base: data.base })
    const done = await send("/api/calendar/save", { op, base: data.base, token, confirm: true })
    await again()
    savedNotice(text, { ...done, where: "calendar" }, again)
  } catch (error) {
    if (error.status !== 409) throw error
    await again()
    notice(`${error.message}. this page is up to date again.`, true)
  }
}

async function logForm(old, day) {
  const usual = (source) => (source === "tryhackme" ? "room" : source === "ctf" ? "event" : "solve")
  const source = old?.source ?? data.recent ?? "picoctf"
  const f = { day: old?.day ?? (day && day <= data.today ? day : data.today), source, kind: old?.kind ?? usual(source), count: old?.count ?? 1, names: old?.title ?? "", category: old?.category ?? "", event: old?.event ?? "", writeup: old?.writeup ?? "" }
  let sure = false
  const op = () => ({ ...(old ? { type: "log-edit", id: old.id } : { type: "log-add" }), fields: f, sure })
  const date = dateInput(f.day, (iso) => (f.day = iso), { id: "l-day", autofocus: true })
  const kind = picker("what it was", f.kind, [["solve", "solve"], ["room", "room"], ["event", "a competition i joined"]], (v) => (f.kind = v), { id: "l-kind" })
  const field = (id, label, input, hint) => el("div", { class: "field" }, el("label", { for: id }, label), input, hint && (typeof hint === "string" ? el("p", { class: "hint" }, hint) : hint))
  const twin = el("label", { class: "confirm", hidden: true }, el("input", { type: "checkbox", onchange: (e) => (sure = e.target.checked) }), "it is another one, count both")
  const names = { id: "l-names", value: f.names, oninput: (e) => (f.names = e.target.value) }
  const ready = await modal(old ? "edit what you logged" : "log something", el("div", { class: "form" },
    el("p", { class: "soft" }, "for activity no list or sync knows about. solves you want to keep track of belong in ", el("a", { href: "#/practice", onclick: (e) => e.target.closest("dialog").leave(null) }, "practice"), " or ", el("a", { href: "#/competitions", onclick: (e) => e.target.closest("dialog").leave(null) }, "competitions"), "."),
    el("div", { class: "two" },
      field("l-day", "day", date.input, date.note),
      field("l-source", "platform", picker("platform", f.source, Object.entries(SOURCES).filter(([k]) => k !== "writeups"), (v) => { f.source = v; f.kind = kind.value = usual(v) }, { id: "l-source" })),
      field("l-kind", "what it was", kind),
      field("l-count", "how many", el("input", { id: "l-count", type: "number", min: 1, max: 9999, value: f.count, oninput: (e) => (f.count = Number(e.target.value)) }))),
    field("l-names", old ? "name, optional" : "names, optional. one per line", old ? el("input", names) : el("textarea", { rows: 2, ...names }), "visitors can read what you type here. leave it empty to show only a number."),
    el("details", { open: Boolean(f.category || f.event || f.writeup) }, el("summary", {}, "more details"), el("div", { class: "two" },
      field("l-category", "category", picker("category", f.category, [["", "none"], ...CATEGORIES], (v) => (f.category = v), { id: "l-category" })),
      field("l-event", "competition", el("input", { id: "l-event", value: f.event, oninput: (e) => (f.event = e.target.value) })),
      data.articles.length > 0 && field("l-writeup", "published write-up", picker("write-up", f.writeup, [["", "none"], ...data.articles.map((a) => [a.id, a.title])], (v) => (f.writeup = v), { id: "l-writeup" })))),
    twin),
    { label: "review", wide: true, run: async () => {
      const { preview } = await send("/api/calendar/plan", { op: op(), base: data.base })
      if (preview.errors.some((e) => e.includes("it is another one"))) twin.hidden = false
      if (preview.errors.length) throw new Error(preview.errors.join(". "))
      return true
    } })
  if (!ready) return
  if (await change(op(), old ? "save this change?" : "log this?", old ? "save" : "log it", old ? "saved." : "logged.")) {
    state.day = f.day
    draw()
  }
}
const editLogged = (id) => logForm(data.manual.find((e) => e.id === id))
const removeLogged = (id) => change({ type: "log-remove", ids: [id] }, "remove what you logged?", "remove it", "removed.")
const button = (label, run, cls = "tiny-link") => el("button", { class: cls, type: "button", onclick: (e) => act(e.currentTarget, "", run) }, label)

/* one day */

const SHOWN = (r) => (r.kind === "draft" ? "private" : !r.public ? "private" : r.kind === "published" || r.named || !r.name ? "public" : "public, without its name")

// picoctf's own number is not only solves, so it is not called that. the website does the same
const whatOf = (r) => r.name ?? (r.kind === "event" ? `joined ${r.event ?? "a competition"}` : `${r.kind === "room" ? count(r.said, "room") : r.platform === "picoctf" && !r.hand ? activities(r.said) : count(r.said, "solve")}, no names`)

function rowNode(r) {
  const what = whatOf(r)
  const small = [r.category?.toLowerCase(), r.event !== what && r.kind !== "event" && r.event, r.time && solvedClock(r.time)].filter(Boolean).join(" · ")
  return el("li", { "data-kind": r.kind },
    el("div", { class: "grow" },
      el("span", { class: "what" }, r.kind === "published" ? "published " : r.kind === "draft" ? "draft: " : "", what), small && faint(` ${small}`),
      el("p", { class: "hint" }, `${r.label} · ${r.from} · ${SHOWN(r)}`),
      el("div", { class: "row-links" },
        r.link && el("a", { href: r.link.to }, r.link.label),
        r.writeup && el("a", { href: `#/edit/${r.writeup.id}` }, r.kind === "published" || r.kind === "draft" ? "open the write-up" : `write-up: ${r.writeup.status}`),
        r.hand && data.manual.some((e) => e.id === r.id) && [button("edit", () => editLogged(r.id)), button("remove", () => removeLogged(r.id))])),
    el("b", { title: "what it adds to the day" }, String(r.count)))
}

const siteLines = (day) => {
  const said = data.site[day]
  if (!said) return el("p", { class: "empty" }, "visitors see no activity on this day.")
  return el("ul", { class: "site-lines" }, said.lines.map((l) => el("li", {}, el("span", { class: "grow" }, l.verb && `${l.verb} `, l.href ? el("span", { class: "looks-link" }, l.text) : l.text, l.small && faint(` ${l.small}`)), faint(l.platform))))
}

function dayPanel() {
  const { day } = state
  const all = byDay(data.rows).get(day) ?? []
  const { rows } = pick(all, state)
  const s = sums(all)
  const title = el("div", { class: "day-head" },
    el("h2", { id: "day-title", tabindex: "-1" }, prettyDay(day).toLowerCase(), el("small", {}, day === data.today ? "today" : weekdayName(day))),
    el("button", { class: "tool", type: "button", "aria-label": "the day before", onclick: () => choose(addDays(day, -1)) }, "‹"),
    el("button", { class: "tool", type: "button", "aria-label": "the day after", onclick: () => choose(addDays(day, 1)) }, "›"))
  if (state.site) return [title, el("p", { class: "soft" }, activities(data.site[day]?.total ?? 0)), siteLines(day)]
  const add = day <= data.today && !data.pending && button("log something on this day", () => logForm(null, day), "btn")
  if (!all.length) return [title, el("p", { class: "empty" }, day > data.today ? "this day has not come yet." : "nothing on this day."), add]

  const platforms = [...new Set(all.filter((r) => r.kind !== "published" && r.kind !== "draft").map((r) => r.label))]
  const facts = [
    ["solves", s.solves > 0 && `${s.solves}${s.practice && s.competition ? ` (${s.practice} practice, ${s.competition} competition)` : s.practice ? ", all practice" : ", all competition"}`],
    ["published", s.published > 0 && count(s.published, "write-up")],
    ["on", platforms.join(", ")],
    ["visitors see", s.public === s.all ? activities(s.public) : `${s.public} of these ${s.all}`],
  ].filter(([, v]) => v)
  const groups = [["practice", "practice"], ["competition", "competitions"], ["writeup", "write-ups"]].map(([g, label]) => [label, rows.filter((r) => r.group === g)]).filter(([, list]) => list.length)
  const why = all.flatMap((r) => r.why.map((w) => [r, w]))
  const silent = all.filter((r) => !r.count).length
  return [title,
    el("p", { class: "day-total" }, el("strong", {}, String(s.all)), ` ${s.all === 1 ? "activity" : "activities"}`),
    el("dl", { class: "day-facts" }, facts.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    groups.map(([label, list]) => el("section", { class: "day-group" }, el("h3", {}, label), el("ul", {}, list.map(rowNode)))),
    rows.length < all.length && el("p", { class: "hint" }, `${all.length - rows.length} more on this day ${all.length - rows.length === 1 ? "does" : "do"} not match your filters. `, button("show all", () => clear())),
    silent > 0 && el("p", { class: "hint" }, `${count(all.length, "record")} here, ${s.all} ${s.all === 1 ? "counts" : "count"}. ${silent} ${silent === 1 ? "is" : "are"} listed with 0, because ${silent === 1 ? "it is" : "they are"} a draft, or already inside another number.`),
    why.length > 0 && el("details", { class: "adds" }, el("summary", {}, `how ${s.all} adds up`), el("ul", {}, why.map(([r, w]) => el("li", {}, el("span", {}, el("b", {}, r.name ?? (r.kind === "published" ? "write-up" : r.label)), ": ", w))))),
    el("details", { class: "adds" }, el("summary", {}, "what visitors see"), siteLines(day)),
    add]
}

// the page's own rules do not allow style attributes, so a place in the grid is set like this
const placed = (node, column, row) => {
  node.style.gridColumn = column
  if (row) node.style.gridRow = row
  return node
}

/* the views. each one shows the same days, with the same filters */

/** what a day is worth in the view that is open: studio's own numbers, or the website's */
function worth() {
  if (state.site) return { days: new Map(Object.entries(data.site).map(([day, s]) => [day, { n: s.total, published: s.published, words: `${activities(s.total)}${s.published ? ", write-up published" : ""}` }])), blind: [] }
  const { rows, blind } = pick(data.rows, state)
  return { rows, blind, days: new Map([...byDay(rows)].map(([day, list]) => {
    const s = sums(list)
    return [day, { n: s.all, list, published: s.published > 0, practice: s.practice > 0, competition: s.competition + s.events > 0, hidden: s.all > s.public || s.drafts > 0, words: inWords(list) }]
  })) }
}

const dayButton = (day, at, props, ...inside) => el("button", {
  type: "button", "data-day": day, "data-level": levelOf(at?.n ?? 0), "data-published": at?.published, "data-private": at?.hidden && !at.n, "data-today": day === data.today, "data-later": day > data.today,
  "aria-label": `${prettyDay(day)}: ${day > data.today ? "not yet" : at?.words ?? "no activity"}`, "aria-pressed": String(day === state.day), tabindex: day === state.day ? 0 : -1, ...props,
}, ...inside)

/** the website's own weeks start on sunday */
const firstDay = () => (state.site ? 0 : weekStart())

function yearView(days) {
  const year = Number(state.day.slice(0, 4))
  const { days: all, offset } = yearDays(year, firstDay())
  const column = (day) => Math.floor((all.indexOf(day) + offset) / 7) + 1
  return el("div", { class: "heat-box cal-year-box" }, el("div", { class: "cal-year", role: "group", "aria-label": `${year}, a column is a week. arrow keys move between days` },
    MONTHS.map((m, i) => placed(el("span", { class: "month-name", "aria-hidden": "true" }, m.slice(0, 3)), `${column(`${year}-${String(i + 1).padStart(2, "0")}-01`)} / span 3`)),
    all.map((day, i) => placed(dayButton(day, days.get(day), { class: "cell" }), column(day), ((i + offset) % 7) + 2))))
}

const SIGNS = [["practice", "●", "practice"], ["competition", "◆", "competition"], ["published", "✦", "write-up published"], ["hidden", "○", "something private"]]

function monthView(days) {
  const month = state.day.slice(0, 7)
  return el("div", { class: "cal-month", role: "group", "aria-label": `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}, arrow keys move between days` },
    Array.from({ length: 7 }, (_, i) => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][(i + firstDay()) % 7]).map((d) => el("span", { class: "month-name", "aria-hidden": "true" }, d)),
    monthDays(state.day, firstDay()).map((day) => {
      const at = days.get(day)
      return dayButton(day, at, { class: "date", "data-outside": !day.startsWith(month) },
        el("span", { class: "number" }, String(Number(day.slice(8)))),
        at && el("span", { class: "worth" }, at.n || ""),
        at && el("span", { class: "signs" }, SIGNS.filter(([k]) => at[k]).map(([, sign]) => sign).join(" ")))
    }))
}

function timelineView(days) {
  // a search looks everywhere. without one, the list starts at the month you are in
  const end = addDays(moveMonths(`${state.day.slice(0, 8)}01`, 1), -1)
  const every = [...days.keys()].sort().reverse()
  const list = state.query && !state.site ? every : every.filter((d) => d <= end)
  const newer = every.length - list.length
  if (!every.length) return el("p", { class: "empty" }, "nothing here with these filters.")
  const line = (r, i, list) => el("li", { "data-new-source": i > 0 && list[i - 1].label !== r.label },
    el("span", { class: "source" }, i === 0 || list[i - 1].label !== r.label ? r.label : el("span", { class: "sr" }, r.label)),
    el("span", { class: "grow" }, r.kind === "published" ? "published " : r.kind === "draft" ? "draft: " : "", whatOf(r), " ", faint([r.category?.toLowerCase(), SHOWN(r) !== "public" && SHOWN(r), r.hand && "by hand"].filter(Boolean).join(" · "))), el("b", {}, String(r.count)))
  const bySource = (rows) => [...rows].sort((a, b) => a.label.localeCompare(b.label) || b.count - a.count)
  let month
  return el("div", { class: "timeline" },
    newer > 0 && el("p", { class: "hint" }, `${count(newer, "newer day")} above. `, button("go to the newest", () => choose(every[0]))),
    !list.length && el("p", { class: "empty" }, "nothing this early."),
    list.slice(0, state.shown).map((day) => {
      const at = days.get(day)
      const first = day.slice(0, 7) !== month
      month = day.slice(0, 7)
      return [first && el("h3", { class: "month" }, `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`), el("section", {},
        el("h4", {}, el("button", { type: "button", "data-day": day, "aria-pressed": String(day === state.day), "aria-label": `${prettyDay(day)}: ${at.words}` },
          el("b", {}, String(Number(day.slice(8)))), el("span", {}, weekdayName(day).slice(0, 3)), el("small", {}, activities(at.n)))),
        state.site ? siteLines(day) : el("ul", {}, bySource(at.list).map(line)))]
    }).flat(),
    list.length > state.shown && button(`show ${Math.min(PAGE, list.length - state.shown)} more days`, () => { state.shown += PAGE; draw() }, "btn"))
}

/* moving */

function choose(day, focus) {
  const year = Number(day.slice(0, 4))
  if (year < 1990 || year > Number(data.today.slice(0, 4))) return
  if (day.slice(0, 7) !== state.day.slice(0, 7)) state.shown = PAGE
  state.day = day
  draw()
  if (focus) $(`.cal-view [data-day="${day}"]`)?.focus()
}
function clear() {
  Object.assign(state, FRESH)
  draw(true)
}

/** three numbers that look alike and count different things */
function counting() {
  const s = sums(data.rows)
  const undated = data.undated.reduce((n, g) => n + g.items.length + g.more, 0)
  return el("details", { class: "adds counting" }, el("summary", {}, "why the numbers differ"), el("dl", { class: "day-facts" }, [
    ["on this calendar", `${activities(s.all)}: ${count(s.solves, "solve")}, ${count(s.events, "competition")} joined, ${count(s.published, "write-up")} published.`],
    ["visitors see", `${activities(s.public)}. ${s.all > s.public ? `${s.all - s.public} ${s.all - s.public === 1 ? "is" : "are"} private.` : "nothing is private right now."}`],
    ["solve totals", `${count(data.totals.all, "solve")} on the dashboard: every recorded solve on the website once, with or without a day. ${undated} known ${undated === 1 ? "solve has" : "solves have"} no day, so ${undated === 1 ? "it is" : "they are"} not on this calendar.`],
    ["only here", "what you log by hand, competitions you joined, published write-ups, and picoctf's own number per day. none of them add to the solve totals."],
    ["counted once", "a solve that is in several places, and a number that already includes solves listed by name. a day can list more records than it counts. each one says why."],
  ].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])))
}

function calendarTab() {
  const view = el("div", { class: "cal-view" })
  const panel = el("aside", { class: "day-panel", "aria-labelledby": "day-title" })
  const said = el("p", { class: "sr", role: "status" })
  const tip = el("div", { class: "cal-tip", "aria-hidden": "true", hidden: true })
  const note = el("div", { class: "cal-note" })
  const top = el("div", { class: "cal-top" })
  const filters = el("div")
  const legend = el("p", { class: "legend" })
  const month = el("section", { class: "month-days" })
  /** the month you are in, day by day. only facts of these days: statistics have their own page later */
  function drawMonth(days) {
    month.hidden = state.view !== "year"
    if (month.hidden) return
    const at = state.day.slice(0, 7)
    const list = [...days].filter(([d]) => d.startsWith(at)).sort((a, b) => b[0].localeCompare(a[0]))
    const total = list.reduce((n, [, x]) => n + x.n, 0)
    const focused = month.contains(document.activeElement) && document.activeElement.dataset.day
    const says = (day, x) => state.site ? data.site[day].lines.map((l) => [l.verb, l.text].filter(Boolean).join(" ")).join(", ") : [...new Set(x.list.map((r) => r.label))].map((label) => {
      const mine = x.list.filter((r) => r.label === label)
      const names = mine.filter((r) => r.name).map((r) => r.name)
      return `${label}: ${names.length ? names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "") : mine.map(whatOf).join(", ")}`
    }).join(" · ")
    month.replaceChildren(el("h2", {}, `${MONTHS[Number(at.slice(5)) - 1]} ${at.slice(0, 4)}`, el("small", {}, list.length ? `${activities(total)}, ${count(list.length, "day")}` : ""),
      list.length > 0 && el("button", { class: "tiny-link end", type: "button", onclick: () => { state.view = "month"; remember.set("studio-calendar", "month"); draw() } }, "open month")),
      list.length ? el("ul", {}, list.slice(0, 6).map(([day, x]) => el("li", {}, el("button", { type: "button", "data-day": day, "aria-pressed": String(day === state.day), onclick: () => choose(day) },
        el("b", {}, prettyDay(day).slice(0, 6).toLowerCase()), el("span", { class: "grow" }, says(day, x)), el("i", {}, String(x.n)))))) : el("p", { class: "empty" }, "nothing this month."),
      list.length > 6 ? el("p", { class: "hint" }, `and ${count(list.length - 6, "more day")}.`) : "")
    if (focused) month.querySelector(`[data-day="${focused}"]`)?.focus()
  }

  const years = () => {
    const first = Math.min(...[data.rows[0]?.day ?? data.today, state.day].map((d) => Number(d.slice(0, 4))))
    const last = Number(data.today.slice(0, 4))
    return Array.from({ length: last - first + 2 }, (_, i) => String(last - i)).map((y) => [y, y])
  }
  function drawTop() {
    const step = state.view === "year" ? 12 : 1
    const word = state.view === "year" ? "year" : "month"
    const jump = (part) => (v) => choose(moveMonths(state.day, part === "month" ? Number(v) - Number(state.day.slice(5, 7)) : (Number(v) - Number(state.day.slice(0, 4))) * 12))
    const focused = document.activeElement?.closest?.(".cal-top") && document.activeElement.getAttribute("aria-label")
    top.replaceChildren(
      el("div", { class: "tool-group", role: "group", "aria-label": "view" }, VIEWS.map((v) => el("button", { class: "tool", type: "button", "aria-label": `${v} view`, "aria-pressed": String(state.view === v), onclick: () => { state.view = v; remember.set("studio-calendar", v); draw() } }, v))),
      el("div", { class: "cal-nav" },
        el("button", { class: "tool", type: "button", "aria-label": `previous ${word}`, onclick: () => choose(moveMonths(state.day, -step)) }, "‹"),
        picker("month", String(Number(state.day.slice(5, 7))), MONTHS.map((m, i) => [String(i + 1), m]), jump("month")),
        picker("year", state.day.slice(0, 4), years(), jump("year")),
        el("button", { class: "tool", type: "button", "aria-label": `next ${word}`, onclick: () => choose(moveMonths(state.day, step) > data.today && moveMonths(state.day, step).slice(0, 4) > data.today.slice(0, 4) ? state.day : moveMonths(state.day, step)) }, "›"),
        el("button", { class: "tool", type: "button", "aria-label": "go to today", onclick: () => choose(data.today, true) }, "today")),
      el("button", { class: "tool preview-switch", type: "button", "aria-label": "public preview", "aria-pressed": String(state.site), onclick: () => { state.site = !state.site; draw(true) } }, "public preview"))
    if (focused) [...top.querySelectorAll("button, select")].find((b) => b.getAttribute("aria-label") === focused)?.focus()
  }
  function drawFilters() {
    if (state.site) return filters.replaceChildren(el("p", { class: "banner" }, el("span", { class: "grow" }, "this is what visitors get, counted by the website's own code from the files on this computer. it goes live after you commit and push. private activity and private names are not in it, and filters do not apply.")))
    const topics = [...new Set(data.rows.map(topicOf).filter(Boolean))].sort().map((t) => [t, CATEGORIES.find(([k]) => k === t)?.[1] ?? t])
    const set = (key) => (v) => { state[key] = v; state.shown = PAGE; draw() }
    const date = (key, label) => {
      const { input, note: hint } = dateInput(state[key], set(key), { "aria-label": label, class: "day-field" })
      hint.className = "sr"
      input.placeholder = label
      return el("span", { class: "date-field" }, input, hint)
    }
    const on = filtered()
    filters.replaceChildren(el("details", { class: "cal-filters", open: state.open || on > 0 || undefined, ontoggle: (e) => (state.open = e.target.open) },
      el("summary", {}, "filters", el("span", { class: "faint filter-count" })),
      el("div", { class: "filters flat" },
        el("input", { type: "search", "aria-label": "search names, competitions, platforms", placeholder: "search names, competitions…", value: state.query, oninput: (e) => set("query")(e.target.value) }),
        picker("platform", state.platform, [["all", "every platform"], ...data.platforms], set("platform")),
        picker("category", state.topic, [["all", "every category"], ...topics], set("topic")),
        picker("kind of activity", state.kind, KINDS, set("kind")),
        picker("visibility", state.seen, SEEN, set("seen")),
        el("span", { class: "dates" }, date("from", "from dd/mm/yyyy"), date("to", "until dd/mm/yyyy")),
        el("button", { class: "tiny-link clear", type: "button", onclick: clear }, "clear"))))
  }

  draw = (whole) => {
    tip.hidden = true
    drawTop()
    if (whole) drawFilters()
    const { rows, days, blind } = worth()
    const on = state.site ? 0 : filtered()
    const counter = filters.querySelector(".filter-count")
    if (counter) counter.textContent = on ? ` · ${on} on` : ""
    filters.querySelector(".clear")?.toggleAttribute("hidden", !on)
    const scroll = view.querySelector(".cal-year-box")?.scrollLeft
    view.replaceChildren(state.view === "year" ? yearView(days) : state.view === "month" ? monthView(days) : timelineView(days))
    const box = view.querySelector(".cal-year-box")
    if (box) {
      if (scroll !== undefined) box.scrollLeft = scroll
      const cell = box.querySelector(`[data-day="${state.day}"]`)
      // on a narrow window the chosen day is never out of sight
      if (cell.offsetLeft < box.scrollLeft || cell.offsetLeft + 20 > box.scrollLeft + box.clientWidth) box.scrollLeft = cell.offsetLeft - box.clientWidth / 2
    }
    const period = state.view === "year" ? state.day.slice(0, 4) : state.day.slice(0, 7)
    const active = [...days].filter(([d, at]) => d.startsWith(period) && at.n)
    const total = active.reduce((n, [, at]) => n + at.n, 0)
    const where = state.view === "year" ? period : `${MONTHS[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`
    legend.replaceChildren(el("span", { class: "grow" }, `${activities(total)} on ${count(active.length, "active day")} in ${where}`),
      ...(state.view === "year" ? [el("span", { class: "scale" }, "less", [0, 1, 2, 3, 4].map((l) => el("i", { class: "cell", "data-level": l, "aria-hidden": "true" })), "more"), el("span", { class: "scale" }, el("i", { class: "cell", "data-level": 2, "data-published": "", "aria-hidden": "true" }), "write-up published"), !state.site && el("span", { class: "scale" }, el("i", { class: "cell", "data-level": 0, "data-private": "", "aria-hidden": "true" }), "only a draft")].filter(Boolean)
        : state.view === "month" ? SIGNS.filter(([k]) => (state.site ? k === "published" : true)).map(([, sign, word]) => el("span", {}, `${sign} ${word}`)) : []))
    note.replaceChildren(...[
      on > 0 && el("p", { class: "hint" }, `${activities(sums(rows).all)} in all match${sums(rows).all === 1 ? "es" : ""}.`),
      blind.length > 0 && el("p", { class: "hint blind" }, `${activities(sums(blind).all)} left out, because ${state.topic !== "all" ? "no category is known for them" : "they have no name to search in"}: ${[...Map.groupBy(blind, (r) => (r.aggregate ? `${r.label}'s numbers per day` : r.label))].map(([k, l]) => `${k} (${sums(l).all})`).join(", ")}. studio doesn't guess.`),
    ].filter(Boolean))
    drawMonth(days)
    panel.replaceChildren(...dayPanel().flat().filter(Boolean))
    said.textContent = `${prettyDay(state.day)}, ${days.get(state.day)?.words ?? "no activity"}`
  }

  const show = (cell) => {
    if (!cell || state.view === "timeline") return void (tip.hidden = true)
    const at = worthOf(cell.dataset.day)
    tip.replaceChildren(el("b", {}, prettyDay(cell.dataset.day).toLowerCase()), ` ${at}`)
    tip.hidden = false
    const [c, v] = [cell.getBoundingClientRect(), view.getBoundingClientRect()]
    tip.style.left = `${Math.max(0, Math.min(c.left - v.left + c.width / 2 - tip.offsetWidth / 2, v.width - tip.offsetWidth))}px`
    tip.style.top = `${c.top - v.top - tip.offsetHeight - 6}px`
  }
  const worthOf = (day) => view.querySelector(`[data-day="${day}"]`)?.getAttribute("aria-label").replace(/^[^:]*: /, "")
  const holder = el("div", { class: "cal-holder" }, view, tip)
  view.addEventListener("pointerover", (e) => show(e.target.closest("[data-day]")))
  view.addEventListener("pointerleave", () => (tip.hidden = true))
  view.addEventListener("focusin", (e) => e.target.matches(":focus-visible") && show(e.target.closest("[data-day]")))
  view.addEventListener("focusout", () => (tip.hidden = true))
  view.addEventListener("click", (e) => {
    const cell = e.target.closest("[data-day]")
    if (!cell) return
    const keyboard = e.detail === 0
    choose(cell.dataset.day, true)
    // on a narrow window the day is below, out of sight. with the keyboard you go there to read it
    if (keyboard) $("#day-title")?.focus()
    else if (panel.getBoundingClientRect().top > innerHeight - 120) panel.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  })
  view.addEventListener("keydown", (e) => {
    const cell = e.target.closest("[data-day]")
    if (!cell || state.view === "timeline" || e.ctrlKey || e.altKey || e.metaKey) return
    const next = keyMove(cell.dataset.day, e.key, state.view, e.shiftKey)
    if (!next) return
    e.preventDefault()
    choose(next, true)
  })
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $(`.cal-view [data-day="${state.day}"]`)?.focus()
  })

  const node = [top, filters, el("div", { class: "cal-columns" }, el("div", { class: "cal-main" }, holder, legend, note, month), panel), counting(), said]
  return { node, start: () => draw(true) }
}

/* worth a look, and without a day */

function looksTab() {
  const line = (l, settled) => {
    const doIt = (a, cls) => (a.to ? el("a", { class: cls, href: a.to }, a.label) : button(a.label, () => (a.edit ? editLogged(a.edit) : change(a.op, `${a.label}?`, "save", "saved.")), cls))
    // two answers to one question stay side by side. otherwise the first one is the likely next step
    const first = l.actions.filter((a) => a.op?.type === "rule")
    if (!first.length) first.push(...l.actions.slice(0, 1))
    const rest = [
      ...l.actions.filter((a) => !first.includes(a)).map((a) => doIt(a)),
      l.day && button("show the day", () => { state.day = l.day; state.site = false; go("#/calendar") }, ""),
      !l.fixed && button("it's fine, leave it", () => settle({ type: "fine", key: l.key }, "left as it is. it comes back if something about it changes."), ""),
    ].filter(Boolean)
    return el("li", {},
      el("div", { class: "grow" }, el("p", {}, l.text), l.more && el("p", { class: "hint" }, l.more)),
      el("div", { class: "mini-actions" },
        settled ? button("ask again", () => settle({ type: "ask-again", key: l.key }, "it is back in the list."), "btn") : [...first.map((a) => doIt(a, "btn")), rest.length > 0 && menu(l.text, rest)]))
  }
  return [
    el("p", { class: "soft" }, "days where two records may be one, or a date looks off. studio never settles these by itself."),
    data.looks.length ? el("ul", { class: "looks" }, data.looks.map((l) => line(l))) : el("p", { class: "empty" }, "nothing looks odd. every activity counts once."),
    data.settled.length > 0 && el("details", {}, el("summary", {}, `left as they are · ${data.settled.length}`), el("ul", { class: "looks" }, data.settled.map((l) => line(l, true)))),
  ]
}

function undatedTab() {
  const total = data.undated.reduce((n, g) => n + g.items.length + g.more, 0)
  return [
    el("p", { class: "soft" }, total ? `${count(total, "solve")} without a known day. they count in your totals, and are on no day of the calendar. studio never guesses a date: add one only when you know it.` : "solves without a known day would be listed here."),
    total === 0 && el("p", { class: "empty" }, "every solve has its day."),
    data.undated.map((g) => el("section", {},
      el("h2", {}, g.label, el("small", {}, [String(g.items.length + g.more), !g.public && "private"].filter(Boolean).join(" · ")), g.items.length > 0 && el("a", { class: "end", href: g.to, onclick: () => (g.group === "competition" ? undatedSolves() : undatedPractice(g.id)) }, "add days there")),
      g.note && el("p", { class: "hint" }, g.note),
      g.more > 0 && el("p", { class: "hint" }, `${g.more} of these are only part of the platform's total, with no name written down.`),
      g.items.length > 0 && el("details", { open: g.items.length <= 8 || undefined }, el("summary", {}, `the names · ${g.items.length}`),
        el("ul", { class: "names" }, g.items.map((i) => el("li", {}, el("span", { class: "grow" }, i.name), faint(i.category.toLowerCase()))))))),
  ]
}

/* the page */

export async function calendarPage() {
  const route = location.hash
  if (/^#\/calendar\/upcoming(\/|$)/.test(route)) return upcomingPage()
  await load()
  if (location.hash !== route) return
  const at = route.slice("#/calendar/".length)
  if (/^\d{4}-\d\d-\d\d$/.test(at) && prettyDay(at)) {
    state.day = at
    state.site = false
  }
  state.day ||= data.today
  // your default counts once per opening, and again when you choose another one
  if (state.opensAs !== prefs.general.calendarView) {
    state.opensAs = prefs.general.calendarView
    state.view = state.opensAs === "last" ? remember.get("studio-calendar", "year") : state.opensAs
  }
  const tab = at === "look" ? "look" : at === "undated" ? "undated" : ""
  const undated = data.undated.reduce((n, g) => n + g.items.length + g.more, 0)
  const main = tab === "look" ? { node: looksTab() } : tab === "undated" ? { node: undatedTab() } : calendarTab()
  if (tab) draw = () => {}
  $("#main").replaceChildren(el("div", { class: "page cal" },
    interrupted(data, calendarPage, "calendar"),
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "calendar"), el("p", { class: "soft" }, "what is on which day, and why it counts.")),
      !data.pending && el("button", { class: "btn solid", type: "button", onclick: (e) => act(e.currentTarget, "", () => logForm(null, state.day)) }, "log something")),
    calendarSwitch(false),
    el("nav", { class: "tabs", "aria-label": "activity" }, [["", "calendar"], ["look", `worth a look${data.looks.length ? ` · ${data.looks.length}` : ""}`], ["undated", `without a day${undated ? ` · ${undated}` : ""}`]].map(([to, label]) => el("a", { href: to ? `#/calendar/${to}` : "#/calendar", "aria-current": tab === to ? "page" : undefined }, label))),
    ...main.node.flat().filter(Boolean)))
  main.start?.()
}

/** back in this window: only redrawn when something, or the day, changed meanwhile */
export async function refreshCalendar() {
  if (!data || $("dialog")) return
  const { base, today } = data
  const fresh = await api("/api/calendar")
  if ((fresh.base !== base || fresh.today !== today) && here() && !$("dialog")) await calendarPage()
}
