// The activity page: the shared calendar, what one completed day is made of, and what is worth a second look.
import { act, api, count, el, $, go, menu, notice, send } from "./ui.js"
import { solvedClock } from "./prefs.js"
import { dateInput, prettyDay } from "./parts.js"
import { CATEGORIES as NAMES } from "./writeups.js"
import { modal, review, savedNotice } from "./save-preview.js"
import { interrupted, lookAtUndated as undatedSolves, picker } from "./competitions.js"
import { lookAtUndated as undatedPractice } from "./practice.js"
import { calendarSwitch, upcomingPage } from "./upcoming.js"
import { createCalendar } from "./cal.js"
import { SOURCES } from "../../src/lib/activity.ts"
import { byDay, FRESH, pick, sums, topicOf } from "../services/calendar/view.ts"

const CATEGORIES = Object.entries(NAMES)
const KINDS = [["all", "everything"], ["practice", "practice"], ["competition", "competitions"], ["writeup", "write-ups"], ["hand", "logged by hand"]]
const SEEN = [["all", "public and private"], ["public", "public"], ["private", "private"]]

/** kept while studio is open, so changing the view or coming back changes nothing else */
const state = { site: false, ...FRESH }
let data

const here = () => location.hash.startsWith("#/calendar") && !location.hash.startsWith("#/calendar/upcoming")
const activities = (n) => `${n} ${n === 1 ? "activity" : "activities"}`
const faint = (text) => el("span", { class: "faint" }, text)
const filtered = () => Object.keys(FRESH).filter((k) => state[k] !== FRESH[k]).length

/* changes: always looked at first, always with a way back */

