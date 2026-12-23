// Statistics: five tabs over one question to the server. It only reads; every
// correction happens on the page that owns the record.
import { api, count, el, $, go, remember } from "./ui.js"
import { weekStart } from "./prefs.js"
import { dateInput, prettyDay } from "./parts.js"
import { picker } from "./competitions.js"
import { bars, columns, forgetRadar, legend, line, narrow, percent, radar, readout, speaks, still } from "./statistics-charts.js"
import { ceiling, daysBetween, groupFor, NOT_LISTED } from "../services/statistics/engine.ts"

const TABS = [["", "overview"], ["categories", "categories"], ["practice", "practice"], ["competitions", "competitions"], ["writeups", "write-ups"]]
const RANGES = [["all", "all time"], ["7", "last 7 days"], ["30", "last 30 days"], ["90", "last 90 days"], ["month", "this month"], ["year", "this year"], ["y", "a year…"], ["custom", "from – to…"]]
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")

const START = { range: "all", year: "", from: "", to: "", kind: "", platform: "", category: "", visibility: "", compare: false }
const state = { ...START, ...remember.get("studio-statistics", {}), mode: "combined", span: "", axis: "", picked: "", more: false, quality: false }
let data = null
let asked = 0
let shown = ""
let seen = null

const here = () => location.hash.startsWith("#/statistics")
const tabNow = () => location.hash.split("/")[2] ?? ""

function query() {
  const q = new URLSearchParams({ range: state.range, week: String(weekStart()) })
  for (const key of ["year", "from", "to", "kind", "platform", "category", "visibility"]) if (state[key]) q.set(key, state[key])
  if (state.compare) q.set("compare", "1")
  return q.toString()
}

async function load() {
  const mine = ++asked
  const next = await api(`/api/statistics?${query()}`)
  // an older answer never covers a newer question
  if (mine !== asked || !here()) return false
  data = next
  return true
}

export async function statisticsPage() {
  if (!$("#main .page.stats")) {
    shown = ""
    seen = null
    forgetRadar()
  }
  if (await load()) draw()
}

export async function refreshStatistics() {
  if (!here() || /INPUT|SELECT/.test(document.activeElement?.tagName)) return
  if (await load()) draw()
}

async function choose(changes) {
  Object.assign(state, changes, "range" in changes && { span: "" })
  const { range, year, from, to, kind, platform, category, visibility, compare } = state
  remember.set("studio-statistics", { range, year, from, to, kind, platform, category, visibility, compare })
  if (await load()) draw()
}
const set = (changes) => { Object.assign(state, changes); draw() }

/* words */

