// Where a loose capture belongs: an event and an address, both suggested and both yours to change.
import { api, dialog, el, send } from "./ui.js"

const HOW = [["competition", "i played it live"], ["archive", "an old ctf, solved after"], ["practice", "a practice platform"]]

/** asks, moves, and gives the new id. nothing on "cancel" */
export async function choosePlace(id) {
  let found = await send("/api/capture/where", { id })
  let how = ""
  for (let problem = ""; ; ) {
    const event = el("input", { id: "place-event", value: found.event, list: "place-events", autocomplete: "off" })
    const slug = el("input", { id: "place-slug", value: found.slug, autocomplete: "off", spellcheck: "false" })
    const ok = await dialog("where does this belong?", el("div", { class: "form" },
      problem && el("p", { class: "field-error", role: "alert" }, problem),
      el("label", { for: "place-event" }, "event or platform"), event,
      el("datalist", { id: "place-events" }, found.events.map((name) => el("option", { value: name }))),
      el("label", { for: "place-slug" }, "address (slug)"), slug,
      el("fieldset", { class: "place-how" }, el("legend", {}, "if the event is new, what was it?"), HOW.map(([value, words]) =>
        el("label", { class: "check" }, el("input", { type: "radio", name: "place-how", value, checked: how === value, onchange: () => (how = value) }), words))),
      el("p", { class: "hint" }, "your text, pictures and linked solve come along. it stays a private draft.")),
      [{ label: "put it there", value: true }])
    if (!ok) return
    found = { ...found, event: event.value, slug: slug.value.trim() }
    try {
      return (await send("/api/capture/place", { id, event: found.event, slug: found.slug, how })).id
    } catch (error) {
      problem = error.message
    }
  }
}
