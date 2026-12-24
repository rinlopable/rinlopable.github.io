// What one calendar item opens: its facts, what is yours to change, and where it leads. A sheet on a phone.
import { act, el, notice, send } from "./ui.js"
import { solvedClock } from "./prefs.js"
import { prettyDay } from "./parts.js"
import { picker } from "./competitions.js"
import { google, googleLinks } from "./google.js"
import { glyph, KIND, narrow, place } from "./cal.js"
import { zoneLabel } from "../../src/lib/time.ts"
import { beforeWords, PRESETS } from "../services/upcoming/model.ts"
import { countdown, daysOfItem, isDeadline, isPoint, ongoing } from "../services/calendar/items.ts"

let opener

export function closePop(refocus = true) {
  const pop = document.querySelector(".kal-pop")
  if (!pop) return
  const id = pop.dataset.id
  pop.remove()
  document.querySelector(".kal-veil")?.remove()
  if (!refocus) return
  // the calendar may have been drawn again meanwhile
  const back = opener?.isConnected ? opener : id && document.querySelector(`.kal [data-id="${CSS.escape(id)}"]`)
  back?.focus()
}

/** beside what you pressed, never off the window */
function beside(pop, anchor) {
  if (narrow() || !anchor.isConnected) return
  const [a, p] = [anchor.getBoundingClientRect(), pop.getBoundingClientRect()]
  // a row as wide as the page gets its details over itself, past the time, not over the sidebar
  const left = a.right + 8 + p.width < innerWidth ? a.right + 8 : a.width > p.width + 160 ? a.left + 140 : a.left - p.width - 8
  place(pop, { left: `${Math.max(8, Math.min(left, innerWidth - p.width - 8))}px`, top: `${Math.max(8, Math.min(a.top, innerHeight - p.height - 8))}px` })
}

export function openPop(anchor, label, ...content) {
  closePop(false)
  opener = anchor
  const pop = el("div", { class: "kal-pop", role: "dialog", "aria-label": label, "data-id": anchor.dataset.id, onkeydown: (e) => {
    if (e.key !== "Escape") return
    e.stopPropagation()
    closePop()
  } }, el("button", { type: "button", class: "kal-close", "aria-label": "close", onclick: () => closePop() }, "✕"), ...content.flat().filter(Boolean))
  document.body.append(el("div", { class: "kal-veil", onclick: () => closePop() }), pop)
  beside(pop, anchor)
  pop.querySelector(".kal-close").focus()
  return pop
}

export function listPop({ day, items, anchor, ctx }) {
  openPop(anchor, prettyDay(day).toLowerCase(), el("h3", {}, prettyDay(day).toLowerCase()), el("ul", { class: "kal-lines" }, items.map((i) => ctx.line(i, day))),
    el("button", { type: "button", class: "tiny-link", onclick: () => ctx.go("day", day) }, "open day →"))
}

/* what is yours, kept on this computer */

async function saveUpcoming(ctx, op, text) {
  const done = await send("/api/upcoming/quick", { op, base: ctx.data().upcoming.base })
  await ctx.refresh()
  notice(text)
  if (done.undo === undefined) return
  document.querySelector("#main .notice")?.append(" ", el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", async () => {
    await send("/api/upcoming/undo", { version: done.undo.version, base: ctx.data().upcoming.base })
    await ctx.refresh()
    notice("undone.")
  }) }, "undo"))
}
const sessionAct = async (ctx, body, text) => {
  await send("/api/google/act", body)
  await ctx.refresh()
  notice(text)
}
/** a change that could not be saved is said, and the page reads again */
const tried = (ctx, run) => async (...args) => {
  try {
    await run(...args)
  } catch (error) {
    notice(error.message, true)
    await ctx.refresh()
  }
}

