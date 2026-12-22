// All chosen challenges side by side: compare, correct, and see what is still open.
import { count, el } from "./ui.js"
import { zoneLabel } from "../../src/lib/time.ts"
import { eventPicker } from "./desk-panels.js"
import { control, isEdited, originMark, ORIGINS, reset } from "./desk-fields.js"
import { LABEL } from "../services/import/metadata.ts"

const COLUMNS = ["category", "solved", "solvedTime", "written", "challengeAuthor", "points", "difficulty", "tags"]
const short = () => ({ ...LABEL, solved: "solved", solvedTime: `time (${zoneLabel()})`, written: "written", challengeAuthor: "challenge author" })

/** "ready", or what is in the way */
export function stateMark(state) {
  if (state.errors.length) return el("span", { class: "state-mark blocked", title: state.errors.join("\n") }, state.errors.length === 1 ? state.errors[0] : `${state.errors.length} to fix`)
  if (state.open) return el("span", { class: "state-mark open" }, `${state.open} to check`)
  return el("span", { class: "state-mark ready" }, "ready")
}

export function overview(desk, host, { close, batch }) {
  const chosen = () => desk.work.sections.filter((s) => s.chosen)

  function cell(s, key) {
    const td = el("td", { class: `c-${key}` })
    const fill = () => {
      const now = desk.byId(s.id)
      const { origin, review } = desk.details(now)[key]
      const label = `${LABEL[key]} of ${now.title || "this section"}`
      const { node, error } = control(desk, s.id, key, () => { marks(); status(s.id) }, { id: `o-${s.id}-${key}`, "aria-label": label })
      const side = el("span", { class: "cell-side" })
      const marks = () => {
        const fresh = desk.byId(s.id)
        const detail = desk.details(fresh)[key]
        td.dataset.origin = detail.review ? "review" : detail.origin
        side.replaceChildren(...[originMark(detail.origin, { small: true, review: detail.review?.message }),
          isEdited(fresh, key) && el("button", { class: "tiny", type: "button", title: `use the inherited ${LABEL[key]} again`, "aria-label": `reset the ${label}`, onclick: () => { reset(desk, s.id, key); draw(`o-${s.id}-${key}`) } }, "↺")].filter(Boolean))
      }
      td.dataset.origin = review ? "review" : origin
      marks()
      td.replaceChildren(el("div", { class: "cell" }, node, side), error)
    }
    fill()
    return td
  }

  const states = new Map()
  // under the name, so both stay in view however far the table is scrolled
  const status = (id) => states.get(id)?.replaceChildren(stateMark(desk.state(desk.byId(id))))

  function row(s) {
    const event = desk.eventOf(s)
    const state = el("span", { class: "c-state", role: "status" })
    states.set(s.id, state)
    status(s.id)
    return el("tr", {},
      el("th", { scope: "row" }, el("button", { class: "section-name", type: "button", title: "open its details", onclick: () => { close(); desk.goToField(s.id, "d-title") } }, s.title || "no title yet"), state),
      el("td", { class: "c-event", "data-origin": event.origin }, el("div", { class: "cell" },
        el("div", { class: "event-pick" }, eventPicker(desk, { event: event.origin === "none" ? "" : event.slug, eventName: desk.events.some((e) => e.slug === event.slug) ? "" : event.name }, (v) => {
          desk.patchIn(s.id, (x) => ({ ...x, ...v }))
          desk.refresh()
          draw(`o-${s.id}-event`)
        }, `o-${s.id}-event`)),
        el("span", { class: "cell-side" }, originMark(event.origin, { small: true }),
          (s.event || s.eventName) && el("button", { class: "tiny", type: "button", title: "use the shared event again", "aria-label": `reset the event of ${s.title}`, onclick: () => { desk.patchIn(s.id, (x) => ({ ...x, event: "", eventName: "" })); desk.refresh(); draw(`o-${s.id}-event`) } }, "↺")))),
      COLUMNS.map((key) => cell(s, key)))
  }

  function draw(focus) {
    const list = chosen()
    const left = host.querySelector(".overview-box")?.scrollLeft ?? 0
    states.clear()
    host.replaceChildren(el("div", { class: "page wide" },
      el("header", {}, el("button", { class: "back", type: "button", onclick: close }, "← back to the desk"), el("h1", { tabindex: "-1" }, "all details at once"),
        el("p", { class: "soft" }, `${count(list.length, "chosen section")}. what you change here is the same as in the details of each one.`)),
      el("div", { class: "mini-actions" },
        el("button", { class: "btn small lav", type: "button", onclick: desk.openSetup }, "competition details"),
        el("button", { class: "btn small", type: "button", onclick: async () => { await batch(); draw() } }, "fill in for all chosen…")),
      el("p", { class: "legend" }, ["document", "solve", "default", "edited"].map((o) => originMark(o)), originMark("none", { review: "something to decide" }), originMark("none")),
      list.length ? el("div", { class: "overview-box", tabindex: "0", role: "region", "aria-label": "details of the chosen sections" },
        el("table", { class: "overview" },
          el("thead", {}, el("tr", {}, ["challenge", "event", ...COLUMNS.map((c) => short()[c])].map((c) => el("th", { scope: "col" }, c)))),
          el("tbody", {}, list.map(row)))) : el("p", { class: "empty" }, "choose some sections first."),
      el("p", { class: "hint" }, `${ORIGINS.default[0]} means: ${ORIGINS.default[1]}. a dot tells where a value is from, ↺ goes back to it.`)))
    host.querySelector(".overview-box")?.scrollTo({ left })
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
    else host.querySelector("h1").focus({ preventScroll: true })
  }
  draw()
  host.scrollTop = 0
}
