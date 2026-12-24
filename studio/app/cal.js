// The one calendar, used by Activity and Upcoming: year, month, week, day and agenda of what is planned and what happened.
import { api, el, $, remember, send } from "./ui.js"
import { prefs, shownZone, showClock, showTime, take, weekStart } from "./prefs.js"
import { prettyDay } from "./parts.js"
import { picker } from "./competitions.js"
import { google, loadGoogle } from "./google.js"
import { closePop, listPop, openPop, itemPop } from "./cal-detail.js"
import { addDays, levelOf, weekday } from "../../src/lib/activity.ts"
import { isTimeZone, TIME_ZONE, zoneLabel } from "../../src/lib/time.ts"
import { byDay, inWords, keyMove, sums, yearDays, yearSummary } from "../services/calendar/view.ts"
import { wallIn } from "../services/upcoming/model.ts"
import {
  agendaDays, byStart, completedItems, countdown, dedupe, DONE, covers, daysOfItem, fit, isDeadline, isLong, isMarathon, isPoint,
  monthWeek, onDay, ongoing, scheduledItems, siteItems, step, summary, timedBlocks, weekOf,
} from "../services/calendar/items.ts"

export const VIEWS = ["year", "month", "week", "day", "agenda"]
export const KIND = {
  comp: "competition", reg: "registration deadline", wu: "write-up deadline", practice: "practice", write: "writing",
  solve: "solve", part: "competition played", published: "published", private: "private",
}
const SHOWS = ["scheduled", "completed", "both"]
const DEFAULTS = { activity: { view: "year", show: "completed" }, upcoming: { view: "agenda", show: "scheduled" } }
const HOUR = 46
const AGENDA_DAYS = 24
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

/** kept while studio is open. the chosen day is one and the same in every view and in both menus */
const shared = { date: "", types: new Set(Object.keys(KIND)), source: "", earlier: 0, open: false, opensAs: undefined }
const pages = Object.fromEntries(Object.entries(DEFAULTS).map(([name, start]) => [name, { ...start, ...remember.get(`studio-cal-${name}`, {}) }]))

let live

export const narrow = () => matchMedia("(max-width: 700px)").matches
/** side by side in one day of the week before the rest is grouped. a third column is too narrow to read at any width */
const ABREAST = 2
const pad = (n) => String(n).padStart(2, "0")
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`
const activities = (n) => `${n} ${n === 1 ? "activity" : "activities"}`
const say = (day, options) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`)).toLowerCase()
const stamp = (ms) => new Date(ms).toISOString()
const clock = (ms) => showTime(stamp(ms))
/** the page allows no style attributes, so a place is set like this */
export const place = (node, styles) => {
  Object.assign(node.style, styles)
  return node
}

/* one small sign per kind, so colour is never the only one */
const GLYPHS = {
  comp: "M3 2v12M3 3h9l-2 3 2 3H3", reg: "M3 13l1-3 7-7 2 2-7 7zM9 5l2 2", wu: "M4 2h5l3 3v9H4zM9 2v3h3M6 9h4M6 11h3", practice: "M8 2a6 6 0 100 12A6 6 0 008 2zM8 5v3l2 2",
  write: "M3 13h10M4 10l6-7 2 2-6 7H4z", solve: "M3 8.5l3.5 3.5L13 4", part: "M5 2h6v4a3 3 0 01-6 0zM5 3H2v1a3 3 0 003 3M11 3h3v1a3 3 0 01-3 3M8 9v3M5 14h6",
  published: "M8 2a6 6 0 100 12A6 6 0 008 2zM2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12", private: "M4 7h8v6H4zM6 7V5a2 2 0 014 0v2",
}
export const glyph = (type) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("viewBox", "0 0 16 16")
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
  path.setAttribute("d", GLYPHS[type])
  svg.append(path)
  return el("span", { class: "k-glyph", "aria-hidden": "true" }, svg)
}

/**
 * `host` is what the page adds: `page` (activity or upcoming), `rows(all)` filtered, `filters()` its own fields,
 * `filtered()` how many are on, `site` the public preview, `doneDetail(day)` and `extra()` buttons.
 */