const month = (key, long) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${long ? key.slice(0, 4) : key.slice(2, 4)}`
const week = (key, long) => (long ? `week of ${prettyDay(key)}` : `${Number(key.slice(8))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`)
const plural = (n, word) => count(n, word)
const span = (p) => (p ? `${prettyDay(p.from)} – ${prettyDay(p.to)}` : "all time")
const section = (title, note, ...children) => el("section", { class: "block" }, el("h2", {}, title, note && el("small", {}, note)), ...children)
const segments = (name, items, current, onpick) =>
  el("div", { class: "segments", role: "group", "aria-label": name }, items.map(([key, label]) => el("button", { type: "button", "aria-pressed": String(current === key), "aria-label": `${name}: ${label}`, onclick: () => onpick(key) }, label)))

/* the filters */

function filters() {
  const { options } = data
  const select = (name, label, list, key) => el("label", { class: "pick" }, el("span", {}, label), picker(state[key], state[key], list, (value) => choose({ [key]: value }), { "aria-label": name }))
  const narrowed = ["platform", "category", "visibility"].filter((key) => state[key]).length
  return el("div", { class: "filters" },
    picker("period", state.range, RANGES, (range) => choose({ range, year: state.year || options.years[0] })),
    state.range === "y" && picker("year", state.year, options.years.map((y) => [y, y]), (year) => choose({ year })),
    state.range === "custom" && el("span", { class: "range" },
      dateInput(state.from, (from) => choose({ from }), { "aria-label": "from, day/month/year" }),
      dateInput(state.to, (to) => choose({ to }), { "aria-label": "to, day/month/year" })),
    segments("what", [["", "everything"], ["practice", "practice"], ["competition", "competitions"]], state.kind, (kind) => choose({ kind })),
    el("button", { class: "btn toggle", type: "button", "aria-pressed": String(state.compare && state.range !== "all"), disabled: state.range === "all", title: state.range === "all" ? "choose a period first" : undefined, onclick: () => choose({ compare: !state.compare }) }, "compare with before"),
    el("details", { class: "more", open: state.more, ontoggle: (e) => (state.more = e.currentTarget.open) },
      el("summary", {}, narrowed ? `more filters · ${narrowed} on` : "more filters"),
      el("div", { class: "more-row" },
        select("platform", "platform", [["", "any"], ...options.platforms], "platform"),
        select("category", "category", [["", "any"], ...options.categories.map((c) => [c, c])], "category"),
        select("visibility", "visibility", [["", "everything"], ["public", "counted on your website"], ["private", "only in studio"]], "visibility"),
        narrowed || state.kind || state.range !== "all" ? el("button", { class: "tool", type: "button", onclick: () => choose({ ...START }) }, "clear all") : null)))
}

/** said whenever a period leaves something out */
const leftOut = () => data.period && data.undated > 0 && el("p", { class: "aside" }, `${plural(data.undated, "solve")} without a date ${data.undated === 1 ? "is" : "are"} not in this period.`)

/* overview */

function figure(label, value, note, before) {
  const now = typeof value === "number" ? value : undefined
  const delta = before !== undefined && now !== undefined ? now - before : undefined
  return el("div", { class: "figure" },
    el("dt", {}, label),
    el("dd", {}, String(value)),
    note && el("dd", { class: "note" }, note),
    delta !== undefined && el("dd", { class: "note delta" }, delta === 0 ? `same as before (${before})` : `${delta > 0 ? "▲" : "▼"} ${Math.abs(delta)} from ${before}`))
}

function summary() {
  const { figures: f, previous: p, streaks, coverage } = data
  const streak = (s) => plural(s.length, "day")
  const group = (name, ...figures) => el("div", { class: `group ${name}` }, el("h2", {}, name), el("dl", { class: "figures" }, figures))
  const hidden = data.quality.site.here.private
  const about = data.period ? "dated, in this period" : [
    coverage.unnamed > 0 && `${coverage.unnamed} from platform totals, no names`,
    data.undated > 0 && `${data.undated} without a date`,
    hidden > 0 && `${hidden} private, not on the website`,
  ].filter(Boolean).join(" · ")
  return el("div", { class: "summary" },
    group("solved", figure("total solves", f.total, about, p?.total),
    figure("practice", f.practice, "", p?.practice),
    figure("competition", f.competition, "", p?.competition),
    figure("competitions", f.competitions, "taken part in", p?.competitions)),
    group("showing up", figure("active days", f.activeDays, "", p?.activeDays),
    figure("current streak", streak(streaks.current), streaks.current.length ? (streaks.current.today ? "includes today" : "today is still open") : "nothing since yesterday"),
    figure("longest streak", streak(streaks.longest), streaks.longest.length ? `until ${prettyDay(streaks.longest.to)}` : "")),
    group("written", figure("write-ups", f.published, "published", p?.published),
      figure("write-up coverage", coverage.percent === undefined ? "–" : `${Math.round(coverage.percent)}%`, coverage.of ? `${coverage.published} of ${coverage.of} solves` : "nothing to cover")))
}

const solveList = (solves, limit = 40) => el("ul", { class: "solves" },
  [...solves].sort((a, b) => (b.day ?? "").localeCompare(a.day ?? "") || (a.name ?? "~").localeCompare(b.name ?? "~")).slice(0, limit).map((s) =>
    el("li", {},
      el("a", { class: "grow", href: s.to }, s.name ?? `${s.n} without names`),
      el("span", { class: "faint" }, s.event ?? s.platformName),
      s.writeup && el("span", { class: "pill" }, s.writeup.status === "draft" ? "draft" : "written up"),
      el("span", { class: "meta" }, s.day ? prettyDay(s.day) : "no date"))),
  solves.length > limit && el("li", { class: "faint" }, `and ${solves.length - limit} more on their own pages`))

function radarSection() {
  const { radar: now, radarBefore: before, axes } = data
  const all = (r) => (r ? r.axes.map((a) => a.practice + a.competition) : [])
  // one scale for every switch and both periods
  const max = ceiling(Math.max(0, ...all(now), ...all(before)))
  const total = all(now).reduce((a, b) => a + b, 0)
  const picked = axes.find(([key]) => key === state.axis)
  const overall = data.solves.filter((s) => state.mode === "combined" || s.group === state.mode).reduce((n, s) => n + s.n, 0)
  const related = picked && data.solves.filter((s) => s.category === picked[0] && (state.mode === "combined" || s.group === state.mode))
  return section("five categories", `${plural(total, "solve")} of ${data.figures.total}`,
    segments("radar shows", [["combined", "together"], ["practice", "practice"], ["competition", "competitions"]], state.mode, (mode) => set({ mode })),
    before && legend([[state.mode, span(data.period)], ["was", `before: ${span(data.before)}`]]),
    radar({ axes: now.axes, before: before?.axes, mode: state.mode, max, overall, picked: state.axis, onPick: (axis) => set({ axis: state.axis === axis ? "" : axis }) }),
    el("p", { class: "aside" }, "how your solves are spread over five categories. it counts solves, it does not measure skill. every point uses the same scale."),
    now.outside.length > 0 && el("p", { class: "aside outside" }, "not on the radar: ", now.outside.map((o) => `${o.label} ${o.n}${o.children.length ? ` (${o.children.map((c) => `${c.label} ${c.n}`).join(", ")})` : ""}`).join(" · ")),
    picked && el("div", { class: "drill" },
      el("h3", {}, `${picked[1]} · ${plural(related.reduce((n, s) => n + s.n, 0), "solve")}`, el("button", { class: "tool", type: "button", "aria-label": "close the list", onclick: () => set({ axis: "" }) }, "✕")),
      related.length ? solveList(related, 12) : el("p", { class: "empty" }, "none here.")))
}

const categoryBars = (onPick, picked) => {
  const listed = data.categories.filter((c) => c.label !== NOT_LISTED)
  const rest = data.categories.find((c) => c.label === NOT_LISTED)
  const sum = listed.reduce((n, c) => n + c.n, 0)
  return el("div", {},
    listed.length
      ? bars({ title: "solves by category", items: listed.map((c) => ({ label: c.label, n: c.n, parts: [["practice", c.practice], ["competition", c.competition]], children: c.children })), picked, onPick })
      : el("p", { class: "empty" }, "no solve here has a category."),
    rest && el("p", { class: "aside uncategorised" },
      el("button", { class: "back", type: "button", "aria-pressed": String(picked === NOT_LISTED), onclick: () => onPick(NOT_LISTED) }, `${plural(rest.n, "solve")} without a category`),
      ` are not in the bars: platform totals that came without names. percentages are of the ${sum} that have one. together: ${sum + rest.n}.`))
}

function progress() {
  const { activity, cumulative } = data
  const short = data.period && daysBetween(data.period.from, data.period.to) <= 100
  const per = state.span || (short ? "weekly" : "monthly")
  const items = activity[per]
  const label = per === "weekly" ? week : per === "monthly" ? month : (k) => k
  const pointLabel = (k, long) => (k.length === 10 ? (long ? prettyDay(k) : week(k)) : month(k, long))
  return section("over time", "",
    segments("per", [["weekly", "week"], ["monthly", "month"], ["yearly", "year"]], per, (s) => set({ span: s })),
    items.length
      ? columns({ title: `activity per ${per.replace("ly", "")}, by practice, competitions and write-ups`, items, label, grow: !seen })
      : el("p", { class: "empty" }, "no dated activity here."),
    el("p", { class: "aside" }, "activity as your calendar counts it: solves, rooms, events and publishing.",
      activity.aggregate ? ` ${activity.aggregate} of it are a platform's own numbers, without names.` : ""),
    el("h3", {}, "solves adding up"),
    cumulative.length
      ? line({ title: "dated solves, adding up", items: cumulative, label: pointLabel, grow: !seen })
      : el("p", { class: "empty" }, "no dated solves here."),
    data.undated > 0 && el("p", { class: "aside" }, `only dated solves are on this line. ${plural(data.undated, "solve")} without a date ${data.undated === 1 ? "is" : "are"} apart.`))
}

