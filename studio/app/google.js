// Google Calendar in the page: keeping in step, connecting, and what came from it. Read only, all of it.
import { act, ago, api, confirmation, count, el, $, notice, send, signedIn } from "./ui.js"
import { picker } from "./competitions.js"
import { prefs, showDate, showTime } from "./prefs.js"
import { prettyDay } from "./parts.js"

export let google
let last = 0
let busy = false

export const loadGoogle = async () => (google = await api("/api/google").catch(() => undefined))
const post = async (path, body) => (google = await send(`/api/google/${path}`, body))
async function syncNow(manual) {
  last = Date.now()
  await post("sync", { manual })
}

/** when studio opens, every so often while it stays open, and when the internet is back */
export function keepInStep(changed) {
  const step = async (manual) => {
    if (busy || !signedIn() || (!manual && last && Date.now() - last < prefs.general.syncEvery * 60_000)) return
    busy = true
    last = Date.now()
    try {
      if (!(await loadGoogle())?.connected) return
      await syncNow(manual)
      changed()
    } catch {
      // the page shows what went wrong last. the next turn tries again
    } finally {
      busy = false
    }
  }
  setInterval(() => step(false), 30_000)
  addEventListener("online", () => step(true))
  return () => step(false)
}

/* ---- what is said about one event ---- */

const KINDS = [["comp", "a competition"], ["reg", "a registration deadline"], ["wu", "a write-up deadline"], ["practice", "scheduled practice"], ["write", "a writing session"], ["hide", "do not show it"]]
const day = (moment) => (moment.length === 10 ? prettyDay(moment).toLowerCase() : `${showDate(moment)}, ${showTime(moment)}`)
export const sessionTime = (s) => {
  if (s.allDay) return s.end && s.end !== s.start ? `${day(s.start)} → ${day(s.end)}` : `${day(s.start)} (all day)`
  return s.end ? `${day(s.start)} – ${showDate(s.end) === showDate(s.start) ? showTime(s.end) : day(s.end)}` : day(s.start)
}
const out = (url, text) => el("a", { href: url, target: "_blank", rel: "noreferrer noopener" }, `${text} ↗`)

/** open it in google, or at least its day */
export function googleLinks(key) {
  const links = google?.links[key]
  if (!links) return null
  return el("span", { class: "google-links" }, links.event && out(links.event, "open in google calendar"), out(links.day, "that day"))
}

function kindPicker(key, after) {
  const found = google?.events[key]
  if (!found) return null
  return el("label", { class: "google-kind" }, el("span", {}, found.recurring ? "treat this series as" : "treat it as"),
    picker("treat it as", found.hidden ? "hide" : found.kind, KINDS, async (kind) => {
      try {
        await post("act", { type: "kind", key, kind })
        await syncNow(true)
        await after()
      } catch (error) {
        notice(error.message, true)
      }
    }))
}

const about = (key) => {
  const found = google?.events[key]
  return found && [found.description && el("p", { class: "notes" }, found.description), found.url && el("p", {}, out(found.url, "its link"))]
}

/** everything google says about one saved competition */
export function googleSection(e, after) {
  if (!e.google) return null
  const names = { event: "the competition", reg: "[REG]", wu: "[WU]" }
  return el("section", { class: "google-section" }, el("h2", {}, "google calendar"),
    Object.entries(e.google).map(([role, key]) => el("div", { class: "google-event" }, el("b", {}, names[role]), e.missing?.includes(role) && el("span", { class: "badge", "data-kind": "soon" }, "gone from google"), googleLinks(key), about(key), kindPicker(key, after))),
    el("p", { class: "hint" }, "name, times and place come from google. change them there; studio only reads."))
}

/* ---- the parts of the upcoming page ---- */

export function googleStatus(after) {
  if (!google?.available) return null
  if (!google.connected && !google.synced) return el("p", { class: "google-status" }, el("a", { href: "#/settings/connections" }, "connect google calendar →"))
  return el("div", { class: "google-status" },
    el("span", { role: "status" }, google.connected ? `google calendar · ${google.synced ? `synced ${ago(google.synced)}` : "not synced yet"}` : `google calendar · disconnected, showing what was read ${ago(google.synced)}`),
    google.connected && el("button", { class: "btn small", type: "button", id: "google-sync", onclick: (ev) => act(ev.target, "syncing…", async () => { await syncNow(true); await after() }) }, "sync now"),
    google.error && el("p", { class: "problem", role: "alert" }, `${google.error}.${google.synced ? " what you see is from the last sync that worked." : ""}`))
}

