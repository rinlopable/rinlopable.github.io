// Upcoming competitions: discover, your watchlist, your schedule. Private, all of it.
import { act, ago, api, count, el, $, go, menu, notice, remember, send } from "./ui.js"
import { shownZone, showDate, showTime, weekStart } from "./prefs.js"
import { dateInput, prettyDay } from "./parts.js"
import { modal, review as competitionReview } from "./save-preview.js"
import { picker } from "./competitions.js"
import { google, googleSection, googleStatus, loadGoogle, needsYou, sessionsSection } from "./google.js"
import { zoneLabel } from "../../src/lib/time.ts"
import {
  beforeWords, CHOICES, closes, conflictsOf, daysOf, dayOfMoment, hoursOf, isDayOnly, LABELS, nextDeadline, nextDay, onWeekend, opens, passed,
  PRESETS, registrationOf, remindersOf, stateOf, STATUSES, changesOf, wallIn, lasting, weekendOf,
} from "../services/upcoming/model.ts"

const ROUTE = "#/calendar/upcoming"
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
const TABS = [["discover", "discover"], ["", "watchlist"], ["schedule", "schedule"]]
const STATUS_WORDS = { watching: "watching", registered: "registered", participating: "taking part", participated: "took part", skipped: "skipped" }
const STATE_WORDS = { upcoming: "upcoming", live: "live now", ended: "ended", started: "started, end unknown", unknown: "date unknown", cancelled: "cancelled", postponed: "postponed" }
// the field, what is coming, and what to say once it is over
const WHAT = { registration: ["regDeadline", "registration closes", "registration closed"], start: ["start", "it starts", "it started"], end: ["end", "it ends", "it ended"], writeup: ["writeupDeadline", "write-ups due", "write-ups were due"] }
const FILTERS = { query: "", status: "all", saved: "all", registration: "all", format: "all", duration: "all", online: false, weekend: false, from: "", to: "", when: "" }

/** kept while studio is open */
const state = { ...FILTERS, sort: "start", view: remember.get("studio-upcoming", "agenda"), month: "", past: false, picked: new Set(), open: false }
let data
let redraw = () => {}

export const loadUpcoming = async () => (data = await api("/api/upcoming"))
const here = () => location.hash.startsWith(ROUTE)
const zone = () => shownZone()
const now = () => Date.now() + skew
/** the server's clock, so a test with another day sees the same day everywhere */
let skew = 0

/* words */

const relative = (ms) => {
  const gap = ms - now()
  const [n, unit] = Math.abs(gap) >= 2 * 86_400_000 ? [Math.round(Math.abs(gap) / 86_400_000), "day"] : Math.abs(gap) >= 2 * 3_600_000 ? [Math.round(Math.abs(gap) / 3_600_000), "hour"] : [Math.max(1, Math.round(Math.abs(gap) / 60_000)), "minute"]
  return gap >= 0 ? `in ${count(n, unit)}` : `${count(n, unit)} ago`
}
const stamp = (moment) => (isDayOnly(moment) ? prettyDay(moment).toLowerCase() : `${showDate(moment)}, ${showTime(moment)}`)
export const momentText = (moment) => (isDayOnly(moment) ? `${stamp(moment)} (day only)` : `${stamp(moment)} ${zoneLabel(zone())}`)
export function rangeText(e) {
  if (!e.start) return e.end ? `ends ${momentText(e.end)}` : "date not known"
  if (!e.end) return `${momentText(e.start)}, end not known`
  if (e.start === e.end) return momentText(e.start)
  if (!isDayOnly(e.start) && !isDayOnly(e.end) && dayOfMoment(e.start, zone()) === dayOfMoment(e.end, zone())) return `${showDate(e.start)}, ${showTime(e.start)} – ${showTime(e.end)} ${zoneLabel(zone())}`
  return `${stamp(e.start)} → ${momentText(e.end)}`
}
const lengthText = (hours) => (hours === undefined ? undefined : hours >= 48 && hours % 24 === 0 ? `${hours / 24} days` : count(hours, "hour"))
const today = () => dayOfMoment(new Date(now()).toISOString(), zone())
/** how long a running one has left, as far as its end is known */
const leftText = (e) => (stateOf(e, now(), zone()) !== "live" || !e.end ? undefined : isDayOnly(e.end) ? `last day ${prettyDay(e.end).toLowerCase()}` : `${lasting(Date.parse(e.end) - now())} left`)
const badge = (kind, text) => el("span", { class: "badge", "data-kind": kind }, text)
const link = (url, text) => el("a", { href: url, target: "_blank", rel: "noreferrer noopener" }, text ?? url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), " ↗")

/* changes */

/** after something about google changed */
async function again() {
  await Promise.all([loadUpcoming(), loadGoogle()])
  if (here()) redraw()
}

async function reload() {
  await loadUpcoming()
  if (here()) redraw()
}

function saidSaved(text, undo) {
  notice(text)
  if (undo === undefined) return
  $("#main .notice")?.append(" ", el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", async () => {
    await send("/api/upcoming/undo", { version: undo.version, base: data.base })
    await reload()
    notice("undone.")
  }) }, "undo"))
}

/** a one-click change. when the list moved on meanwhile, it is read again and said */
async function quick(op, text) {
  try {
    const done = await send("/api/upcoming/quick", { op, base: data.base })
    await reload()
    if (text) saidSaved(text, done.undo)
  } catch (error) {
    if (error.status !== 409) throw error
    await reload()
    notice(`${error.message}. this page is up to date again.`, true)
  }
}

const changeList = (lines) => el("ul", { class: "changes" }, lines.map((l) => el("li", {}, el("b", {}, l.label), " ", l.before === "—" ? l.after : `${l.before}  →  ${l.after}`)))
const says = (kind, items) => items.length > 0 && el("ul", { class: `says ${kind}` }, items.map((m) => el("li", {}, m)))

/** shows what `op` would change, and saves it on your yes */
async function looked(op, title, label, text) {
  const base = data.base
  const planned = await send("/api/upcoming/plan", { op, base })
  const done = await modal(title, el("div", { class: "save-preview" }, says("warning", planned.preview.warnings), says("info", planned.preview.infos),
    planned.empty ? el("p", { class: "hint" }, "nothing would change.") : changeList(planned.preview.lines),
    el("p", { class: "where" }, el("b", {}, "stays on this computer"), " data/activity/private/upcoming.json. nothing on the website changes.")),
  { wide: true, label: planned.empty ? undefined : label, run: () => send("/api/upcoming/save", { op, base, token: planned.token, confirm: true }) })
  if (!done) return false
  await reload()
  saidSaved(text, done.undo)
  return true
}