const WHEN = { comp: ["start", "it starts"], reg: ["registration", "registration closes"], wu: ["writeup", "write-ups are due"] }
const lengths = (chosen) => [["", "no reminder"], ...[...new Set([...PRESETS, ...chosen])].sort((a, b) => a - b).map((n) => [String(n), beforeWords(n)])]
const field = (label, control) => el("div", { class: "kal-field" }, el("span", {}, label), control)

/** called off: nothing to remind you of, and said so instead of the choice */
const calledOff = (item) => (item.cancelled ? "cancelled" : item.postponed ? "postponed" : "")
const noReminder = (item) => el("p", { class: "faint" }, `${calledOff(item)}: no reminder and no countdown.`)

function yoursForCompetition(item, e, ctx) {
  const [what, words] = WHEN[item.type]
  const all = e.reminders ?? []
  const mine = all.filter((r) => r.what === what).map((r) => r.before)
  const set = tried(ctx, (value) => saveUpcoming(ctx, { type: "remind", id: e.id, reminders: [...all.filter((r) => r.what !== what), ...(value ? [{ what, before: Number(value) }] : [])] }, value ? `you will be reminded ${beforeWords(Number(value))} ${words}.` : "reminder removed."))
  return el("div", { class: "kal-yours" }, el("p", { class: "kal-label" }, "yours, kept on this computer"),
    item.type === "comp" && field("status", picker("your status", e.status, [["watching", "watching"], ["registered", "registered"], ["participating", "taking part"], ["participated", "took part"], ["skipped", "skipped"]], tried(ctx, (status) => saveUpcoming(ctx, { type: "status", id: e.id, status }, "status saved. nothing was counted.")))),
    calledOff(item) ? noReminder(item) : field("remind me", mine.length > 1 ? el("span", { class: "faint" }, `${mine.length} reminders, see details`) : picker(`remind me before ${words}`, String(mine[0] ?? ""), lengths(mine), set)),
    e.notes && el("p", { class: "notes" }, e.notes))
}

function yoursForSession(item, session, ctx) {
  const note = el("textarea", { rows: 2, maxlength: 2000, "aria-label": `note on ${item.title}`, placeholder: "only you see this" }, session.note ?? "")
  const chosen = session.reminder ? [session.reminder] : []
  return el("div", { class: "kal-yours" }, el("p", { class: "kal-label" }, "yours, kept on this computer"),
    calledOff(item) ? noReminder(item) : field("remind me", picker("remind me before it starts", String(session.reminder ?? ""), lengths(chosen), tried(ctx, (value) => sessionAct(ctx, { type: "remind", key: item.key, before: value ? Number(value) : null }, value ? `you will be reminded ${beforeWords(Number(value))} it starts.` : "reminder removed.")))),
    note,
    el("button", { type: "button", class: "btn small", onclick: (e) => act(e.target, "", () => sessionAct(ctx, { type: "note", key: item.key, text: note.value }, "note saved.")) }, "save note"))
}

/** the event is filled in. what kind of solve it is never is */
function capture(item, kind) {
  closePop(false)
  sessionStorage.setItem("studio-capture-from", JSON.stringify({ event: item.type === "practice" ? "" : item.title, title: item.title, kind: kind ?? (item.type === "practice" ? "practice" : "") }))
  location.hash = "#/capture"
}

function afterwards(item, e, ctx) {
  const mark = (status, text) => (ev) => act(ev.target, "", tried(ctx, async () => {
    await saveUpcoming(ctx, { type: "status", id: e.id, status }, text)
    closePop()
  }))
  return el("div", { class: "kal-after" }, el("b", {}, "it is over. did you play?"),
    el("button", { type: "button", class: "btn small", onclick: mark("participated", "marked as took part. nothing is counted until you record a solve.") }, "i took part"),
    el("button", { type: "button", class: "btn small", onclick: () => capture(item, "archive") }, "i solved some afterwards"),
    el("button", { type: "button", class: "btn small", onclick: mark("skipped", "marked as skipped.") }, "i skipped it"),
    el("button", { type: "button", class: "btn small", onclick: () => closePop() }, "ask me later"))
}