function consistency() {
  const { activity, streaks } = data
  const row = (label, value, note) => el("div", {}, el("dt", {}, label), el("dd", {}, value, note && el("small", {}, note)))
  const run = (s) => (s.length ? `${prettyDay(s.from)} – ${prettyDay(s.to)}` : "")
  return section("consistency", "",
    el("dl", { class: "facts" },
      row("activity streak now", plural(streaks.current.length, "day"), streaks.current.length && !streaks.current.today ? "today still counts" : ""),
      row("solve streak now", plural(streaks.currentSolve.length, "day")),
      row("longest activity streak", plural(streaks.longest.length, "day"), run(streaks.longest)),
      row("longest solve streak", plural(streaks.longestSolve.length, "day"), run(streaks.longestSolve)),
      row("active days", String(activity.activeDays), `${plural(activity.solveDays, "day")} with a solve`),
      row("active weeks", String(activity.activeWeeks)),
      row("most in one day", activity.bestDay ? String(activity.bestDay.count) : "–", activity.bestDay ? prettyDay(activity.bestDay.day) : ""),
      row("best month", activity.bestMonth ? String(activity.bestMonth.count) : "–", activity.bestMonth ? month(activity.bestMonth.month, true) : ""),
      row("solves per solve day", activity.perSolveDay ? activity.perSolveDay.toFixed(2) : "–", activity.datedDays ? `${plural(activity.datedSolves, "dated solve")} ÷ ${plural(activity.datedDays, "day")}` : "")),
    el("details", { class: "how" }, el("summary", {}, "how these are counted"),
      el("ul", {},
        el("li", {}, `a day is a day in ${data.zone.replaceAll("_", " ")}, as on your calendar.`),
        el("li", {}, "activity streak: days in a row with anything your calendar counts, publishing included."),
        el("li", {}, "solve streak: days in a row with a solve or a room. a platform's number for a day counts, though it does not say what was solved."),
        el("li", {}, "a streak now is still alive when its last day was yesterday. it is always about today, whatever period you choose."),
        el("li", {}, "a longest streak is looked for inside the period you choose."),
        el("li", {}, activity.byHand ? `what you log by hand counts like anything else: ${activity.byHand} here, on ${plural(activity.handDays, "day")}.` : "what you log by hand counts like anything else."),
        el("li", {}, "solves per solve day: your dated solves, over the days that have one. a platform's total for a day and what you log by hand are in neither."),
        el("li", {}, "upcoming events, reminders and bookmarks never count."))))
}