const untouched = (e) => e.status === "watching" && !e.notes && !e.reminders && !e.competition && e.source.kind === "ctftime"

/** takes it off the watchlist. with something of yours on it, you are asked first */
async function unsave(e) {
  const op = { type: "delete", id: e.id }
  if (!untouched(e)) return looked(op, `remove “${e.name}”?`, "remove it", "removed.")
  const base = data.base
  const planned = await send("/api/upcoming/plan", { op, base })
  const done = await send("/api/upcoming/save", { op, base, token: planned.token, confirm: true })
  await reload()
  saidSaved("removed from your watchlist.", done.undo)
}

const bookmark = (on, name, run) => el("button", {
  class: "bookmark", type: "button", "aria-pressed": String(on), "aria-label": `${on ? "remove" : "save"} ${name}`, title: on ? "saved. click to remove" : "save to your watchlist",
  onclick: (ev) => { const b = ev.currentTarget; act(b, "", async () => { await run(); if (!on) $(`[aria-label="remove ${CSS.escape(name)}"]`)?.classList.add("just") }) },
}, el("span", { "aria-hidden": "true" }, on ? "★" : "☆"))

/* the form */

const zones = () => {
  const all = Intl.supportedValuesOf("timeZone")
  const first = ["Asia/Jakarta", "Asia/Makassar", "UTC"]
  return [...first, ...all.filter((z) => !first.includes(z))].map((z) => [z, z])
}

export async function editForm(old) {
  const zoneNow = old?.zone ?? data.zone
  const f = { zone: zoneNow }
  const moment = (m) => (!m ? { day: "", time: "" } : isDayOnly(m) ? { day: m, time: "" } : (({ day, time }) => ({ day, time }))(wallIn(Date.parse(m), zoneNow)))
  for (const key of ["name", "organizer", "website", "registrationUrl", "platformUrl", "ctftimeUrl", "format", "mode", "participation", "teamSize", "eligibility", "location", "called", "verified", "publishNote", "notes"]) f[key] = old?.[key] ?? ""
  for (const key of ["start", "end", "regDeadline", "writeupDeadline", "embargo"]) f[key] = moment(old?.[key])
  if (old?.hours) f.hours = old.hours
  if (old?.ctftimeId) f.ctftimeId = old.ctftimeId

  const field = (key, input, hint) => el("div", { class: "field" }, el("label", { for: `u-${key}` }, LABELS[key]), input, hint && (typeof hint === "string" ? el("p", { class: "hint" }, hint) : hint))
  const text = (key, props = {}, hint) => field(key, el("input", { id: `u-${key}`, value: f[key], autocomplete: "off", ...props, oninput: (e) => (f[key] = e.target.value) }), hint)
  const area = (key, hint) => field(key, el("textarea", { id: `u-${key}`, rows: 3, oninput: (e) => (f[key] = e.target.value) }, f[key]), hint)
  const choose = (key, options) => field(key, picker(LABELS[key], f[key], [["", "not known"], ...options.map((o) => [o, o])], (v) => (f[key] = v), { id: `u-${key}` }))
  const when = (key, hint) => {
    const date = dateInput(f[key].day, (iso) => (f[key].day = iso), { id: `u-${key}` })
    const time = el("input", { type: "time", value: f[key].time, "aria-label": `${LABELS[key]}, time`, oninput: (e) => (f[key].time = e.target.value) })
    return el("div", { class: "field" }, el("label", { for: `u-${key}` }, LABELS[key]), el("div", { class: "moment" }, date.input, time), date.note, hint && el("p", { class: "hint" }, hint))
  }

  const content = el("div", { class: "up-form" },
    text("name", { required: true, autofocus: true }),
    text("organizer"),
    el("fieldset", {}, el("legend", {}, "when"),
      field("zone", picker(LABELS.zone, f.zone, zones(), (v) => (f.zone = v), { id: "u-zone" }), "the zone the organizer states. times below are typed in it."),
      when("start"), when("end", "leave the time empty when only the day is known."),
      when("regDeadline"), when("writeupDeadline"),
      choose("called", CHOICES.called)),
    el("fieldset", {}, el("legend", {}, "links"), text("website", { type: "url" }), text("registrationUrl", { type: "url" }), text("platformUrl", { type: "url" }), text("ctftimeUrl", { type: "url" })),
    el("fieldset", {}, el("legend", {}, "who and how"), text("format", {}, "jeopardy, attack-defense…"), choose("mode", CHOICES.mode), text("location"), choose("participation", CHOICES.participation), text("teamSize"), area("eligibility")),
    el("fieldset", {}, el("legend", {}, "yours"), area("notes", "never exported and never published."), when("embargo", "studio warns you if you publish a write-up before this."), area("publishNote"),
      field("verified", dateInput(f.verified, (iso) => (f.verified = iso), { id: "u-verified" }).input, "when you last checked this against the official page.")))

  const clean = await modal(old ? `edit “${old.name}”` : "add a competition", content, {
    wide: true, label: "review", run: async () => {
      const op = { type: old ? "edit" : "add", ...(old && { id: old.id }), fields: structuredClone(f) }
      // a mistake shows here, with the form still open
      await send("/api/upcoming/plan", { op, base: data.base })
      return op
    },
  })
  if (clean) await looked(clean, old ? "save these changes?" : "add this competition?", "save", old ? "saved." : "added to your watchlist. next: it is under upcoming, where you can set reminders or export a calendar file.")
}

