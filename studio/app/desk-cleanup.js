/*
  Lines of the text that only repeat the details ("Points: 100"), or that name
  somebody. Each one is shown with what it says, and you choose: take it out of the
  draft, or leave it. The document itself is never changed.
*/
import { count, el } from "./ui.js"
import { leftovers, withoutLines } from "../services/import/metadata.ts"

export const leftoversOf = (desk, s) => leftovers(s, desk.work, desk.doc, desk.details(s), desk.eventOf(s))

export function cleanup(desk, host, { close }) {
  const found = desk.work.sections.filter((s) => s.chosen).map((s) => ({ s, lines: leftoversOf(desk, s) })).filter((x) => x.lines.length)
  const picks = new Map()
  const all = found.flatMap(({ s, lines }) => lines.map((l) => ({ id: s.id, ...l })))

  const go = el("button", { class: "btn solid", type: "button", id: "cleanup-go", onclick: () => {
    const out = all.filter((l) => picks.get(l.key).checked)
    // what you leave in is settled too, and not asked again
    desk.work.checked = [...new Set([...desk.work.checked, ...all.filter((l) => !out.includes(l)).map((l) => l.key)])]
    if (out.length) desk.restructure("the cleanup", desk.work.sections.map((s) => {
      const spots = out.filter((l) => l.id === s.id)
      return spots.length ? withoutLines(s, spots) : s
    }))
    else desk.touched()
    close()
    desk.say(out.length ? `${count(out.length, "line")} taken out of the text. “undo the cleanup” in sections brings ${out.length === 1 ? "it" : "them"} back.` : "everything stays in the text.")
  } })
  const tell = () => {
    const n = [...picks.values()].filter((b) => b.checked).length
    go.textContent = n ? `take ${count(n, "line")} out, keep the rest` : "keep everything as it is"
  }
  const line = (l) => {
    const box = el("input", { type: "checkbox", onchange: tell })
    picks.set(l.key, box)
    return el("li", {}, el("label", { class: "confirm" }, box, el("span", { class: "grow" },
      el("code", { class: "taken" }, l.text),
      l.people.length > 0 && el("span", { class: "problem" }, `names a person: ${l.people.join(", ")}`),
      l.moved.length > 0 && el("span", { class: "faint" }, `already in the details: ${l.moved.join(", ")}`),
      l.extra.length > 0 && el("span", { class: "faint" }, `only written here, so it would be gone: ${l.extra.join(", ")}`))))
  }
  const tick = (test) => { for (const l of all) picks.get(l.key).checked = test(l); tell() }
  const people = all.filter((l) => l.people.length).length

  host.replaceChildren(el("div", { class: "page" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: close }, "← back to the desk"), el("h1", { tabindex: "-1" }, "said twice?"),
      el("p", { class: "soft" }, "these lines are still in the text of your drafts. tick what should go. sentences are never listed here, and your document stays as it is.")),
    people > 0 && el("p", { class: "notice problem" }, `${count(people, "line")} ${people === 1 ? "names" : "name"} somebody: a solver, a teammate, a team or a writer. left in, everyone can read it once you publish.`),
    all.length > 0 && el("div", { class: "mini-actions" },
      el("button", { class: "btn small", type: "button", id: "tick-moved", onclick: () => tick((l) => !l.extra.length) }, "tick all that lose nothing"),
      people > 0 && el("button", { class: "btn small", type: "button", onclick: () => tick((l) => l.people.length > 0) }, "tick the ones with names"),
      el("button", { class: "btn small", type: "button", onclick: () => tick(() => false) }, "tick none")),
    found.map(({ s, lines }) => el("section", {}, el("h2", {}, s.title || "no title yet"), el("ul", { class: "leftovers" }, lines.map(line)))),
    !all.length && el("p", { class: "empty" }, "nothing here. every line is either yours to tell, or already settled."),
    el("p", { class: "hint" }, "a name inside a sentence is not found here. read the text once more, and the check before publishing looks for names too."),
    el("div", { class: "publish-bar" }, all.length > 0 && go)))
  tell()
  host.scrollTop = 0
  host.querySelector("h1").focus({ preventScroll: true })
}