async function change(op, title, label, text) {
  const again = async () => { if (here()) await calendarPage() }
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
  const again = async () => { await calendarPage() }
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
    calendar.open(f.day)
    calendar.draw()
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

/** what one day is made of, as it happened. the calendar draws the date and what is scheduled above it */
function completedDay(day) {
  const all = byDay(data.rows).get(day) ?? []
  const { rows } = pick(all, state)
  const s = sums(all)
  if (state.site) return [el("p", { class: "soft" }, activities(data.site[day]?.total ?? 0)), siteLines(day)]
  const add = day <= data.today && !data.pending && button("log something on this day", () => logForm(null, day), "btn")
  if (!all.length) return [el("p", { class: "empty" }, day > data.today ? "this day has not come yet." : "nothing on this day."), add]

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
  return [
    el("p", { class: "day-total" }, el("strong", {}, String(s.all)), ` ${s.all === 1 ? "activity" : "activities"}`),
    el("dl", { class: "day-facts" }, facts.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    groups.map(([label, list]) => el("section", { class: "day-group" }, el("h3", {}, label), el("ul", {}, list.map(rowNode)))),
    rows.length < all.length && el("p", { class: "hint" }, `${all.length - rows.length} more on this day ${all.length - rows.length === 1 ? "does" : "do"} not match your filters. `, button("show all", () => clear())),
    silent > 0 && el("p", { class: "hint" }, `${count(all.length, "record")} here, ${s.all} ${s.all === 1 ? "counts" : "count"}. ${silent} ${silent === 1 ? "is" : "are"} listed with 0, because ${silent === 1 ? "it is" : "they are"} a draft, or already inside another number.`),
    why.length > 0 && el("details", { class: "adds" }, el("summary", {}, `how ${s.all} adds up`), el("ul", {}, why.map(([r, w]) => el("li", {}, el("span", {}, el("b", {}, r.name ?? (r.kind === "published" ? "write-up" : r.label)), ": ", w))))),
    el("details", { class: "adds" }, el("summary", {}, "what visitors see"), siteLines(day)),
    add]
}

/* your own fields, above the calendar's */

function filterFields() {
  const topics = [...new Set(data.rows.map(topicOf).filter(Boolean))].sort().map((t) => [t, CATEGORIES.find(([k]) => k === t)?.[1] ?? t])
  const set = (key) => (v) => { state[key] = v; calendar.draw() }
  const date = (key, label) => {
    const { input, note: hint } = dateInput(state[key], set(key), { "aria-label": label, class: "day-field" })
    hint.className = "sr"
    input.placeholder = label
    return el("span", { class: "date-field" }, input, hint)
  }
  return el("div", { class: "filters flat" },
    el("input", { type: "search", "aria-label": "search names, competitions, platforms", placeholder: "search names, competitions…", value: state.query, oninput: (e) => set("query")(e.target.value) }),
    picker("platform", state.platform, [["all", "every platform"], ...data.platforms], set("platform")),
    picker("category", state.topic, [["all", "every category"], ...topics], set("topic")),
    picker("kind of activity", state.kind, KINDS, set("kind")),
    picker("visibility", state.seen, SEEN, set("seen")),
    el("span", { class: "dates" }, date("from", "from dd/mm/yyyy"), date("to", "until dd/mm/yyyy")))
}

function clear() {
  Object.assign(state, FRESH)
  calendar.draw(true)
}

const calendar = createCalendar({
  page: "activity",
  loaded: (fresh) => (data = fresh),
  get site() { return state.site },
  rows: (all) => pick(all, state),
  filters: filterFields,
  filtered,
  searching: () => Boolean(state.query.trim()),
  clear: () => Object.assign(state, FRESH),
  doneDetail: completedDay,
  extra: () => el("button", { class: "tool preview-switch", type: "button", "aria-label": "public preview", "aria-pressed": String(state.site), onclick: () => { state.site = !state.site; calendar.draw(true) } }, "public preview"),
})

/** three numbers that look alike and count different things */
function counting() {
  const s = sums(data.rows)
  const undated = data.undated.reduce((n, g) => n + g.items.length + g.more, 0)
  return el("details", { class: "adds counting" }, el("summary", {}, "why the numbers differ"), el("dl", { class: "day-facts" }, [
    ["on this calendar", `${activities(s.all)}: ${count(s.solves, "solve")}, ${count(s.events, "competition")} joined, ${count(s.published, "write-up")} published.`],
    ["visitors see", `${activities(s.public)}. ${s.all > s.public ? `${s.all - s.public} ${s.all - s.public === 1 ? "is" : "are"} private.` : "nothing is private right now."}`],
    ["solve totals", `${count(data.totals.all, "solve")} on the dashboard: your practice and competition lists, plus published competition write-ups with no record there, each solve once, with or without a day. ${undated} known ${undated === 1 ? "solve has" : "solves have"} no day, so ${undated === 1 ? "it is" : "they are"} not on this calendar.`],
    ["only here", "what you log by hand, competitions you joined, solved dates from write-ups outside competitions with no record, and picoctf's own number per day. none of them add to the solve totals."],
    ["counted once", "a solve that is in several places, and a number that already includes solves listed by name. a day can list more records than it counts. each one says why."],
    ["scheduled", "what is only planned is on the calendar, and in none of these numbers."],
  ].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])))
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
      l.day && button("show the day", () => { calendar.open(l.day); state.site = false; go("#/calendar") }, ""),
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
  await calendar.load()
  if (location.hash !== route) return
  const at = route.slice("#/calendar/".length)
  if (/^\d{4}-\d\d-\d\d$/.test(at) && prettyDay(at)) {
    calendar.open(at)
    state.site = false
  }
  const tab = at === "look" ? "look" : at === "undated" ? "undated" : ""
  const undated = data.undated.reduce((n, g) => n + g.items.length + g.more, 0)
  const main = tab === "look" ? looksTab() : tab === "undated" ? undatedTab() : [calendar.root, counting()]
  $("#main").replaceChildren(el("div", { class: "page cal" },
    interrupted(data, calendarPage, "calendar"),
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "activity"), el("p", { class: "soft" }, "what is on which day, and why it counts.")),
      !data.pending && el("button", { class: "btn solid", type: "button", onclick: (e) => act(e.currentTarget, "", () => logForm(null, calendar.date())) }, "log something")),
    calendarSwitch(false),
    el("nav", { class: "tabs", "aria-label": "activity" }, [["", "calendar"], ["look", `worth a look${data.looks.length ? ` · ${data.looks.length}` : ""}`], ["undated", `without a day${undated ? ` · ${undated}` : ""}`]].map(([to, label]) => el("a", { href: to ? `#/calendar/${to}` : "#/calendar", "aria-current": tab === to ? "page" : undefined }, label))),
    ...main.flat().filter(Boolean)))
  if (!tab) calendar.start()
}

/** back in this window, or after a sync: only redrawn when something, or the day, changed meanwhile */
export async function refreshCalendar(changed) {
  if (!data || $("dialog")) return
  if (calendar.root.isConnected) return calendar.refresh(changed)
  const { base, today } = data
  const fresh = await api("/api/calendar")
  if ((fresh.base !== base || fresh.today !== today) && here() && !$("dialog")) await calendarPage()
}