const GONE = { event: "the competition", reg: "its registration deadline", wu: "its write-up deadline" }

/** what only you can decide: which one is meant, and what to do with what left google */
export function needsYou(events, after) {
  if (!google) return null
  const run = (body, ask) => (ev) => act(ev.target, "", async () => {
    if (ask && !(await confirmation(...ask))) return
    await post("act", body)
    if (body.type === "choose") await syncNow(true)
    await after()
  })
  const button = (text, body, ask) => el("button", { class: "btn small", type: "button", onclick: run(body, ask) }, text)
  const row = (what, ...actions) => el("li", {}, el("div", { class: "grow" }, what), el("span", { class: "mini-actions" }, actions))
  const rows = [
    ...google.review.map((r) => row([el("b", {}, r.name), ` · ${day(r.start)}: which one is this?`],
      r.candidates.map((c) => button(`${c.name}${c.start ? ` (${day(c.start)})` : ""}`, { type: "choose", key: r.key, with: c.id })),
      button("a new one", { type: "choose", key: r.key, with: "new" }))),
    ...events.filter((e) => e.missing).map((e) => row([el("b", {}, e.name), ` · gone from google: ${e.missing.map((m) => GONE[m]).join(", ")}`],
      button("keep", { type: "keep", id: e.id }),
      button("remove", { type: "remove", id: e.id }, [`remove “${e.name}”?`, "only what is gone from google is removed here. you can bring it back from the history.", "remove"]))),
    ...google.sessions.filter((s) => s.gone).map((s) => row([el("b", {}, s.name), ` · ${day(s.start)} · gone from google`],
      button("keep", { type: "keep", key: s.key }), button("remove", { type: "remove", key: s.key }))),
  ]
  if (!rows.length && !google.problems.length) return null
  return el("section", { class: "google-needs" }, el("h2", {}, "needs you", el("small", {}, String(rows.length || ""))),
    rows.length > 0 && el("ul", {}, rows),
    google.problems.length > 0 && el("ul", { class: "says warning" }, google.problems.map((p) => el("li", {}, p))))
}

function sessionRow(s, after) {
  const note = el("textarea", { rows: 2, maxlength: 2000, "aria-label": `note on ${s.name}` }, s.note ?? "")
  return el("li", { class: "session", "data-kind": s.kind, "data-key": s.key },
    el("div", { class: "grow" },
      el("b", {}, s.name),
      el("p", { class: "when" }, sessionTime(s), s.location && ` · ${s.location}`),
      el("p", { class: "badges" }, el("span", { class: "badge", "data-kind": s.kind }, s.kind === "practice" ? "practice" : "writing"), s.cancelled && el("span", { class: "badge", "data-kind": "cancelled" }, "cancelled"), s.gone && el("span", { class: "badge", "data-kind": "soon" }, "gone from google"), googleLinks(s.key)),
      el("details", {}, el("summary", {}, s.note ? "your note" : "note and options"),
        about(s.key), note,
        el("button", { class: "btn small", type: "button", onclick: (ev) => act(ev.target, "", async () => { await post("act", { type: "note", key: s.key, text: note.value }); await after() }) }, "save note"),
        kindPicker(s.key, after))))
}

/** practice and writing from google, and what you chose not to show */
export function sessionsSection(events, stillAhead, after) {
  if (!google) return null
  const ahead = google.sessions.filter((s) => stillAhead(s.end ?? s.start))
  const held = new Set(events.flatMap((e) => Object.values(e.google ?? {})))
  const off = Object.entries(google.events).filter(([key, e]) => (e.kind === "hide" || e.hidden) && !held.has(key))
  return [
    ahead.length > 0 && el("section", { class: "google-sessions" }, el("h2", {}, "practice & writing", el("small", {}, "from google calendar")),
      el("ul", { class: "comps" }, ahead.map((s) => sessionRow(s, after))),
      el("p", { class: "hint" }, "scheduled is not done: none of this counts as activity.")),
    off.length > 0 && el("details", { class: "past" }, el("summary", {}, `not shown · ${off.length}`),
      el("ul", { class: "comps" }, off.map(([key, e]) => el("li", {}, el("div", { class: "grow" }, el("b", {}, e.title), el("p", { class: "when" }, day(e.start))), kindPicker(key, after))))),
  ]
}