function quality() {
  const q = data.quality
  const issue = (one, many, list, effect) => list.length > 0 && el("li", {},
    el("details", {}, el("summary", {}, el("b", {}, String(list.length)), ` ${list.length === 1 ? one : many}`), el("p", { class: "aside" }, effect),
      el("ul", {}, list.slice(0, 15).map((i) => el("li", {}, el("a", { class: "grow", href: i.to }, i.label), el("span", { class: "faint" }, i.where))),
        list.length > 15 && el("li", { class: "faint" }, `and ${list.length - 15} more`))))
  const { site } = q
  const issues = [
    issue("solve without a date", "solves without a date", q.undated, "in all time totals. left out of periods, comparisons, days, streaks and the line of solves."),
    issue("solve without a category", "solves without a category", q.uncategorised, "counted, but not in any category and not on the radar."),
    issue("unrated solve", "unrated solves", q.unrated, "their difficulty is not known. shown as unrated."),
    issue("total without names", "totals without names", q.unnamed, "the part of a platform's total you never listed. no date, category or write-up can be tied to it."),
    issue("unlinked write-up", "unlinked write-ups", q.unlinked, "tied to no solve, so they cover none."),
    issue("possible duplicate", "possible duplicates", q.duplicates, "each one counts until you say otherwise."),
  ].filter(Boolean)
  const same = site.practice === site.here.practice && site.competitions === site.here.competitions
  return el("details", { class: "quality", open: state.quality, ontoggle: (e) => (state.quality = e.currentTarget.open) },
    el("summary", {}, "data quality", el("small", {}, issues.length || q.unreadable.length ? `${plural(issues.length + q.unreadable.length, "thing")} to know` : "nothing to fix")),
    el("p", { class: "aside" }, "nothing here is changed for you."),
    q.unreadable.length > 0 && el("ul", {}, q.unreadable.map((text) => el("li", {}, text))),
    el("ul", { class: "issues" }, issues),
    q.calendarTotals > 0 && el("p", { class: "aside" }, `your calendar also has ${q.calendarTotals} from platforms' own numbers. they make days active, and are never added to solves.`),
    el("p", { class: "aside" },
      `against your website: practice ${site.here.practice} here and ${site.practice} there, competitions ${site.here.competitions} here and ${site.competitions} there.`,
      site.here.private ? ` ${site.here.private} more are on private platforms, only here.` : "",
      same ? "" : " a difference means something is not rebuilt yet: saving on that page brings the public numbers up to date."))
}