/* calendar files */

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar" }))
  el("a", { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
const ONE_TIME = "a file is one copy made now. later changes don't reach your calendar by themselves: export and import again. studio never writes to a calendar."

export async function exportDialog(events, what) {
  let deadlines = false
  const file = events.length === 1 ? `${events[0].name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "competition"}.ics` : "rinverse-competitions.ics"
  const done = await modal(`export ${what}`, el("div", {},
    el("label", { class: "confirm" }, el("input", { type: "checkbox", onchange: (e) => (deadlines = e.target.checked) }), "registration and write-up deadlines as their own entries"),
    el("p", { class: "hint" }, "holds names, dates and public links. never your notes, status or reminders."),
    el("p", { class: "hint" }, ONE_TIME)),
  { label: "save the file", run: () => send("/api/upcoming/export", { ids: events.map((e) => e.id), deadlines }) })
  if (!done) return
  if (!done.entries) return void notice("none of these has a date yet, so there is nothing to put in a calendar.", true)
  download(file, done.text)
  notice(`saved ${file} with ${count(done.entries, "entry").replace("entrys", "entries")}.${done.skipped.length ? ` left out, no start date: ${done.skipped.join(", ")}.` : ""}`)
}

/** the review of a file or of news from ctftime: tick what you take over */
async function takeOver(makeOp, title) {
  const base = data.base
  const { preview } = await send("/api/upcoming/plan", { op: makeOp(undefined), base })
  const take = {}
  const rows = preview.items.map((item) => {
    if (item.kind === "same") return el("li", {}, el("b", {}, item.name), " ", el("span", { class: "faint" }, "already saved, nothing new"))
    if (item.kind === "new") {
      take[item.key] = item.take
      return el("li", {}, el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: item.take, onchange: (e) => (take[item.key] = e.target.checked) }), el("b", {}, item.name), el("span", { class: "faint" }, "new")))
    }
    take[item.key] = item.lines.filter((l) => l.take).map((l) => l.field)
    return el("li", {}, el("b", {}, item.name), item.lines.map((l) => el("label", { class: "confirm" },
      el("input", { type: "checkbox", checked: l.take, onchange: (e) => (take[item.key] = e.target.checked ? [...take[item.key], l.field] : take[item.key].filter((x) => x !== l.field)) }),
      el("span", {}, `${l.label}: ${l.before}  →  ${l.after}`, l.yours && el("em", { class: "yours" }, " you changed this yourself")))))
  })
  const done = await modal(title, el("div", { class: "save-preview" }, says("warning", preview.warnings),
    el("ul", { class: "takes" }, rows), el("p", { class: "hint" }, "your notes, status and reminders stay. what you leave unticked is not asked again until the source changes it.")),
  { wide: true, label: "take these over", run: async () => {
    const op = makeOp(take)
    const planned = await send("/api/upcoming/plan", { op, base })
    return send("/api/upcoming/save", { op, base, token: planned.token, confirm: true })
  } })
  if (!done) return
  await reload()
  saidSaved("saved.", done.undo)
}

const importInput = () => {
  const input = el("input", { type: "file", accept: ".ics,text/calendar", hidden: true, onchange: () => act(input, "", async () => {
    const [file] = input.files
    input.value = ""
    if (!file) return
    if (file.size > 1_000_000) throw new Error("that calendar file is too large")
    const text = await file.text()
    await takeOver((take) => ({ type: "ics", text, ...(take && { take }) }), "import from a calendar file?")
  }) })
  return input
}

/* reminders */

const dueNow = () => remindersOf(data.events, data.done, now(), zone())

