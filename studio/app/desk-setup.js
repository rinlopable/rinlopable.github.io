// The first step of an import: what is the same for the whole document. Everything in it can stay empty.
import { el } from "./ui.js"
import { dateInput } from "./parts.js"
import { eventPicker } from "./desk-panels.js"
import { TIME_ZONE, zoneLabel } from "../../src/lib/time.ts"
import { oddDates, ZONES } from "../services/import/metadata.ts"

const ZONE_LABEL = { "Asia/Jakarta": "WIB (Jakarta)", "Asia/Makassar": "WITA (Makassar)", "Asia/Jayapura": "WIT (Jayapura)", UTC: "UTC" }
const PREFILLED = ["stage", "start", "end", "solved", "solvedTime", "written", "zone"]

export function setupStep(desk, host, { first, done }) {
  const found = desk.suggested
  const values = { ...desk.work.defaults }
  const why = {}
  // suggestions are put in once, for you to change; afterwards your own answers are here
  if (first) {
    const at = found.event ?? found.eventName
    if (found.event) values.event = found.event.value
    else if (found.eventName) values.eventName = found.eventName.value
    if (at) why.event = at.why
    for (const key of PREFILLED) {
      if (!found[key]) continue
      values[key] = found[key].value
      why[key] = found[key].why
    }
  }

  function draw() {
    const known = desk.events.find((e) => e.slug === values.event)
    // what you already wrote down about this competition, only where nothing else is known
    for (const key of ["stage", "start", "end"]) {
      if (known?.[key] && !values[key]) {
        values[key] = known[key]
        why[key] = "from your competitions"
      }
    }
    const mark = (key) => why[key] && el("span", { class: "origin", "data-origin": "document" }, el("i", { "aria-hidden": "true" }), why[key])
    const field = (key, label, control, ...more) => {
      control.id = `setup-${key}`
      return el("div", { class: "field" }, el("label", { for: control.id }, label), control, mark(key), ...more)
    }
    const text = (key, label, props) => field(key, label, el("input", { ...props, value: values[key] ?? "", oninput: (e) => { values[key] = e.target.value.trim(); delete why[key] } }))
    const day = (key, label, hint) => {
      const { input, note } = dateInput(values[key] ?? "", (iso) => { values[key] = iso; delete why[key]; compare() })
      return field(key, label, input, note, hint && el("p", { class: "hint" }, hint))
    }
    const odd = el("div", { role: "status" })
    const compare = () => odd.replaceChildren(...oddDates({ name: values.eventName || known?.name || "", start: values.start || undefined, end: values.end || undefined }, values.solved || undefined).map((why) => el("p", { class: "hint warn" }, `${why}. fine if that is right.`)))
    const similar = found.similar.filter((e) => e.slug !== values.event)
    const time = el("input", { value: values.solvedTime ?? "", placeholder: "14:05", onchange: (e) => {
      const m = e.target.value.trim().match(/^(\d{1,2})[:.](\d\d)$/)
      const ok = !e.target.value.trim() || (m && m[1] < 24 && m[2] < 60)
      timeError.textContent = ok ? "" : "like 14:05, or empty"
      if (ok) values.solvedTime = m ? `${m[1].padStart(2, "0")}:${m[2]}` : ""
    } })
    const timeError = el("p", { class: "field-error", role: "alert" })

    const save = (keep) => {
      if (keep) {
        const next = Object.fromEntries(Object.entries(values).filter(([, v]) => v))
        // with a name of its own, the event is not one you already have
        if (next.eventName) delete next.event
        if (next.zone === TIME_ZONE) delete next.zone
        desk.work.defaults = next
      }
      desk.work.setup = true
      desk.touched()
      done()
    }
    host.replaceChildren(el("div", { class: "page setup-step" },
      el("header", {},
        !first && el("button", { class: "back", type: "button", onclick: done }, "← back to the desk"),
        el("h1", { tabindex: "-1" }, first ? "first, where is this from?" : "competition details"),
        el("p", { class: "soft" }, desk.doc.kind === "markdown" ? "you fill this in once, and every file gets it. a file that names its own event keeps that one. leave empty what you don't know." : "you fill this in once, and every challenge in this document gets it. change it later whenever you like, one challenge can always differ. leave empty what you don't know.")),
      el("form", { class: "setup-form", onsubmit: (e) => { e.preventDefault(); save(true) } },
        el("section", {}, el("h2", {}, "the event"),
          el("div", { class: "field" }, el("label", { for: "setup-event" }, "event"),
            eventPicker(desk, { event: values.event ?? "", eventName: values.eventName ?? "" }, (v) => { Object.assign(values, v); delete why.event; draw(); host.querySelector("#setup-event")?.focus() }, "setup-event", "not sure yet"), mark("event"),
            similar.length > 0 && el("div", { class: "mini-actions" }, el("span", { class: "hint" }, "or do you mean"), similar.slice(0, 4).map((e) => el("button", { class: "btn small", type: "button", onclick: () => { Object.assign(values, { event: e.slug, eventName: "" }); delete why.event; draw() } }, e.name))),
            values.eventName && el("p", { class: "hint" }, "put the year in the name, like “example ctf 2023”. a new event is only prepared for the drafts. it does not add a competition or any solves.")),
          !values.event && el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "setup-archive", checked: Boolean(values.archive), onchange: (e) => { values.archive = e.target.checked ? "yes" : "" } }),
            el("span", {}, "i solved these later, from an archive or as practice. a new event is then not listed as a competition i took part in.")),
          text("stage", "round or stage", { placeholder: "qualifier, final…" }),
          el("div", { class: "two" }, day("start", "it started on"), day("end", "it ended on")), odd),
        el("section", {}, el("h2", {}, "your part"),
          el("div", { class: "two" },
            day("solved", "solved date"),
            field("solvedTime", "solved time (optional)", time, timeError)),
          el("p", { class: "hint" }, "only if most of them were solved that day. the days of the event are never used for this."),
          field("zone", "times in this document are in", el("select", { onchange: (e) => { values.zone = e.target.value; delete why.zone } }, [...new Set([...Object.keys(ZONES), TIME_ZONE])].map((z) => el("option", { value: z, selected: z === (values.zone ?? TIME_ZONE) }, ZONE_LABEL[z] ?? zoneLabel(z))))),
          values.zone && values.zone !== TIME_ZONE && el("p", { class: "hint" }, `times are turned into ${zoneLabel()}, like the rest of your site. a late evening can become the next day.`),
          day("written", "written date", "when the writeup was written, not when you import it."))),
      found.dates.length > 0 && el("section", {}, el("h2", {}, "dates in the document"), el("p", { class: "hint" }, "nobody wrote what these are, so you say it."),
        el("ul", {}, found.dates.slice(0, 6).map((d) => el("li", {}, el("span", { class: "grow" }, `“${d.raw}”`),
          [["start", "it started"], ["solved", "solved"], ["written", "written"]].map(([key, label]) => el("button", { class: values[key] === d.value ? "btn small lav" : "btn small", type: "button", onclick: () => { values[key] = d.value; why[key] = `the document says “${d.raw}”`; draw() } }, label)))))),
      el("div", { class: "publish-bar" },
        el("button", { class: "btn solid", type: "button", id: "setup-save", onclick: () => save(true) }, first ? "continue" : "use these"),
        first && el("button", { class: "btn", type: "button", id: "setup-skip", onclick: () => save(false) }, "skip for now"),
        el("span", { class: "hint" }, first ? "nothing is saved to your competitions." : "what you typed into a challenge yourself stays as it is."))))
    compare()
  }
  draw()
  host.scrollTop = 0
  host.querySelector("h1").focus({ preventScroll: true })
}

/** your own names: private, on this computer, only to find your sections faster */
export function aliasForm(desk) {
  const input = el("textarea", { id: "aliases", rows: 3, value: desk.aliases.join("\n"), placeholder: "one name per line", autofocus: true })
  return { node: el("div", { class: "form" },
    el("div", { class: "field" }, el("label", { for: "aliases" }, "your names in writeups"), input),
    el("p", { class: "hint" }, "your name, your ctf username, anything a document may call you. studio only uses them to point at sections that may be yours. they stay in .studio/settings.json on this computer and never go into a draft, a backup or the website.")),
  save: async () => {
    const { aliases } = await desk.post("/api/import/aliases", { aliases: input.value.split("\n").map((l) => l.trim()).filter(Boolean) })
    desk.aliases = aliases
    desk.refresh()
  } }
}