const overview = () => [
  summary(),
  leftOut(),
  el("div", { class: "pair" },
    radarSection(),
    section("by category", "every one, also outside the five",
      data.categories.length ? [legend([["practice", "practice"], ["competition", "competitions"]]), categoryBars((label) => { state.picked = label; go("#/statistics/categories") })] : el("p", { class: "empty" }, "no solves here."))),
  progress(),
  consistency(),
  quality(),
]

/* categories */

function categories() {
  if (!data.categories.length) return [el("p", { class: "empty" }, "no solves for these filters.")]
  const picked = data.categories.find((c) => c.label === state.picked) ?? data.categories.find((c) => c.label !== NOT_LISTED) ?? data.categories[0]
  const solves = data.solves.filter((s) => (!s.name ? NOT_LISTED : groupFor(s)) === picked.label)
  const tally = (list) => [...list.reduce((map, [key, n]) => map.set(key, (map.get(key) ?? 0) + n), new Map())].sort((a, b) => b[1] - a[1])
  const rated = tally(solves.filter((s) => s.rated && s.name).map((s) => [`${s.platformName}: ${s.difficulty ?? "unrated"}`, s.n]))
  const topics = tally(solves.flatMap((s) => (s.topic && s.topic.toLowerCase() !== picked.label ? [[s.topic.toLowerCase(), s.n]] : [])))
  const tags = tally(solves.flatMap((s) => (s.tags ?? []).map((t) => [t, s.n])))
  const chips = (title, list) => list.length > 0 && el("div", { class: "tally" }, el("h3", {}, title), el("ul", {}, list.map(([key, n]) => el("li", {}, key, el("b", {}, String(n))))))
  const cover = picked.coverage
  return [
    leftOut(),
    el("div", { class: "pair" },
      section("all categories", `${data.categories.length}`, legend([["practice", "practice"], ["competition", "competitions"]]), categoryBars((label) => set({ picked: label }), picked.label)),
      el("section", { class: "block detail", "aria-live": "polite" },
        el("h2", {}, picked.label, el("small", {}, plural(picked.n, "solve"))),
        el("dl", { class: "facts" },
          el("div", {}, el("dt", {}, "practice"), el("dd", {}, String(picked.practice))),
          el("div", {}, el("dt", {}, "competitions"), el("dd", {}, String(picked.competition))),
          el("div", {}, el("dt", {}, "last known solve"), el("dd", {}, picked.last ? prettyDay(picked.last) : "unknown", picked.undated > 0 && el("small", {}, `${picked.undated} without a date`))),
          el("div", {}, el("dt", {}, "write-ups"), el("dd", {}, `${cover.published} published`, el("small", {}, `${cover.draft} draft · ${cover.none} without`)))),
        picked.months.length > 0
          ? columns({ title: `${picked.label}, per month`, items: picked.months.map((m) => ({ ...m, practice: m.total })), label: month, unit: "dated solve" })
          : el("p", { class: "empty" }, "no dated solves, so there is no trend to draw."),
        chips("difficulty, each platform on its own scale", rated),
        chips("topics", topics),
        chips("tags", tags),
        el("h3", {}, "records"),
        solveList(solves))),
  ]
}
/* practice */