function remindersBox(box = dueNow()) {
  const { due } = box
  if (!due.length) return null
  const line = (r) => {
    const snooze = (hours) => quick({ type: "done", key: r.key, until: new Date(now() + hours * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z") }, `snoozed for ${count(hours, "hour")}.`)
    return el("li", { "data-missed": r.missed || undefined },
      el("div", { class: "grow" }, el("a", { href: `${ROUTE}/e/${r.id}` }, r.name), el("span", {}, ` · ${WHAT[r.what][r.missed ? 2 : 1]} ${relative(r.target)}`),
        el("span", { class: "faint" }, ` · ${momentText(r.at)}`, r.missed ? " · missed" : "")),
      el("div", { class: "mini-actions" },
        !r.missed && menu(`snooze the reminder for ${r.name}`, [1, 6, 24].map((h) => el("button", { type: "button", onclick: () => snooze(h) }, count(h, "hour"))), "snooze"),
        el("button", { class: "btn small", type: "button", onclick: (e) => act(e.target, "", () => quick({ type: "done", key: r.key, until: "dismissed" }, "dismissed.")) }, "dismiss")))
  }
  const missed = due.filter((r) => r.missed).length
  // folded away on a phone until you say otherwise
  const open = remember.get("studio-reminders", innerWidth > 720 ? "open" : "shut") === "open"
  return el("details", { class: "reminders", "aria-label": "reminders", open: open || undefined },
    el("summary", { onclick: (e) => remember.set("studio-reminders", e.currentTarget.parentElement.open ? "shut" : "open") },
      el("b", {}, "reminders"), el("small", {}, `${due.length}${missed ? ` · ${missed} missed` : ""}`)),
    el("ul", {}, due.map(line)),
    el("p", { class: "hint" }, "they show while studio is open. nothing runs after you close it, so anything you missed is listed when you come back."))
}

/* rows */

const conflicts = () => conflictsOf(data.events, now(), zone())
const clashing = (id, list = conflicts()) => list.filter((c) => c.a === id || c.b === id).map((c) => ({ other: data.events.find((e) => e.id === (c.a === id ? c.b : c.a)), maybe: c.maybe, ms: c.ms }))
const overlapText = (c) => (c.maybe ? "may overlap with " : `overlaps for ${lasting(c.ms)} with `)

const newsFor = (e) => {
  const found = data.ctftime.events.find((x) => x.uid === e.uid || (e.ctftimeId && x.fields.ctftimeId === e.ctftimeId))
  return found ? changesOf(e, found.fields) : []
}

function badges(e, list) {
  const s = stateOf(e, now(), zone())
  const clash = clashing(e.id, list)
  const next = e.status === "watching" && e.regDeadline && !passed(e.regDeadline, now(), zone()) ? closes(e.regDeadline, zone()) : undefined
  return [
    badge(s, STATE_WORDS[s]),
    leftText(e) && badge("live", leftText(e)),
    badge("status", STATUS_WORDS[e.status]),
    e.google && badge("plain", "google"),
    e.missing && badge("soon", "gone from google"),
    e.format && badge("plain", e.format.toLowerCase()),
    e.mode && badge("plain", e.mode),
    next && badge("soon", `registration closes ${relative(next)}`),
    clash.length > 0 && badge("clash", clash.every((c) => c.maybe) ? "may overlap" : `overlaps ${lasting(Math.max(...clash.map((c) => c.ms ?? 0)))}`),
    newsFor(e).length > 0 && badge("news", "changed on ctftime"),
  ]
}

function savedRow(e, list, pick) {
  return el("li", { class: "comp", "data-id": e.id },
    pick && el("input", { type: "checkbox", "aria-label": `select ${e.name}`, checked: state.picked.has(e.id), onchange: (ev) => { ev.target.checked ? state.picked.add(e.id) : state.picked.delete(e.id); redraw() } }),
    bookmark(true, e.name, () => unsave(e)),
    el("div", { class: "grow" },
      el("a", { class: "title", href: `${ROUTE}/e/${e.id}` }, e.name), e.organizer && el("span", { class: "faint" }, ` · ${e.organizer}`),
      el("p", { class: "when" }, rangeText(e)),
      el("p", { class: "badges" }, badges(e, list))))
}

/* filters */

const durations = { short: (h) => h <= 24, mid: (h) => h > 24 && h <= 48, long: (h) => h > 48 }
function matches(e) {
  const words = `${e.name} ${e.organizer ?? ""} ${e.location ?? ""}`.toLowerCase()
  const days = daysOf(e, zone())
  const hours = hoursOf(e, zone())
  return words.includes(state.query.trim().toLowerCase())
    && (state.format === "all" || e.format === state.format)
    && (!state.online || e.mode === "online")
    && (!state.when || weekendOf(today(), state.when === "next" ? 1 : 0).some((d) => days.includes(d)))
    && (!state.weekend || onWeekend(e, zone()))
    && (state.duration === "all" || (state.duration === "unknown" ? hours === undefined : hours !== undefined && durations[state.duration](hours)))
    && (!state.from || (days.length > 0 && days.at(-1) >= state.from))
    && (!state.to || (days.length > 0 && days[0] <= state.to))
}

function filterBar(which) {
  const list = which === "discover" ? data.ctftime.events.map((x) => x.fields) : data.events
  const formats = [...new Set(list.map((e) => e.format).filter(Boolean))].sort()
  const set = (key) => (v) => { state[key] = v; redraw(true) }
  const check = (key, label) => el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: state[key], onchange: (e) => set(key)(e.target.checked) }), label)
  const date = (key, label) => {
    const { input, note } = dateInput(state[key], set(key), { "aria-label": label, class: "day-field" })
    note.className = "sr"
    input.placeholder = label
    return el("span", { class: "date-field" }, input, note)
  }
  // the three you reach for most are one click, and not counted among the folded ones
  const on = Object.keys(FILTERS).filter((k) => !["query", "online", "when"].includes(k) && state[k] !== FILTERS[k]).length
  const chip = (label, pressed, run) => el("button", { class: "toggle", type: "button", "aria-pressed": String(pressed), "aria-label": label, onclick: () => { run(); redraw(true) } }, label)
  const weekend = (label, key) => chip(label, state.when === key, () => (state.when = state.when === key ? "" : key))
  return el("div", { class: "up-filters" },
    el("div", { class: "filters flat" },
      el("input", { type: "search", "aria-label": "search competitions", placeholder: "search name, organizer, place…", value: state.query, oninput: (e) => set("query")(e.target.value) }),
      which !== "discover" && picker("sort by", state.sort, [["start", "by start date"], ["deadline", "by next deadline"]], set("sort"))),
    el("div", { class: "chips" }, weekend("this weekend", "this"), weekend("next weekend", "next"), chip("online only", state.online, () => (state.online = !state.online))),
    el("details", { open: state.open || on > 0 || undefined, ontoggle: (e) => (state.open = e.target.open) },
      el("summary", {}, "filters", on > 0 && el("span", { class: "faint" }, ` · ${on} on`)),
      el("div", { class: "filters flat" },
        check("weekend", "any weekend"),
        picker("format", state.format, [["all", "every format"], ...formats.map((x) => [x, x.toLowerCase()])], set("format")),
        picker("length", state.duration, [["all", "any length"], ["short", "up to 24 hours"], ["mid", "25 to 48 hours"], ["long", "over 48 hours"], ["unknown", "length unknown"]], set("duration")),
        which === "discover"
          ? picker("saved", state.saved, [["all", "saved or not"], ["yes", "saved"], ["no", "not saved"]], set("saved"))
          : picker("your status", state.status, [["all", "every status"], ...STATUSES.map((s) => [s, STATUS_WORDS[s]])], set("status")),
        which !== "discover" && picker("registration", state.registration, [["all", "registration: any"], ["open", "registration open"], ["closed", "registration closed"], ["unknown", "deadline unknown"]], set("registration")),
        date("from", "from dd/mm/yyyy"), date("to", "until dd/mm/yyyy"),
        el("button", { class: "tiny-link", type: "button", onclick: () => { Object.assign(state, FILTERS); redraw() } }, "clear"))))
}

/* discover */

function discover() {
  const { events: found, fetched, error, wait } = data.ctftime
  const saved = (x) => data.events.find((e) => e.uid === x.uid || (x.fields.ctftimeId && e.ctftimeId === x.fields.ctftimeId))
  const list = found.filter((x) => stateOf(x.fields, now(), zone()) !== "ended" && matches(x.fields) && (state.saved === "all" || (state.saved === "yes") === Boolean(saved(x))))
    .sort((a, b) => (a.fields.start ?? "9").localeCompare(b.fields.start ?? "9"))
  const old = fetched && now() - Date.parse(fetched) > 86_400_000
  const refresh = el("button", { class: "btn lav", type: "button", disabled: wait > 0, title: wait > 0 ? "ctftime was asked a moment ago" : undefined, onclick: (e) => act(e.target, "asking ctftime…", async () => {
    data = await send("/api/upcoming/refresh", {})
    redraw()
    notice(data.ctftime.error ? `ctftime: ${data.ctftime.error}.` : `${count(data.ctftime.events.length, "competition")} from ctftime.`, Boolean(data.ctftime.error))
  }) }, "refresh")
  return [
    el("div", { class: "source" },
      el("p", { class: "grow soft" }, "from the upcoming feed of ", link("https://ctftime.org/event/list/upcoming", "CTFtime.org"), ". ",
        fetched ? el("span", { title: `${showDate(fetched)}, ${showTime(fetched)}` }, `last fetched ${ago(fetched)}.`) : "not fetched yet. studio asks only when you press refresh."),
      refresh),
    (error || old) && el("p", { class: "banner" }, error ? `the last try did not work: ${error}. ` : "", fetched ? "this is the saved list, and it may be outdated." : ""),
    found.length > 0 && filterBar("discover"),
    list.length > 0
      ? el("ul", { class: "comps" }, list.map((x) => {
        const mine = saved(x)
        const e = x.fields
        return el("li", { class: "comp" },
          bookmark(Boolean(mine), e.name, () => (mine ? unsave(mine) : quick({ type: "discover", ctftimeId: e.ctftimeId }, "saved to your watchlist."))),
          el("div", { class: "grow" },
            mine ? el("a", { class: "title", href: `${ROUTE}/e/${mine.id}` }, e.name) : el("b", { class: "title" }, e.name),
            e.organizer && el("span", { class: "faint" }, ` · ${e.organizer}`),
            el("p", { class: "when" }, rangeText(e)),
            el("p", { class: "badges" }, e.format && badge("plain", e.format.toLowerCase()), e.mode && badge("plain", e.mode), e.eligibility && badge("plain", e.eligibility.toLowerCase()), lengthText(hoursOf(e, zone())) && badge("plain", lengthText(hoursOf(e, zone()))),
              e.ctftimeUrl && link(e.ctftimeUrl, "ctftime"), e.website && link(e.website, "site"))))
      }))
      : el("p", { class: "empty" }, found.length ? "nothing matches these filters." : "nothing here yet."),
  ]
}