export function createCalendar(host) {
  const page = pages[host.page]
  const root = el("div", { class: "kal" })
  const top = el("div", { class: "cal-top" })
  const filtersBox = el("div")
  const onNow = el("div")
  const view = el("div", { class: "cal-view" })
  const note = el("div", { class: "cal-note" })
  const said = el("p", { class: "sr", role: "status" })
  const tip = el("div", { class: "cal-tip", "aria-hidden": "true", hidden: true })
  root.append(top, filtersBox, onNow, el("div", { class: "cal-holder" }, view, tip), note, said)

  let data
  let skew = 0
  let came
  let scrolled = ""
  const zone = () => shownZone()
  const now = () => Date.now() + skew
  const today = () => wallIn(now(), zone()).day

  async function load() {
    const [calendar, upcoming] = await Promise.all([api("/api/calendar"), api("/api/upcoming"), loadGoogle()])
    data = { calendar, upcoming }
    host.loaded?.(calendar, upcoming)
    skew = Date.parse(upcoming.now) - Date.now()
    shared.date ||= today()
  }

  /* what is on it */

  const rows = () => (host.rows ? host.rows(data.calendar.rows) : { rows: data.calendar.rows, blind: [] })
  function everything() {
    if (host.site) return siteItems(data.calendar.site)
    const { upcoming } = data
    return dedupe([...scheduledItems(upcoming.events, google?.sessions ?? [], google?.events ?? {}), ...completedItems(rows().rows, zone())], upcoming.competitions)
  }
  /** the kinds and the source, on top of the page's own filters */
  const wanted = (i) => shared.types.has(i.type) && (!shared.source || i.source === shared.source)
  const showing = (show = page.show) => everything().filter((i) => host.site || ((show === "both" || (show === "completed") === i.done) && wanted(i)))
  /** what is counted as done, after every filter. plans are never in here */
  const doneRows = () => completedItems(rows().rows, zone()).filter(wanted).map((i) => i.row)

  /* one item, the same everywhere */

  /** `full` says the dates too, for where no day is written next to it */
  function timeText(item, day, full) {
    if (item.allDay) {
      if (item.day !== item.endDay) return `${say(item.day, { day: "numeric", month: "short" })} – ${say(item.endDay, { day: "numeric", month: "short" })}`
      return item.time ? `${showClock(item.time)} ${zoneLabel(TIME_ZONE)}` : "all day"
    }
    if (isPoint(item)) return clock(item.start)
    const [from, to] = daysOfItem(item, zone())
    if (from === to) return `${clock(item.start)} – ${clock(item.end)}`
    if (day && isLong(item)) return day === from ? `from ${clock(item.start)}` : day === to ? `until ${clock(item.end)}` : "all day"
    // over a week the weekday alone says nothing
    const on = full || isMarathon(item) ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "short" }
    return `${say(from, on)} ${clock(item.start)} – ${say(to, on)} ${clock(item.end)}`
  }
  const kindText = (i) => `${KIND[i.type]}${i.done ? ", completed" : ", scheduled"}${i.cancelled ? ", cancelled" : i.postponed ? ", postponed" : ""}`
  const classes = (i) => `t-${i.type} ${i.done ? "is-done" : "is-plan"}${i.cancelled ? " is-off" : ""}`
  const open = (item, anchor) => itemPop({ item, anchor, ctx })

  /** which deadline it is, in words. the stylesheet leaves it out where the box is too narrow */
  const tag = (item) => isDeadline(item) && el("span", { class: "ev-tag" }, item.type === "reg" ? "register: " : ["write-up", el("span", { class: "ev-tag-due" }, " due"), ": "])
  function chip(item, { day, time = false, cls = "", text } = {}) {
    return el("button", { type: "button", class: `ev ${classes(item)} ${isDeadline(item) ? "is-due" : ""} ${cls}`, "data-id": item.id, "aria-label": `${kindText(item)}: ${item.title}, ${timeText(item, day)}`, title: `${item.title} · ${timeText(item, day)}`,
      onclick: (e) => { e.stopPropagation(); open(item, e.currentTarget) } },
    glyph(item.type), time && !item.allDay && el("span", { class: "ev-time" }, clock(item.start)), el("span", { class: "ev-name" }, tag(item), text ?? item.title))
  }

  function line(item, day) {
    const left = countdown(item, now(), zone())
    return el("li", {}, el("button", { type: "button", class: `kal-line ${classes(item)}`, "data-id": item.id, onclick: (e) => open(item, e.currentTarget) },
      el("span", { class: "kal-time" }, timeText(item, day)),
      el("span", { class: "kal-mark" }, glyph(item.type)),
      el("span", { class: "kal-name" }, el("b", {}, item.title, left && el("em", { class: "soon" }, left)),
        el("small", {}, [KIND[item.type], item.category, item.row?.label ?? item.platform, item.played && "you took part", item.recurring && "repeats", item.cancelled && "cancelled", item.postponed && "postponed", item.gone && "gone from google", item.source === "google" && "google", item.draft && "draft"].filter(Boolean).join(" · ")))))
  }
  const list = (items, day) => el("ul", { class: "kal-lines" }, items.map((i) => line(i, day)))

  /* moving */

  function choose(day, focus) {
    const year = Number(day.slice(0, 4))
    if (year < 1990 || year > Number(today().slice(0, 4)) + 2) return
    shared.date = day
    shared.earlier = 0
    draw()
    if (focus) view.querySelector(`[data-day="${day}"]:is(button, [tabindex])`)?.focus()
  }
  function go(to, day) {
    closePop(false)
    if (day) shared.date = day
    page.view = to
    shared.earlier = 0
    remember.set(`studio-cal-${host.page}`, page)
    draw()
  }
  const ctx = { zone, now, today, timeText, kindText, line, go, choose: (day) => choose(day), data: () => data, refresh: () => refresh(true), site: () => host.site, host }

  /* the selected day */

  function dayPanel(items) {
    const day = shared.date
    const found = onDay(items, day, zone())
    const planned = found.filter((i) => !i.done)
    const done = found.filter((i) => i.done)
    const detail = page.show !== "scheduled" && host.doneDetail
    return el("aside", { class: "day-panel", "aria-labelledby": "day-title", onkeydown: (e) => e.key === "Escape" && view.querySelector(`[data-day="${day}"]:is(button, [tabindex])`)?.focus() },
      el("div", { class: "day-head" },
        el("h2", { id: "day-title", tabindex: "-1" }, prettyDay(day).toLowerCase(), el("small", {}, day === today() ? "today" : say(day, { weekday: "long" }))),
        el("button", { class: "tool", type: "button", "aria-label": "the day before", onclick: () => choose(addDays(day, -1)) }, "‹"),
        el("button", { class: "tool", type: "button", "aria-label": "the day after", onclick: () => choose(addDays(day, 1)) }, "›")),
      summary(found) && el("p", { class: "kal-summary" }, summary(found)),
      planned.length > 0 && el("section", { class: "day-group" }, el("h3", {}, "scheduled"), list(planned, day)),
      detail ? detail(day).flat() : done.length > 0 && el("section", { class: "day-group" }, el("h3", {}, "completed"), list(done, day)),
      !found.length && !detail && el("p", { class: "empty" }, "a quiet day ^^"),
      el("button", { class: "tiny-link kal-open-day", type: "button", onclick: () => go("day", day) }, "open day →"))
  }

  /* year: the website's squares across the page, the chosen day under them. only what happened is counted; plans are an outline */

  /** the year in a line. looking at plans only, nothing completed is counted or shown */
  function yearStats(year, done, counted, plans) {
    const line = (...parts) => el("p", { class: "year-stats" }, ...parts)
    if (host.site) {
      const active = [...counted].filter(([d, at]) => d.startsWith(String(year)) && at.n)
      return line(`${activities(active.reduce((n, [, at]) => n + at.n, 0))} on ${count(active.length, "active day")} in ${year}.`)
    }
    if (page.show === "scheduled") {
      const coming = plans.filter((i) => daysOfItem(i, zone()).some((d) => d.startsWith(String(year)))).length
      return line(el("b", {}, String(coming)), ` scheduled in ${year}. `, el("span", { class: "faint" }, "completed activity is not counted or shown in this view."))
    }
    const n = yearSummary(done, year)
    const figure = (value, one, many = `${one}s`) => [el("b", {}, String(value)), ` ${value === 1 ? one : many}`]
    return line(figure(n.active, "active day"), " · ", figure(n.solves, "solve"), " · ", figure(n.played, "competition played", "competitions played"), " · ", figure(n.published, "write-up"),
      el("span", { class: "faint" }, ". scheduled things are never counted."))
  }

  function yearView(items) {
    const year = Number(shared.date.slice(0, 4))
    const start = host.site ? 0 : weekStart()
    const { days, offset } = yearDays(year, start)
    const column = (day) => Math.floor((days.indexOf(day) + offset) / 7) + 1
    const done = host.site || page.show === "scheduled" ? [] : doneRows()
    const counted = host.site
      ? new Map(Object.entries(data.calendar.site).map(([day, s]) => [day, { n: s.total, published: s.published, words: `${activities(s.total)}${s.published ? ", write-up published" : ""}` }]))
      : new Map([...byDay(done)].map(([day, found]) => {
        const s = sums(found)
        return [day, { n: s.all, published: s.published > 0, hidden: s.all > s.public || s.drafts > 0, words: inWords(found) }]
      }))
    const plans = items.filter((i) => !i.done && !i.cancelled)
    const marked = new Set()
    for (const i of plans) {
      const [first, last] = daysOfItem(i, zone())
      for (let day = first, n = 0; day <= last && n < 62; day = addDays(day, 1), n++) marked.add(day)
    }
    const completed = host.site || page.show !== "scheduled"
    const cell = (day, i) => {
      const at = counted.get(day)
      const later = day > today()
      const words = at?.words ?? (!completed ? (marked.has(day) ? "" : "nothing scheduled") : later ? "not yet" : "no activity")
      return place(el("button", { type: "button", class: "cell", "data-day": day, "data-level": levelOf(at?.n ?? 0), "data-published": at?.published, "data-private": at?.hidden && !at.n, "data-today": day === today(), "data-later": later, "data-plan": marked.has(day),
        "aria-label": `${prettyDay(day)}: ${[words, marked.has(day) && "something scheduled"].filter(Boolean).join(", ")}`, "aria-pressed": String(day === shared.date), tabindex: day === shared.date ? 0 : -1 }),
      { gridColumn: String(column(day)), gridRow: String(((i + offset) % 7) + 2) })
    }
    const sample = (level, words, more = {}) => el("span", { class: "scale" }, el("i", { class: "cell", "data-level": level, "aria-hidden": "true", ...more }), words)
    return el("div", { class: "year-view" },
      yearStats(year, done, counted, plans),
      el("div", { class: "heat-box cal-year-box" }, el("div", { class: "cal-year", role: "group", "aria-label": `${year}, a column is a week. arrow keys move between days` },
        MONTHS.map((m, i) => place(el("span", { class: "month-name", "aria-hidden": "true" }, m.slice(0, 3)), { gridColumn: `${column(`${year}-${pad(i + 1)}-01`)} / span 3` })),
        days.map(cell))),
      el("p", { class: "legend" },
        completed && el("span", { class: "scale" }, "less", [0, 1, 2, 3, 4].map((l) => el("i", { class: "cell", "data-level": l, "aria-hidden": "true" })), "more"),
        completed && sample(2, "write-up published", { "data-published": true }),
        completed && !host.site && sample(0, "only a draft", { "data-private": true }),
        marked.size > 0 && sample(0, "something scheduled", { "data-plan": true })),
      dayPanel(items))
  }

  /* month: bars and names, and the selected day under them */

  function monthView(items) {
    const month = shared.date.slice(0, 7)
    const start = host.site ? 0 : weekStart()
    const weeks = []
    for (let day = weekOf(`${month}-01`, start)[0]; !weeks.length || day.slice(0, 7) <= month; day = addDays(day, 7)) weeks.push(weekOf(day, start))
    const lanes = innerHeight < 800 ? 2 : 3
    const row = (days) => {
      const { bars, hidden } = monthWeek(items, days, lanes, zone())
      const grid = el("div", { class: "week-row", role: "row" },
        days.map((d, i) => {
          const found = onDay(items, d, zone()).sort((a, b) => Number(isDeadline(b)) - Number(isDeadline(a)))
          const through = found.filter(isMarathon)
          return place(el("div", { class: `day-cell${d.slice(0, 7) !== month ? " is-out" : ""}${d === today() ? " is-now" : ""}`, role: "gridcell", "data-day": d, tabindex: d === shared.date ? 0 : -1, "aria-selected": String(d === shared.date),
            "aria-label": `${say(d, { weekday: "long", day: "numeric", month: "long" })}, ${found.length ? count(found.length, "item") : "nothing"}`, onclick: () => choose(d, true) },
          el("span", { class: "day-num" }, String(Number(d.slice(8)))),
          through.length > 0 && el("i", { class: "through", title: `ongoing: ${through.map((x) => x.title).join(", ")}` }),
          el("span", { class: "dots", "aria-hidden": "true" }, found.filter((x) => !isMarathon(x)).slice(0, 4).map((x) => el("i", { class: classes(x) })), found.length > 4 && "+")),
          { gridColumn: String(i + 1) })
        }),
        bars.map((b) => {
          const single = b.from === b.to && !isLong(b.item)
          const cut = `${b.first < days[b.from] ? "cut-left " : ""}${b.last > days[b.to] ? "cut-right" : ""}`
          return place(chip(b.item, { day: days[b.from], time: single, cls: `${b.edge ? "k-edge is-single" : single ? "is-single" : "k-bar"} ${b.edge ? "" : cut}`, text: b.edge ? `${b.edge} · ${b.item.title}` : undefined }),
            { gridColumn: `${b.from + 1} / ${b.to + 2}`, gridRow: String(b.lane + 2) })
        }),
        hidden.map((n, i) => n > 0 && place(el("button", { type: "button", class: "k-more", onclick: (e) => { e.stopPropagation(); listPop({ day: days[i], items: onDay(items, days[i], zone()), anchor: e.currentTarget, ctx }) } }, `+${n} more`), { gridColumn: String(i + 1), gridRow: String(lanes + 2) })))
      grid.style.gridTemplateRows = narrow() ? "46px" : `26px repeat(${lanes}, 22px) 18px`
      return grid
    }
    return el("div", { class: "month-view" },
      el("div", { class: "cal-month", role: "grid", "aria-label": `${say(`${month}-01`, { month: "long", year: "numeric" })}, arrow keys move between days` },
        el("div", { class: "month-head", role: "row" }, weeks[0].map((d) => el("span", { class: "month-name", role: "columnheader" }, say(d, { weekday: narrow() ? "narrow" : "short" })))),
        weeks.map(row)),
      dayPanel(items))
  }

  /* week and day: hours */

  function timeGrid(items, days) {
    const long = items.filter((i) => isLong(i) && days.some((d) => covers(i, d, zone()))).sort(byStart(zone()))
    const lanes = []
    const bars = long.map((item) => {
      const [first, last] = daysOfItem(item, zone())
      const from = Math.max(0, days.findIndex((d) => d >= first))
      const to = days.findLastIndex((d) => d <= last)
      let lane = 0
      while (lanes[lane]?.slice(from, to + 1).some(Boolean)) lane++
      lanes[lane] ??= Array(days.length).fill(false)
      lanes[lane].fill(true, from, to + 1)
      return place(chip(item, { day: days[from], cls: `k-bar ${first < days[from] ? "cut-left" : ""} ${last > days[to] ? "cut-right" : ""}`, text: item.allDay ? item.title : `${item.title} · ${timeText(item)}` }),
        { gridColumn: `${from + 2} / ${to + 3}`, gridRow: String(lane + 1) })
    })
    const rowsUsed = `1 / ${Math.max(1, lanes.length) + 1}`
    const at = wallIn(now(), zone())
    const nowTop = `${((Number(at.time.slice(0, 2)) * 60 + Number(at.time.slice(3))) / 60) * HOUR}px`
    const top_ = (minutes) => `${(minutes / 60) * HOUR}px`

    const at_ = (minutes) => showClock(minutes >= 1440 ? "24:00" : `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`)
    /** where a box stands: its hours, and its share of the day's width */
    const spot = (b) => ({ top: top_(b.from), height: `${((b.to - b.from) / 60) * HOUR - 2}px`, left: `${(b.column / b.columns) * 100}%`, width: `calc(${100 / b.columns}% - 3px)` })

    const column = (day) => {
      const all = timedBlocks(items, day, zone())
      const { blocks, more } = days.length > 1 ? fit(all, ABREAST) : { blocks: all, more: [] }
      return el("div", { class: `hours-col${day === today() ? " is-now" : ""}${day === shared.date ? " is-picked" : ""}`, "data-day": day },
        blocks.map((b) => {
          const node = chip(b.item, { day, cls: `k-block ${isPoint(b.item) ? "k-point" : ""} ${b.before ? "cut-top" : ""} ${b.after ? "cut-bottom" : ""}` })
          node.append(el("span", { class: "ev-sub" }, b.before ? `from ${clock(b.item.start)}, until ${clock(b.item.end)}` : b.after ? `${clock(b.item.start)} → next day ${clock(b.item.end)}` : timeText(b.item, day)))
          return place(node, spot(b))
        }),
        more.map((m) => place(el("button", { type: "button", class: "k-stack", "aria-haspopup": "dialog", "aria-label": `${m.hidden.length} more at the same time, ${at_(m.from)} to ${at_(m.to)}. open the list`,
          title: m.hidden.map((b) => `${timeText(b.item, day)} ${b.item.title}`).join("\n"), onclick: (e) => listPop({ day, items: m.hidden.map((b) => b.item), anchor: e.currentTarget, ctx }) },
          el("b", {}, `+${m.hidden.length}`), el("span", {}, "more")), spot(m))),
        day === at.day && place(el("div", { class: "now-line", "aria-label": `now, ${showClock(at.time)}` }), { top: nowTop }),
        day === at.day && place(el("i", { class: "now-dot", "aria-hidden": "true" }), { top: nowTop }))
    }

    const columns = (node) => {
      node.style.gridTemplateColumns = `${narrow() ? 40 : 52}px repeat(${days.length}, minmax(0, 1fr))`
      return node
    }
    return el("div", { class: `time-grid n${days.length}` },
      el("div", { class: "time-scroll", tabindex: "0", "aria-label": "hours of the day" },
        el("div", { class: "time-inner" },
          el("div", { class: "time-top" },
            columns(el("div", { class: "time-head" }, el("span", { class: "gutter" }, zoneLabel(zone())), days.map((d) => el("button", { type: "button", class: `head-day${d === today() ? " is-now" : ""}${d === shared.date ? " is-picked" : ""}`, "data-day": d, "aria-pressed": String(d === shared.date), "aria-label": say(d, { weekday: "long", day: "numeric", month: "long" }),
              onclick: () => (days.length > 1 ? go("day", d) : choose(d, true)) }, el("small", {}, say(d, { weekday: "short" })), el("b", {}, String(Number(d.slice(8)))))))),
            columns(el("div", { class: "all-day" }, place(el("span", { class: "gutter" }, "all day"), { gridRow: rowsUsed }), days.map((_, i) => place(el("i", { class: "all-bg" }), { gridColumn: String(i + 2), gridRow: rowsUsed })), bars))),
          columns(el("div", { class: "hours" },
            el("div", { class: "gutter labels" }, Array.from({ length: 24 }, (_, h) => place(el("span", {}, h ? showClock(`${pad(h)}:00`) : ""), { top: `${h * HOUR}px` })), days.includes(at.day) && place(el("b", { class: "now-time" }, showClock(at.time)), { top: nowTop })),
            days.map(column))))))
  }

  const weekView = (items) => timeGrid(items, weekOf(shared.date, weekStart()))
  function dayView(items) {
    const found = onDay(items, shared.date, zone())
    const detail = page.show !== "scheduled" && host.doneDetail
    const listed = detail ? found.filter((i) => !i.done) : found
    return el("div", { class: "day-view" }, timeGrid(items, [shared.date]),
      el("aside", { class: "day-panel", "aria-label": "this day" }, el("h2", { id: "day-title" }, "this day", el("small", {}, String(found.length))),
        summary(found) && el("p", { class: "kal-summary" }, summary(found)),
        listed.length > 0 && list(listed, shared.date),
        !found.length && el("p", { class: "empty" }, "a quiet day ^^"),
        detail && detail(shared.date).flat()))
  }

  /* agenda: by date, in the order things really start */

  function agendaView(items) {
    const backwards = page.show === "completed"
    // a search looks everywhere, also past the chosen day
    const from = backwards && host.searching?.() ? "9999-12-31" : shared.date
    const { days, earlier } = agendaDays(items, { from, zone: zone(), backwards })
    // for what is done, the days after the chosen one are the "earlier" ones of the list
    const before = backwards ? earlier.slice(0, shared.earlier) : earlier.slice(Math.max(0, earlier.length - shared.earlier))
    const shown = [...before, ...days.slice(0, AGENDA_DAYS)]
    if (!shown.length && !earlier.length) return el("p", { class: "empty" }, "nothing here with these filters.")
    const gap = (a, b) => Math.abs(Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)) - 1
    return el("div", { class: "kal-agenda" },
      earlier.length > shared.earlier && el("button", { type: "button", class: "btn small", onclick: () => { shared.earlier += 10; draw() } }, backwards ? "show newer" : "show earlier"),
      !shown.length && el("p", { class: "empty" }, backwards ? "nothing this early." : "nothing from this day on."),
      shown.flatMap(([d, found], i) => {
        const quiet = i > 0 ? gap(shown[i - 1][0], d) : 0
        return [...(quiet >= 4 ? [el("p", { class: "kal-quiet" }, `${quiet} quiet days`)] : []),
          el("section", { class: `agenda-day${d === today() ? " is-now" : ""}` },
            el("button", { type: "button", class: "agenda-date", "data-day": d, "aria-label": `open ${say(d, { weekday: "long", day: "numeric", month: "long" })}`, onclick: () => go("day", d) },
              el("b", {}, String(Number(d.slice(8)))), el("span", {}, `${say(d, { weekday: "short" })} · ${say(d, { month: "short" })}${d.slice(0, 4) === today().slice(0, 4) ? "" : ` ${d.slice(0, 4)}`}`), d === today() && el("em", {}, "today")),
            list(found, d))]
      }),
      days.length > AGENDA_DAYS && el("button", { type: "button", class: "btn small", onclick: () => choose(days[AGENDA_DAYS][0]) }, backwards ? "older days" : "later days"))
  }

  /* the toolbar */

  function heading() {
    const day = shared.date
    if (page.view === "year") return day.slice(0, 4)
    if (page.view === "month") return say(day, { month: "long", year: "numeric" })
    if (page.view === "day") return say(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })
    if (page.view === "agenda") return `from ${say(day, { day: "numeric", month: "short", year: "numeric" })}`
    const days = weekOf(day, weekStart())
    return `${say(days[0], { day: "numeric", month: days[0].slice(5, 7) === days[6].slice(5, 7) ? undefined : "short" })} – ${say(days[6], { day: "numeric", month: "short" })}`
  }

  const move = (by) => choose(step(page.view, shared.date, by))
  const filtersOn = () => (Object.keys(KIND).length - shared.types.size) + (shared.source ? 1 : 0) + (host.filtered?.() ?? 0)

  async function savePrefs(values) {
    await send("/api/settings/prefs", { section: "general", values, hash: (await api("/api/settings/start")).hash })
    take(await api("/api/settings/start"))
    draw()
  }

  function zonePop(anchor) {
    const zones = ["computer", "site", "Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => isTimeZone(z))]
    const words = { computer: "like this computer", site: "where solves are counted" }
    const value = prefs.general.displayZone
    openPop(anchor, "time zone and week",
      el("h3", {}, "time zone and week"),
      el("label", { class: "kal-field" }, el("span", {}, "timezone"), picker("time zone on screen", value, [...new Set([value, ...zones])].map((z) => [z, words[z] ?? z.replaceAll("_", " ")]), (v) => savePrefs({ displayZone: v }))),
      el("label", { class: "kal-field" }, el("span", {}, "week starts on"), picker("a week starts on", prefs.general.weekStart, [["monday", "monday"], ["sunday", "sunday"]], (v) => savePrefs({ weekStart: v }))),
      el("p", { class: "faint" }, "the same two as in settings. a day without a clock time never moves."),
      el("dl", { class: "kal-keys" }, [["← → ↑ ↓", "move the chosen day"], ["pgup pgdn", "previous, next"], ["t", "today"], ["y m w d a", "views"], ["g", "pick a date"], ["f", "filters"], ["enter", "open the chosen day"], ["esc", "close, or back"]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])))
  }

  function drawTop() {
    const focused = top.contains(document.activeElement) && document.activeElement.getAttribute("aria-label")
    const word = page.view === "agenda" ? "week" : page.view
    const date = el("input", { type: "date", class: "kal-pick", value: shared.date, "aria-label": "go to date", onchange: (e) => e.target.value && choose(e.target.value) })
    top.replaceChildren(
      el("div", { class: "kal-row" },
        el("div", { class: "cal-nav" },
          el("button", { class: "tool", type: "button", "aria-label": "go to today", onclick: () => choose(today()) }, "today"),
          el("button", { class: "tool step", type: "button", "aria-label": `previous ${word}`, onclick: () => move(-1) }, "‹"),
          el("button", { class: "tool step", type: "button", "aria-label": `next ${word}`, onclick: () => move(1) }, "›"),
          el("strong", { class: "kal-range", "aria-live": "polite" }, heading()), date),
        el("div", { class: "tool-group kal-views", role: "group", "aria-label": "view" }, VIEWS.map((v) => el("button", { class: "tool", type: "button", "aria-label": `${v} view`, "aria-pressed": String(page.view === v), onclick: () => go(v) }, v)))),
      el("div", { class: "kal-row second" },
        !host.site && el("div", { class: "tool-group kal-show", role: "group", "aria-label": "show" }, SHOWS.map((s) => el("button", { class: "tool", type: "button", "aria-label": `show ${s}`, "aria-pressed": String(page.show === s), onclick: () => { page.show = s; shared.earlier = 0; remember.set(`studio-cal-${host.page}`, page); draw() } }, el("i", { class: `kal-key is-${s}`, "aria-hidden": "true" }), s))),
        el("span", { class: "grow" }),
        host.extra?.(),
        el("button", { class: "tool", type: "button", "aria-label": "time zone and week", "aria-haspopup": "dialog", onclick: (e) => zonePop(e.currentTarget) }, zoneLabel(zone()))))
    if (focused) [...top.querySelectorAll("button, input")].find((b) => b.getAttribute("aria-label") === focused)?.focus()
  }

  /** built once per whole redraw, so typing in a search keeps the cursor */
  function drawFilters() {
    if (host.site) return filtersBox.replaceChildren(el("p", { class: "banner" }, el("span", { class: "grow" }, "this is what visitors get, counted by the website's own code from the files on this computer. it goes live after you commit and push. private activity and private names are not in it, and filters do not apply.")))
    const on = filtersOn()
    filtersBox.replaceChildren(el("details", { class: "cal-filters", open: shared.open || on > 0 || undefined, ontoggle: (e) => (shared.open = e.target.open) },
      el("summary", {}, "filters", el("span", { class: "faint filter-count" })),
      host.filters?.(),
      el("fieldset", { class: "kal-kinds" }, el("legend", { class: "sr" }, "kinds"), Object.entries(KIND).map(([type, label]) => el("label", { class: `t-${type} ${DONE.includes(type) ? "is-done" : "is-plan"}` },
        el("input", { type: "checkbox", checked: shared.types.has(type), onchange: (e) => { e.target.checked ? shared.types.add(type) : shared.types.delete(type); draw() } }), el("span", { class: "kal-mark" }, glyph(type)), label))),
      el("div", { class: "filters flat" },
        picker("source", shared.source, [["", "google and studio"], ["google", "google calendar only"], ["studio", "studio only"]], (v) => { shared.source = v; draw() }),
        el("button", { class: "tiny-link clear", type: "button", onclick: () => { shared.types = new Set(Object.keys(KIND)); shared.source = ""; host.clear?.(); draw(true) } }, "clear"))))
  }

  function drawOnNow() {
    const running = host.site ? [] : showing("scheduled").filter((i) => i.type === "comp" && ongoing(i, now(), zone()))
    onNow.replaceChildren(...(running.length ? [el("p", { class: "on-now" }, el("span", { class: "faint" }, "on now"),
      running.slice(0, 2).map((i) => el("button", { type: "button", class: "t-comp", onclick: (e) => open(i, e.currentTarget) }, glyph("comp"), el("b", {}, i.title), el("small", {}, countdown(i, now(), zone())))),
      running.length > 2 && el("button", { type: "button", class: "tiny-link", onclick: (e) => listPop({ day: today(), items: running, anchor: e.currentTarget, ctx }) }, `+${running.length - 2} more`))] : []))
  }

  function draw(whole) {
    tip.hidden = true
    drawTop()
    if (whole) drawFilters()
    const counter = filtersBox.querySelector(".filter-count")
    const on = host.site ? 0 : filtersOn()
    if (counter) counter.textContent = on ? ` · ${on} on` : ""
    filtersBox.querySelector(".clear")?.toggleAttribute("hidden", !on)
    drawOnNow()
    const focused = view.contains(document.activeElement) && document.activeElement
    const back = focused && (focused.dataset.day ? `[data-day="${shared.date}"]:is(button, [tabindex])` : focused.dataset.id ? `[data-id="${CSS.escape(focused.dataset.id)}"]` : focused.getAttribute("aria-label") && `[aria-label="${CSS.escape(focused.getAttribute("aria-label"))}"]`)
    const hours = view.querySelector(".time-scroll")
    const kept = hours && { top: hours.scrollTop, left: hours.scrollLeft }
    const across = view.querySelector(".cal-year-box")?.scrollLeft
    const items = showing()
    view.dataset.view = page.view
    view.replaceChildren({ year: yearView, month: monthView, week: weekView, day: dayView, agenda: agendaView }[page.view](items))

    const scroll = view.querySelector(".time-scroll")
    if (scroll) {
      const key = `${page.view}:${shared.date}`
      const same = scrolled === key && kept
      scroll.scrollTop = same ? kept.top : 8.5 * HOUR
      if (same) scroll.scrollLeft = kept.left
      // on a phone the week is three days wide: start where the chosen day is
      else if (page.view === "week" && narrow()) {
        const head = scroll.querySelector(`.head-day[data-day="${shared.date}"]`)
        if (head) scroll.scrollLeft = head.offsetLeft - head.offsetWidth - 40
      }
      scrolled = key
    }
    const box = view.querySelector(".cal-year-box")
    if (box) {
      if (across !== undefined) box.scrollLeft = across
      const cell = box.querySelector(`[data-day="${shared.date}"]`)
      // on a narrow window the chosen day is never out of sight
      if (cell && (cell.offsetLeft < box.scrollLeft || cell.offsetLeft + 20 > box.scrollLeft + box.clientWidth)) box.scrollLeft = cell.offsetLeft - box.clientWidth / 2
    }
    if (back) view.querySelector(back)?.focus({ preventScroll: true })

    const blind = host.site ? [] : rows().blind
    note.replaceChildren(...[
      on > 0 && page.show !== "scheduled" && el("p", { class: "hint" }, `${activities(sums(doneRows()).all)} in all match.`),
      blind.length > 0 && el("p", { class: "hint blind" }, `${activities(sums(blind).all)} left out, because no category or name is known for them. studio doesn't guess.`),
    ].filter(Boolean))
    said.textContent = `${prettyDay(shared.date)}, ${count(onDay(items, shared.date, zone()).length, "item")}`
  }

  /* hint on a year square, and the keys */

  const hint = (cell) => {
    if (!cell || page.view !== "year") return void (tip.hidden = true)
    tip.replaceChildren(el("b", {}, prettyDay(cell.dataset.day).toLowerCase()), ` ${cell.getAttribute("aria-label").replace(/^[^:]*: /, "")}`)
    tip.hidden = false
    const [c, v] = [cell.getBoundingClientRect(), view.getBoundingClientRect()]
    place(tip, { left: `${Math.max(0, Math.min(c.left - v.left + c.width / 2 - tip.offsetWidth / 2, v.width - tip.offsetWidth))}px`, top: `${c.top - v.top - tip.offsetHeight - 6}px` })
  }
  view.addEventListener("pointerover", (e) => hint(e.target.closest(".cell[data-day]")))
  view.addEventListener("pointerleave", () => (tip.hidden = true))
  view.addEventListener("focusin", (e) => e.target.matches(":focus-visible") && hint(e.target.closest(".cell[data-day]")))
  view.addEventListener("focusout", () => (tip.hidden = true))
  view.addEventListener("click", (e) => {
    const cell = e.target.closest(".cell[data-day]")
    if (!cell) return
    choose(cell.dataset.day, true)
    const panel = view.querySelector(".day-panel")
    // on a narrow window the day is below, out of sight
    if (e.detail && panel.getBoundingClientRect().top > innerHeight - 120) panel.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  })

  function key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".kal-pop, dialog[open]")) return
    if (e.target !== document.body && !root.contains(e.target)) return
    if (e.target.closest("input, select, textarea, summary")) return
    const onDayCell = e.target.matches(".cell[data-day], .day-cell, .head-day, .cal-view")
    if (e.key === "Escape") {
      if (page.view === "day" && came) {
        go(came)
        view.querySelector(`[data-day="${shared.date}"]:is(button, [tabindex])`)?.focus()
        came = undefined
      }
      return
    }
    const moved = (onDayCell || e.target === document.body) && ["year", "month"].includes(page.view) ? keyMove(shared.date, e.key, page.view, e.shiftKey) : undefined
    const across = (onDayCell || e.target === document.body) && ["week", "day", "agenda"].includes(page.view) ? { ArrowLeft: -1, ArrowRight: 1 }[e.key] : undefined
    if (moved) {
      e.preventDefault()
      choose(moved, true)
    } else if (across) {
      e.preventDefault()
      choose(addDays(shared.date, across), true)
    } else if (e.key === "Enter" && e.target.matches(".cell[data-day], .day-cell")) {
      e.preventDefault()
      came = page.view
      go("day", e.target.dataset.day)
      view.querySelector(".head-day")?.focus()
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault()
      move(e.key === "PageUp" ? -1 : 1)
    } else if (e.key === "t") choose(today())
    else if (e.key === "g") {
      e.preventDefault()
      const input = top.querySelector(".kal-pick")
      input.focus()
      try { input.showPicker?.() } catch {}
    } else if (e.key === "f") {
      e.preventDefault()
      const details = filtersBox.querySelector(".cal-filters")
      if (details) (details.open = !details.open), details.querySelector("summary").focus()
    } else {
      const to = VIEWS.find((v) => v[0] === e.key)
      if (to) go(to)
    }
  }

  async function refresh(always) {
    if (!root.isConnected || !data) return
    const before = JSON.stringify([data.calendar.base, data.calendar.today, data.upcoming.base, google?.synced, google?.error])
    await load()
    if (!always && before === JSON.stringify([data.calendar.base, data.calendar.today, data.upcoming.base, google?.synced, google?.error])) return
    // never under something you are doing
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)
    if (!root.isConnected || $("dialog[open]") || (!always && (document.querySelector(".kal-pop") || typing))) return
    // a search you are typing keeps its field
    draw(!typing)
    host.changed?.()
  }

  const calendar = {
    root,
    load,
    draw,
    refresh,
    key,
    data: () => data,
    date: () => shared.date,
    /** from a link or another page */
    open(day) {
      shared.date = day
    },
    start() {
      live = calendar
      // your default counts once per opening, and again when you choose another one
      if (host.page === "activity" && shared.opensAs !== prefs.general.calendarView) {
        shared.opensAs = prefs.general.calendarView
        if (shared.opensAs !== "last") page.view = shared.opensAs === "timeline" ? "agenda" : shared.opensAs
      }
      if (!VIEWS.includes(page.view)) page.view = DEFAULTS[host.page].view
      if (!SHOWS.includes(page.show)) page.show = DEFAULTS[host.page].show
      draw(true)
    },
  }
  return calendar
}

addEventListener("keydown", (e) => live?.root.isConnected && live.key(e))
let wasNarrow = narrow()
addEventListener("resize", () => {
  if (narrow() === wasNarrow) return
  wasNarrow = narrow()
  closePop(false)
  if (live?.root.isConnected) live.draw()
})
// the line for now moves on by itself, never under something you are doing
setInterval(() => {
  if (live?.root.isConnected && !document.hidden && !document.querySelector(".kal-pop, dialog[open]") && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) live.draw()
}, 60_000)
addEventListener("hashchange", () => closePop(false))