function practice() {
  const list = data.platforms.filter((p) => p.total > 0 || p.backlog > 0 || p.activeDays > 0)
  if (!list.length) return [el("p", { class: "empty" }, "no practice for these filters.")]
  const cover = (p) => (p.restricted ? "not allowed" : p.coverage.of ? `${p.coverage.published} of ${p.coverage.of}` : "–")
  return [
    leftOut(),
    section("platforms", "difficulty words mean something else on each one",
      el("div", { class: "scroll" }, el("table", { class: "data" },
        el("thead", {}, el("tr", {}, ["platform", "solves", "dated", "active days", "last activity", "backlog", "revisit", "written up"].map((h) => el("th", { scope: "col" }, h)))),
        el("tbody", {}, list.map((p) => el("tr", {},
          el("th", { scope: "row" }, el("a", { href: `#/platform/${p.id}` }, p.name), !p.public && el("span", { class: "pill" }, "private")),
          [p.total, p.dated, p.activeDays, p.last ? prettyDay(p.last) : "unknown", p.backlog, p.revisit, cover(p)].map((v) => el("td", {}, String(v))))))))),
    el("div", { class: "platforms" }, list.filter((p) => p.total > 0).map((p) => el("section", { class: "block" },
      el("h2", {}, p.name, el("small", {}, plural(p.total, "solve"))),
      p.difficulty.length > 0 && [el("h3", {}, "difficulty"), bars({ title: `${p.name}: difficulty`, items: p.difficulty.map((d) => ({ label: d.label.toLowerCase(), n: d.n })) })],
      el("h3", {}, "what it was about"),
      bars({ title: `${p.name}: categories`, items: p.categories.slice(0, 8).map((c) => ({ label: c.label, n: c.n })) }),
      p.categories.length > 8 && el("p", { class: "aside" }, `and ${p.categories.length - 8} smaller ones`),
      el("p", {}, el("a", { href: `#/platform/${p.id}` }, `open ${p.name} →`))))),
  ]
}

/* competitions */