/* watchlist */

function watchlist() {
  const list = conflicts()
  const nowMs = now()
  const events = data.events.filter((e) => matches(e) && (state.status === "all" || e.status === state.status) && (state.registration === "all" || registrationOf(e, nowMs, zone()) === state.registration))
  const key = state.sort === "deadline" ? (e) => nextDeadline(e, nowMs, zone()) ?? Infinity : (e) => (e.start ? opens(e.start, zone()) : Infinity)
  events.sort((a, b) => key(a) - key(b) || a.name.localeCompare(b.name))
  const over = (e) => ["ended", "cancelled"].includes(stateOf(e, nowMs, zone()))
  const [current, past] = [events.filter((e) => !over(e)), events.filter(over)]
  for (const id of state.picked) if (!data.events.some((e) => e.id === id)) state.picked.delete(id)
  const picked = data.events.filter((e) => state.picked.has(e.id))
  const file = importInput()
  return [
    el("div", { class: "mini-actions up-actions" },
      el("button", { class: "btn", type: "button", onclick: () => file.click() }, "import .ics"), file,
      data.events.length > 0 && el("button", { class: "btn", type: "button", onclick: () => exportDialog(data.events, "the whole watchlist") }, "export all"),
      picked.length > 0 && el("button", { class: "btn", type: "button", onclick: () => exportDialog(picked, `${count(picked.length, "selected competition")}`) }, `export ${picked.length} selected`)),
    data.events.length > 0 && filterBar("watchlist"),
    current.length > 0 && el("ul", { class: "comps" }, current.map((e) => savedRow(e, list, true))),
    past.length > 0 && el("details", { class: "past", open: current.length === 0 || undefined }, el("summary", {}, `over or called off · ${past.length}`), el("ul", { class: "comps" }, past.map((e) => savedRow(e, list, true)))),
    events.length === 0 && el("p", { class: "empty" }, data.events.length ? "nothing matches these filters." : "nothing saved yet. add one, import a calendar file, or look in discover."),
  ]
}

/* schedule */