/** where it leads: the saved competition, its record, the platform and the write-up */
function links(item, e, ctx) {
  const r = item.row
  const record = e?.competition && ctx.data().upcoming.competitions.find((c) => c.id === e.competition)
  const all = [
    e && el("a", { href: `#/calendar/upcoming/e/${e.id}` }, "competition details"),
    record && el("a", { href: `#/competition/${encodeURIComponent(record.id)}` }, "its record"),
    r?.link && el("a", { href: r.link.to }, r.link.label),
    r?.writeup && el("a", { href: `#/edit/${r.writeup.id}` }, r.writeup.status === "draft" ? "open the draft" : "open the write-up"),
  ].filter(Boolean)
  return all.length > 0 && el("p", { class: "kal-links" }, all)
}

export function itemPop({ item, anchor, ctx }) {
  const zone = ctx.zone()
  const [day, last] = daysOfItem(item, zone)
  const severalDays = day !== last && !isPoint(item)
  const e = item.event && ctx.data().upcoming.events.find((x) => x.id === item.event)
  const session = (item.type === "practice" || item.type === "write") && google?.sessions.find((s) => s.key === item.key)
  const found = item.key && google?.events[item.key]
  const left = countdown(item, ctx.now(), zone)
  const own = e?.zone && !item.allDay && e.zone !== zone
  const ended = item.type === "comp" && !calledOff(item) && ["watching", "registered", "participating"].includes(e?.status) && !ongoing(item, ctx.now(), zone) && day < ctx.today() && (item.allDay ? item.endDay < ctx.today() : item.end < ctx.now())
  openPop(anchor, item.title,
    el("p", { class: `kal-kind t-${item.type} ${item.done ? "is-done" : "is-plan"}` }, glyph(item.type), KIND[item.type], el("span", { class: "kal-pill" }, calledOff(item) || (item.done ? "completed" : "scheduled"))),
    el("h3", {}, item.title),
    el("p", {}, severalDays ? ctx.timeText(item, undefined, true) : `${prettyDay(day).toLowerCase()} · ${ctx.timeText(item)}`, !item.allDay && ` ${zoneLabel(zone)}`),
    left && el("p", { class: "soon" }, left),
    own && el("p", { class: "faint" }, `the organizer's time is in ${zoneLabel(e.zone)}: ${new Intl.DateTimeFormat("en-GB", { timeZone: e.zone, dateStyle: "medium", timeStyle: "short" }).format(item.start).toLowerCase()}`),
    item.done && item.row?.time && item.allDay && el("p", { class: "faint" }, `solved at ${solvedClock(item.row.time)}`),
    item.gone && el("p", { class: "problem" }, "gone from google. keep or remove it under upcoming."),
    item.original && el("p", { class: "soft" }, "in google calendar: ", el("b", {}, item.original)),
    item.where && el("p", { class: "soft" }, item.where),
    item.row && el("p", { class: "soft" }, [item.row.category?.toLowerCase(), item.row.label, item.row.from, item.row.public ? "public" : "private"].filter(Boolean).join(" · ")),
    found?.description && el("p", { class: "notes" }, found.description),
    found?.url && el("p", {}, el("a", { href: found.url, target: "_blank", rel: "noreferrer noopener" }, "its link ↗")),
    item.key && el("div", { class: "kal-readonly" }, el("span", {}, "from google calendar, read only. change the name or time there."), googleLinks(item.key)),
    links(item, e, ctx),
    ended && afterwards(item, e, ctx),
    !ctx.site() && !item.done && e && (item.type === "comp" || isDeadline(item)) && yoursForCompetition(item, e, ctx),
    !ctx.site() && session && yoursForSession(item, session, ctx),
    !ctx.site() && !item.cancelled && ["comp", "wu", "practice"].includes(item.type) && el("button", { type: "button", class: "btn kal-capture", onclick: () => capture(item) }, "quick capture for this"))
  beside(document.querySelector(".kal-pop"), anchor)
}