function competitions() {
  const list = data.competitions
  if (!list.length) return [el("p", { class: "empty" }, "no competition you took part in for these filters."), el("p", {}, el("a", { href: "#/competitions" }, "open competitions →"))]
  const solved = list.reduce((n, c) => n + c.solves, 0)
  const top = list.reduce((a, b) => (b.solves > a.solves ? b : a))
  const inOrder = [...list].filter((c) => c.start).sort((a, b) => a.start.localeCompare(b.start))
  const spread = [...list.flatMap((c) => c.categories).reduce((map, c) => map.set(c.label, (map.get(c.label) ?? 0) + c.n), new Map())].sort((a, b) => b[1] - a[1])
  const when = (c) => (c.start ? prettyDay(c.start) : "unknown")
  return [
    el("dl", { class: "figures" },
      figure("taken part in", list.length, "", data.previous?.competitions),
      figure("your solves", solved, "teammates' are not here", data.previous?.competition),
      figure("on average", (solved / list.length).toFixed(1), "per competition"),
      figure("most in one", top.solves, top.name)),
    leftOut(),
    el("div", { class: "pair" },
      section("in order", inOrder.length < list.length ? `${list.length - inOrder.length} without a start date are not here` : "your solves, oldest first",
        inOrder.length ? bars({ title: "your solves per competition", items: inOrder.map((c) => ({ label: c.name, n: c.solves, parts: [["competition", c.solves]] })) }) : el("p", { class: "empty" }, "no competition with a start date.")),
      section("your categories", "competition solves only",
        spread.length ? bars({ title: "categories in competitions", items: spread.map(([label, n]) => ({ label, n, parts: [["competition", n]] })) }) : el("p", { class: "empty" }, "no solves."))),
    section("history", "points and places are per event, and not comparable between events",
      el("div", { class: "scroll" }, el("table", { class: "data history" },
        el("thead", {}, el("tr", {}, ["competition", "started", "your solves", "your points", "team score", "place", "written up"].map((h) => el("th", { scope: "col" }, h)))),
        el("tbody", {}, list.map((c) => el("tr", {},
          el("th", { scope: "row" }, el("a", { href: `#/competition/${c.id}` }, c.name), c.stage && el("span", { class: "faint" }, ` · ${c.stage}`)),
          [when(c), c.solves,
            c.points ? `${c.points.sum}${c.points.of < c.solves ? ` (${c.points.of} of ${c.solves})` : ""}` : "–",
            c.score ?? "–",
            c.rank === undefined ? "–" : c.teams ? `${c.rank} of ${c.teams}` : String(c.rank),
            c.coverage.of ? `${c.coverage.published} of ${c.coverage.of}` : "–",
          ].map((v, i) => el("td", { "data-label": ["started", "your solves", "your points", "team score", "place", "written up"][i] }, String(v))))))))),
  ]
}

/* write-ups */

function writeups() {
  const w = data.writeups
  const { coverage } = w
  const days = (n) => `${Math.round(n * 10) / 10} day${n === 1 ? "" : "s"}`
  const missing = data.solves.filter((s) => s.group === "competition" && s.name && !s.writeup)
  const share = el("span", { class: "meter", role: "img", "aria-label": `${coverage.published} of ${coverage.of} solves have a published write-up` },
    [["writeup", coverage.published], ["draft", coverage.draft], ["none", coverage.none]].filter(([, n]) => n).map(([key, n]) => {
      const part = el("i", { "data-series": key, tabindex: "0", ...speaks([`${n} ${key === "writeup" ? "published" : key === "draft" ? "with a draft" : "without"}`, percent(n, coverage.of)]) })
      part.style.flexGrow = String(n)
      return part
    }))
  return [
    el("dl", { class: "figures" },
      figure("published", w.published, data.period ? "in this period" : w.notes ? `${w.notes} of them notes` : "", data.previous?.published),
      figure("drafts", w.drafts, "all of them"),
      figure("solves written up", coverage.published),
      figure("solves with a draft", coverage.draft),
      figure("solves without", coverage.none),
      figure("coverage", coverage.percent === undefined ? "–" : `${Math.round(coverage.percent)}%`, `${coverage.published} of ${coverage.of}`)),
    leftOut(),
    section("coverage", "published write-ups over solves that can have one",
      coverage.of ? [el("div", { "data-chart": "meter" }, share, readout()), legend([["writeup", "published"], ["draft", "draft"], ["none", "none"]])] : el("p", { class: "empty" }, "no solve here can have a write-up."),
      el("p", { class: "aside" }, `${coverage.published} ÷ ${coverage.of}. left out: ${coverage.unnamed} that are only part of a total, and ${coverage.restricted} on platforms that ask for no write-ups.`)),
    el("div", { class: "pair" },
      section("published over time", "by the day it went public",
        w.timeline.length ? columns({ title: "write-ups published per month", items: w.timeline.map((t) => ({ ...t, writeup: t.total })), label: month, unit: "write-up", grow: true }) : el("p", { class: "empty" }, "nothing published yet.")),
      section("from solve to published", "",
        w.wait
          ? el("dl", { class: "facts" },
              el("div", {}, el("dt", {}, "median"), el("dd", {}, days(w.wait.median))),
              el("div", {}, el("dt", {}, "average"), el("dd", {}, days(w.wait.average))),
              el("div", {}, el("dt", {}, "counted"), el("dd", {}, plural(w.wait.of, "solve"))))
          : el("p", { class: "empty" }, "needs a solve with both days known."),
        w.waitUnknown + w.waitBefore > 0 && el("p", { class: "aside" }, `left out: ${w.waitUnknown} with a day missing, ${w.waitBefore} published before the recorded solve day.`))),
    section("unfinished", w.unfinished.length ? "oldest first, by the day written in them" : "",
      w.unfinished.length
        ? el("ul", { class: "solves" }, w.unfinished.slice(0, 12).map((d) => el("li", {}, el("a", { class: "grow", href: `#/edit/${d.id}` }, d.title), el("span", { class: "meta" }, d.written ? `written ${prettyDay(d.written)}` : "no date written down"))))
        : el("p", { class: "empty" }, "no drafts waiting."),
      el("p", {}, el("a", { href: "#/writeups" }, "all write-ups →"))),
    section("competition solves without a write-up", missing.length ? `${missing.length}. open one to start a draft, nothing is made by itself` : "",
      missing.length
        ? el("ul", { class: "solves" }, missing.slice(0, 30).map((s) => el("li", {}, el("a", { class: "grow", href: s.to }, s.name), el("span", { class: "faint" }, s.event), s.hold && el("span", { class: "hold" }, `wait: ${s.hold}`))))
        : el("p", { class: "empty" }, "every recorded one has something."),
      el("p", { class: "aside" }, "only publish a solution when the event's rules allow it.")),
  ]
}