/** what happens on which day, seen from your zone */
function entries() {
  const out = []
  for (const e of data.events) {
    if (e.status === "skipped") continue
    const days = daysOf(e, zone())
    days.forEach((day, i) => out.push({ day, e, kind: "event", first: i === 0, last: i === days.length - 1 }))
    for (const [kind, field, words] of [["registration", "regDeadline", "registration closes"], ["writeup", "writeupDeadline", "write-ups due"]]) {
      // once you are registered it is no longer a date to watch
      if (e[field] && !(kind === "registration" && e.status !== "watching")) out.push({ day: dayOfMoment(e[field], zone()), e, kind, words, at: e[field] })
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || (a.kind === "event") - (b.kind === "event") || (a.e.start ?? "").localeCompare(b.e.start ?? ""))
}

function agenda(list) {
  const today = dayOfMoment(new Date(now()).toISOString(), zone())
  // a competition of several days is one entry, on the day you can next do something about it
  const rows = entries().filter((x) => (x.kind !== "event" ? true : x.first)).filter((x) => state.past || (x.kind === "event" ? (daysOf(x.e, zone()).at(-1) >= today) : x.day >= today))
  const months = Map.groupBy(rows, (x) => (x.kind === "event" && x.day < today && !state.past ? today : x.day).slice(0, 7))
  return [
    el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: state.past, onchange: (e) => { state.past = e.target.checked; redraw() } }), "show what is over"),
    ...[...months].sort().map(([month, items]) => el("section", {},
      el("h2", {}, `${MONTHS[month.slice(5) - 1]} ${month.slice(0, 4)}`),
      el("ul", { class: "agenda" }, items.map((x) => el("li", { "data-kind": x.kind },
        el("time", { datetime: x.day }, el("b", {}, x.day.slice(8)), el("span", {}, new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${x.day}T00:00:00Z`)).toLowerCase())),
        el("div", { class: "grow" },
          el("a", { class: "title", href: `${ROUTE}/e/${x.e.id}` }, x.kind === "event" ? x.e.name : `${x.words}: ${x.e.name}`),
          el("p", { class: "when" }, x.kind === "event" ? rangeText(x.e) : momentText(x.at)),
          x.kind === "event" && el("p", { class: "badges" }, badges(x.e, list)))))))),
    rows.length === 0 && el("p", { class: "empty" }, "nothing coming up on your schedule."),
  ]
}

function month(list) {
  const today = dayOfMoment(new Date(now()).toISOString(), zone())
  state.month ||= today.slice(0, 7)
  const [year, m] = state.month.split("-").map(Number)
  const move = (by) => { state.month = new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7); redraw() }
  const first = new Date(Date.UTC(year, m - 1, 1))
  let day = new Date(first.getTime() - ((first.getUTCDay() + 7 - weekStart()) % 7) * 86_400_000).toISOString().slice(0, 10)
  const all = entries()
  const clashDays = new Set(list.flatMap((c) => {
    const [a, b] = [c.a, c.b].map((id) => daysOf(data.events.find((e) => e.id === id), zone()))
    return a.filter((d) => b.includes(d))
  }))
  const cells = []
  do {
    for (let i = 0; i < 7; i++, day = nextDay(day)) {
      const mine = all.filter((x) => x.day === day)
      cells.push(el("div", { class: "day", "data-day": day, "data-out": day.slice(0, 7) !== state.month || undefined, "data-today": day === today || undefined, "data-clash": clashDays.has(day) || undefined },
        el("span", { class: "n" }, String(Number(day.slice(8))), clashDays.has(day) && el("span", { class: "sr" }, " competitions overlap")),
        mine.map((x) => el("a", { class: "chip", "data-kind": x.kind, "data-first": x.first || undefined, "data-last": x.last || undefined, href: `${ROUTE}/e/${x.e.id}`, title: x.kind === "event" ? `${x.e.name}: ${rangeText(x.e)}` : `${x.words}: ${x.e.name}, ${momentText(x.at)}` },
          x.kind === "event" ? x.e.name : `${x.kind === "writeup" ? "✎" : "⚑"} ${x.e.name}`))))
    }
  } while (day.slice(0, 7) === state.month)
  const names = Array.from({ length: 7 }, (_, i) => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][(i + weekStart()) % 7])
  return [
    el("div", { class: "month-bar" },
      el("button", { class: "btn small", type: "button", "aria-label": "month before", onclick: () => move(-1) }, "‹"),
      el("h2", { "aria-live": "polite" }, `${MONTHS[m - 1]} ${year}`),
      el("button", { class: "btn small", type: "button", "aria-label": "next month", onclick: () => move(1) }, "›"),
      el("button", { class: "tiny-link", type: "button", onclick: () => { state.month = today.slice(0, 7); redraw() } }, "today")),
    el("div", { class: "up-month" }, names.map((n) => el("span", { class: "weekday", "aria-hidden": "true" }, n)), cells),
    el("p", { class: "legend" }, "a bar is a competition. ⚑ registration closes, ✎ write-ups due. a dashed day has two at once."),
  ]
}

function schedule() {
  const list = conflicts()
  const views = el("div", { class: "segments", role: "group", "aria-label": "view" }, ["agenda", "month"].map((v) => el("button", { type: "button", "aria-pressed": String(state.view === v), onclick: () => { state.view = v; remember.set("studio-upcoming", v); redraw() } }, v)))
  return [
    views,
    list.length > 0 && el("ul", { class: "says warning clashes" }, list.map((c) => {
      const [a, b] = [c.a, c.b].map((id) => data.events.find((e) => e.id === id))
      return el("li", {}, el("a", { href: `${ROUTE}/e/${a.id}` }, a.name), " ", overlapText(c), el("a", { href: `${ROUTE}/e/${b.id}` }, b.name), ".", c.maybe ? " one of them has no clock time." : "")
    })),
    ...(state.view === "month" ? month(list) : agenda(list)),
  ]
}

/* one competition */

function reminderEditor(e) {
  const mine = e.reminders ?? []
  const set = (what, before, on) => quick({ type: "remind", id: e.id, reminders: on ? [...mine, { what, before }] : mine.filter((r) => !(r.what === what && r.before === before)) })
  const rows = Object.entries(WHAT).filter(([, [field]]) => e[field])
  if (!rows.length) return el("p", { class: "hint" }, "add a date first, and you can be reminded of it.")
  return el("div", { class: "reminder-rows" }, rows.map(([what, [, words]]) => {
    const custom = mine.filter((r) => r.what === what && !PRESETS.includes(r.before)).map((r) => r.before)
    const amount = el("input", { type: "number", min: 1, max: 999, "aria-label": `custom reminder before ${words}: how many`, placeholder: "2" })
    const unit = picker(`custom reminder before ${words}: unit`, "1440", [["1440", "days"], ["60", "hours"], ["1", "minutes"]], () => {})
    return el("fieldset", {}, el("legend", {}, `before ${words}`),
      [...PRESETS, ...custom].map((before) => {
        const on = mine.some((r) => r.what === what && r.before === before)
        return el("button", { class: "toggle", type: "button", "aria-pressed": String(on), onclick: (ev) => act(ev.target, "", () => set(what, before, !on)) }, beforeWords(before).replace(" before", ""))
      }),
      el("span", { class: "custom" }, amount, unit, el("button", { class: "btn small", type: "button", onclick: (ev) => act(ev.target, "", async () => {
        const n = Number(amount.value)
        if (!Number.isInteger(n) || n < 1) throw new Error("how long before? a whole number")
        await set(what, n * Number(unit.value), true)
      }) }, "add")))
  }))
}

function recordBox(e) {
  const record = data.competitions.find((c) => c.id === e.competition)
  if (record) {
    return el("div", { class: "mini-actions" }, el("span", {}, "linked to ", el("a", { href: `#/competition/${encodeURIComponent(record.id)}` }, record.name)),
      el("button", { class: "tiny-link", type: "button", onclick: () => looked({ type: "link", id: e.id, competition: "" }, "unlink the record?", "unlink", "unlinked. the record stays.") }, "unlink"))
  }
  const s = stateOf(e, now(), zone())
  if (!["ended", "live", "started"].includes(s) && e.status !== "participated") return el("p", { class: "hint" }, "after it ends you can record how it went. saving it here records nothing by itself.")
  const create = async () => {
    const list = await api("/api/competitions")
    const fields = { name: e.name, ...(e.start && { start: dayOfMoment(e.start, e.zone ?? data.zone) }), ...(e.end && { end: dayOfMoment(e.end, e.zone ?? data.zone) }), ...(e.website && { url: e.website }), ...(e.format && { format: e.format }) }
    if (!(await competitionReview({ type: "create", fields }, list.base, `record “${e.name}” as a competition you were in?`, "create it", "competitions"))) return
    const after = await api("/api/competitions")
    const made = after.events.find((c) => c.name === e.name)
    await loadUpcoming()
    if (made) await looked({ type: "link", id: e.id, competition: made.id }, "link it to this one?", "link", "recorded and linked. no solves were added.")
    else redraw()
  }
  let chosen = ""
  return el("div", {},
    el("p", { class: "hint" }, "only if you took part. it creates a record without any solves, which you review first."),
    el("div", { class: "mini-actions" },
      el("button", { class: "btn", type: "button", onclick: (ev) => act(ev.target, "", create) }, "create a record…"),
      data.competitions.length > 0 && picker("a record you have", "", [["", "or link one you have"], ...data.competitions.map((c) => [c.id, c.name])], (v) => (chosen = v)),
      data.competitions.length > 0 && el("button", { class: "btn", type: "button", onclick: (ev) => act(ev.target, "", async () => {
        if (!chosen) throw new Error("choose a record first")
        await looked({ type: "link", id: e.id, competition: chosen }, "link this record?", "link", "linked.")
      }) }, "link")))
}

function detail(id) {
  const e = data.events.find((x) => x.id === id)
  if (!e) return [el("p", { class: "empty" }, "that competition is not saved any more. ", el("a", { href: ROUTE }, "back to the watchlist"))]
  const clash = clashing(e.id)
  const news = newsFor(e)
  const own = e.zone && e.zone !== zone() && (e.start && !isDayOnly(e.start))
  const theirs = (m) => (own && m && !isDayOnly(m) ? el("span", { class: "faint" }, ` · ${(({ day, time }) => `${prettyDay(day).toLowerCase()} ${time}`)(wallIn(Date.parse(m), e.zone))} in ${e.zone}`) : null)
  const moment = (m) => m && el("span", {}, momentText(m), theirs(m), !passed(m, now(), e.zone ?? zone()) && el("span", { class: "faint" }, ` · ${relative(opens(m, e.zone ?? zone()))}`))
  const facts = [
    ["organizer", e.organizer], ["starts", moment(e.start)], ["ends", moment(e.end)], ["length", lengthText(hoursOf(e, zone()))], ["time left", leftText(e)], ["its time zone", e.start && e.zone],
    ["registration closes", moment(e.regDeadline)], ["write-ups due", moment(e.writeupDeadline)], ["do not publish before", moment(e.embargo)], ["publishing rules", e.publishNote],
    ["format", e.format], ["where", [e.mode, e.location].filter(Boolean).join(", ")], ["you take part", e.participation], ["team size", e.teamSize], ["who may join", e.eligibility],
    ["official website", e.website && link(e.website)], ["registration page", e.registrationUrl && link(e.registrationUrl)], ["ctf platform", e.platformUrl && link(e.platformUrl)], ["ctftime", e.ctftimeUrl && link(e.ctftimeUrl, `event ${e.ctftimeId ?? "page"}`)],
    ["source", `${{ manual: "you added it", ctftime: "from CTFtime.org", ics: "from a calendar file", google: "from google calendar" }[e.source.kind]}, ${showDate(e.source.at)}`],
    ["checked on", e.verified ? prettyDay(e.verified).toLowerCase() : "not checked against the official page"],
  ].filter(([, v]) => v)
  const unknown = [["end", e.end], ["registration deadline", e.regDeadline], ["write-up deadline", e.writeupDeadline], ["who may join", e.eligibility], ["team size", e.teamSize]].filter(([, v]) => !v).map(([k]) => k)
  const s = stateOf(e, now(), zone())
  return [
    el("p", {}, el("a", { class: "back", href: ROUTE }, "← watchlist")),
    el("header", { class: "bar" },
      el("div", { class: "grow" }, el("h2", { class: "comp-name" }, e.name), el("p", { class: "badges" }, badge(s, STATE_WORDS[s]), e.called && badge("plain", "as you or the source said"))),
      bookmark(true, e.name, () => unsave(e).then(() => { if (!data.events.some((x) => x.id === e.id)) go(ROUTE) })),
      picker("your status", e.status, STATUSES.map((x) => [x, STATUS_WORDS[x]]), (v) => quick({ type: "status", id: e.id, status: v }, `marked as ${STATUS_WORDS[v]}.`).catch((err) => notice(err.message, true)))),
    news.length > 0 && el("div", { class: "banner" }, el("span", { class: "grow" }, `ctftime says something else now: ${news.map((n) => LABELS[n.field]).join(", ")}.`),
      el("button", { class: "btn", type: "button", onclick: (ev) => act(ev.target, "", () => newsReview(e)) }, "look at it")),
    clash.length > 0 && el("ul", { class: "says warning" }, clash.map((c) => el("li", {}, overlapText(c), el("a", { href: `${ROUTE}/e/${c.other.id}` }, c.other.name), ` (${rangeText(c.other)})`))),
    el("dl", { class: "facts-list up-facts" }, facts.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    unknown.length > 0 && el("p", { class: "hint" }, `not known: ${unknown.join(", ")}.`),
    el("div", { class: "mini-actions" },
      el("button", { class: "btn", type: "button", onclick: () => editForm(e) }, "edit"),
      el("button", { class: "btn", type: "button", onclick: () => exportDialog([e], `“${e.name}”`) }, "export .ics"),
      el("button", { class: "btn", type: "button", onclick: (ev) => act(ev.target, "", async () => { await looked({ type: "delete", id: e.id }, `delete “${e.name}”?`, "delete it", "deleted.") && go(ROUTE) }) }, "delete")),
    googleSection(e, again),
    e.notes && el("section", {}, el("h2", {}, "your notes", el("small", {}, "private")), el("p", { class: "notes" }, e.notes)),
    el("section", {}, el("h2", {}, "reminders"), reminderEditor(e), el("p", { class: "hint" }, "only while studio is open.")),
    el("section", {}, el("h2", {}, "competition record"), recordBox(e)),
  ]
}

/** previous and new values of one saved competition, to choose from */
async function newsReview(e) {
  const base = data.base
  const changes = newsFor(e)
  const take = new Set(changes.filter((c) => !c.yours).map((c) => c.field))
  const planned = await send("/api/upcoming/plan", { op: { type: "source", id: e.id, take: changes.map((c) => c.field) }, base })
  const lineFor = (field) => planned.preview.lines.find((l) => l.label === LABELS[field])
  const done = await modal(`news about “${e.name}” from ctftime`, el("div", { class: "save-preview" },
    changes.map((c) => el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: take.has(c.field), onchange: (ev) => (ev.target.checked ? take.add(c.field) : take.delete(c.field)) }),
      el("span", {}, `${LABELS[c.field]}: ${lineFor(c.field)?.before ?? c.before ?? "—"}  →  ${lineFor(c.field)?.after ?? c.after}`, c.yours && el("em", { class: "yours" }, " you changed this yourself")))),
    el("p", { class: "hint" }, "your notes, status and reminders stay. what you leave unticked is not asked again until ctftime changes it.")),
  { wide: true, label: "save my choice", run: async () => {
    const op = { type: "source", id: e.id, take: [...take] }
    const p = await send("/api/upcoming/plan", { op, base })
    return send("/api/upcoming/save", { op, base, token: p.token, confirm: true })
  } })
  if (!done) return
  await reload()
  saidSaved("saved.", done.undo)
}

/* the dashboard */

/** the few things worth knowing today. null when nothing is saved */
export function comingUp(found, add) {
  data = found
  skew = Date.parse(data.now) - Date.now()
  if (data.problem) return el("section", { class: "coming" }, el("h2", {}, "coming up"), el("p", { class: "problem" }, data.problem))
  const at = now()
  const by = (moment) => (e) => opens(e[moment], e.zone ?? zone())
  const soonest = (list, moment) => list.sort((a, b) => by(moment)(a) - by(moment)(b))[0]
  const state_ = (e) => stateOf(e, at, e.zone ?? zone())
  const active = data.events.filter((e) => e.status !== "skipped" && !e.called)
  const open = (moment) => active.filter((e) => e[moment] && !passed(e[moment], at, e.zone ?? zone()))
  const next = soonest(active.filter((e) => state_(e) === "upcoming"), "start")
  const register = soonest(open("regDeadline").filter((e) => e.status === "watching"), "regDeadline")
  // what is after the next one, so the page shows more than a single date
  const later = active.filter((e) => e !== next && state_(e) === "upcoming").sort((a, b) => by("start")(a) - by("start")(b)).slice(0, 2)
  const writeup = open("writeupDeadline").sort((a, b) => by("writeupDeadline")(a) - by("writeupDeadline")(b)).slice(0, 2)
  const live = active.filter((e) => state_(e) === "live")
  const clashes = conflicts().length
  const due = dueNow().due.length
  const row = (what, e, when) => el("li", {}, el("span", { class: "what" }, what), el("div", { class: "grow" }, el("a", { href: `${ROUTE}/e/${e.id}` }, e.name), el("span", { class: "faint" }, ` · ${when}`)))
  const rows = [
    ...live.map((e) => row("live now", e, e.end ? `ends ${relative(closes(e.end, e.zone ?? zone()))}` : "end not known")),
    next && row("next competition", next, `${momentText(next.start)} · ${relative(by("start")(next))}`),
    ...later.map((e) => row("after that", e, `${momentText(e.start)} · ${relative(by("start")(e))}`)),
    register && row("registration closes", register, `${momentText(register.regDeadline)} · ${relative(closes(register.regDeadline, register.zone ?? zone()))}`),
    ...writeup.map((e) => row("write-ups due", e, momentText(e.writeupDeadline))),
  ].filter(Boolean)
  return el("section", { class: "coming" },
    el("h2", {}, "coming up", el("span", { class: "more" }, el("button", { type: "button", id: "add-upcoming", onclick: add }, "+ add"), el("a", { href: ROUTE }, "all →"))),
    rows.length ? el("ul", {}, rows) : el("p", { class: "empty" }, data.events.length ? "nothing ahead." : "nothing on your watchlist yet."),
    (clashes > 0 || due > 0) && el("p", { class: "badges" },
      clashes > 0 && el("a", { class: "badge", "data-kind": "clash", href: `${ROUTE}/schedule` }, count(clashes, "schedule overlap")),
      due > 0 && el("a", { class: "badge", "data-kind": "upcoming", href: ROUTE }, count(due, "reminder"))))
}

/* the page */

/** the route and tab shown last, so only a change of page moves */
let shown = ""
export const calendarSwitch = (upcoming) => el("nav", { class: "switch", "aria-label": "calendar" },
  el("a", { href: "#/calendar", "aria-current": upcoming ? undefined : "page" }, "activity"),
  el("a", { href: ROUTE, "aria-current": upcoming ? "page" : undefined }, "upcoming"))

export async function upcomingPage() {
  const route = location.hash
  await Promise.all([loadUpcoming(), loadGoogle()])
  if (location.hash !== route) return
  skew = Date.parse(data.now) - Date.now()
  const [tab = "", id] = route.slice(ROUTE.length + 1).split("/")
  redraw = (keepFocus) => {
    if (location.hash !== route) return
    const focus = keepFocus && document.activeElement?.getAttribute("aria-label")
    const at = keepFocus ? document.activeElement?.selectionStart : null
    const body = tab === "e" ? detail(id) : tab === "discover" ? discover() : tab === "schedule" ? schedule() : watchlist()
    const mine = tab === "" || tab === "schedule"
    const extra = mine && sessionsSection(data.events, (moment) => dayOfMoment(moment, zone()) >= today(), again)
    $("#main").replaceChildren(el("div", { class: "page up" },
      el("header", { class: "bar" },
        el("div", {}, el("h1", {}, "upcoming"), el("p", { class: "soft" }, "what is coming up. private, and none of it counts as activity.")),
        !data.problem && el("button", { class: "btn solid", type: "button", onclick: () => editForm() }, "add a competition")),
      calendarSwitch(true),
      data.problem && el("p", { class: "banner problem", role: "alert" }, data.problem),
      tab !== "e" && el("nav", { class: "tabs", "aria-label": "upcoming" }, TABS.map(([to, label]) => el("a", { href: to ? `${ROUTE}/${to}` : ROUTE, "aria-current": tab === to ? "page" : undefined }, label))),
      tab !== "discover" && tab !== "e" && googleStatus(again),
      remindersBox(),
      mine && needsYou(data.events, again),
      el("div", { class: shown === route ? "view" : "view enter" }, [...body, ...(extra || [])].flat().filter(Boolean))))
    shown = route
    if (focus) {
      const again = $(`#main [aria-label="${CSS.escape(focus)}"]`)
      again?.focus()
      if (at != null) again?.setSelectionRange?.(at, at)
    }
  }
  redraw()
}

/** once a minute and on coming back: a reminder that became due shows, nothing else moves */
/** `changed`: something else already read the news, so there is nothing to compare with */
export async function refreshUpcoming(changed) {
  if (!here() || $("dialog") || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || document.querySelector("details.menu[open]")) return
  const seen = () => JSON.stringify([data?.base, dueNow().due.map((r) => r.key), google?.synced, google?.error, google?.synced && ago(google.synced)])
  const before = seen()
  await Promise.all([loadUpcoming(), loadGoogle()])
  if (changed || seen() !== before) redraw()
}