/* ---- settings ---- */

export function googleSettings({ section, every, redraw }) {
  const view = google
  if (!view) return null
  if (!view.available) return section("google calendar", undefined, el("p", { class: "hint" }, "not available here: the address is only kept in Windows Credential Manager, and this studio was not started with it."))

  // never a password field: the browser would offer to save it
  const input = el("input", { id: "google-address", class: "secret-input", type: "text", autocomplete: "off", spellcheck: false, placeholder: "paste it here", "aria-label": "secret address in iCal format" })
  const connect = el("button", { class: "btn solid", type: "button", onclick: (ev) => act(ev.target, "connecting…", async () => {
    const address = input.value
    input.value = ""
    if (!address.trim()) throw new Error("paste the secret address first")
    await post("connect", { address })
    last = Date.now()
    await redraw()
    notice(`connected to “${google.calendar}”. clear your clipboard too (copy any other text).`)
  }) }, view.connected ? "use this address" : "connect")
  const paste = el("div", { class: "google-paste" }, input, connect)
  const steps = el("ol", { class: "google-steps" },
    el("li", {}, "in google calendar on a computer: settings, then your CTF calendar under “settings for my calendars”."),
    el("li", {}, "scroll to “integrate calendar” and copy the ", el("b", {}, "secret address in iCal format"), ". keep the calendar private."),
    el("li", {}, "paste it below, here and nowhere else. it goes into Windows Credential Manager and is never shown again."))

  if (!view.connected) {
    return section("google calendar", "private", steps, paste,
      view.synced && el("div", { class: "mini-actions" }, el("span", { class: "hint" }, "what was read before is still shown under upcoming."),
        el("button", { class: "btn small", type: "button", onclick: (ev) => act(ev.target, "", async () => {
          if (!(await confirmation("remove what came from google?", "competitions you have not touched and all sessions are removed from studio. what you added notes, reminders, a status or a record to stays. google calendar is not changed.", "remove them"))) return
          await post("act", { type: "clear" })
          await redraw()
        }) }, "remove it")))
  }
  const interval = el("select", { id: "google-every", onchange: (e) => every(Number(e.target.value)).catch((error) => notice(error.message, true)) },
    [5, 15, 30, 60].map((n) => el("option", { value: n, selected: n === prefs.general.syncEvery }, count(n, "minute"))))
  const replace = el("details", {}, el("summary", {}, "replace the address"), steps, paste)
  return section("google calendar", "private",
    el("p", {}, el("b", {}, `connected to “${view.calendar ?? "your calendar"}”`), view.synced && ` · last synced ${ago(view.synced)}`),
    view.error && el("p", { class: "problem", role: "alert" }, view.error),
    el("div", { class: "set" }, el("div", { class: "about" }, el("label", { for: "google-every" }, "read it again every"), el("p", { class: "hint" }, "only while studio is open. also when it opens and when the internet is back.")), el("div", { class: "value" }, interval)),
    el("div", { class: "mini-actions" },
      el("button", { class: "btn", type: "button", onclick: (ev) => act(ev.target, "syncing…", async () => { await syncNow(true); await redraw() }) }, "sync now"),
      el("button", { class: "btn", type: "button", onclick: (ev) => act(ev.target, "", async () => {
        if (!(await confirmation("disconnect google calendar?", "the address is removed from Windows Credential Manager. what was read stays in studio until you remove it. google calendar is not changed.", "disconnect"))) return
        await post("disconnect", {})
        await redraw()
        notice("disconnected. the address is gone from this computer.")
      }) }, "disconnect")),
    replace,
    el("p", { class: "hint" }, "studio only reads. it can never change or delete anything in google calendar."))
}