/* the page */

let line_
function slide(nav) {
  const current = nav?.querySelector("[aria-current]")
  if (!current) return
  const bar = el("i", { class: "indicator", "aria-hidden": "true" })
  current.append(bar)
  const { left: x, top: y, width } = current.getBoundingClientRect()
  if (line_ && line_.y === y && line_.x !== x && !still()) {
    bar.animate([{ transform: `translateX(${line_.x - x}px) scaleX(${line_.width / width})` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(.23, 1, .32, 1)" })
  }
  line_ = { x, y, width }
}

// a phone that turns gets the other radar
narrow.addEventListener("change", () => draw())

function draw() {
  if (!here() || !data) return
  const tab = TABS.some(([key]) => key === tabNow()) ? tabNow() : ""
  if (tab !== shown) seen = null
  const focus = document.activeElement?.closest?.("#main") && (document.activeElement.getAttribute("aria-label") ?? document.activeElement.dataset.axis)
  const top = scrollY
  const body = data.empty
    ? [el("div", { class: "nothing" },
        el("p", {}, "nothing to count yet."),
        el("p", { class: "soft" }, "add a solve or write something, and it shows up here."),
        el("p", { class: "actions" }, el("a", { class: "btn", href: "#/practice" }, "open practice"), el("a", { class: "btn", href: "#/competitions" }, "open competitions")))]
    : ({ "": overview, categories, practice, competitions, writeups })[tab]()
  $("#main").replaceChildren(el("div", { class: "page up stats" },
    el("header", {}, el("h1", {}, "statistics"), el("p", { class: "soft" }, `your own numbers, only on this computer · ${span(data.period)}`)),
    !data.empty && filters(),
    el("nav", { class: "tabs", "aria-label": "statistics" }, TABS.map(([key, label]) => el("a", { href: key ? `#/statistics/${key}` : "#/statistics", "aria-current": tab === key ? "page" : undefined }, label))),
    el("div", { class: tab === shown ? "view" : "view enter" }, body.flat(Infinity).filter(Boolean))))
  shown = tab
  seen = true
  slide($("#main .page.stats .tabs"))
  scrollTo(0, top)
  if (focus) {
    const found = $(`#main [aria-label="${CSS.escape(focus)}"]`) ?? $(`#main [data-axis="${CSS.escape(focus)}"]`)
    found?.focus({ preventScroll: true })
  }
}
