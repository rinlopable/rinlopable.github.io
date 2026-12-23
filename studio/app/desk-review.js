// The last look before drafts are made, and what was made.
import { act, api, art, count, drawing, el, $, go, send } from "./ui.js"
import { duplicateList, pagesText } from "./desk-panels.js"
import { prettyDay } from "./parts.js"
import { originMark } from "./desk-fields.js"
import { leftoversOf } from "./desk-cleanup.js"
import { previewNode } from "./save-preview.js"
import { KINDS } from "../services/import/sections.ts"

const LABELS = { category: "category", solved: "solved", solvedTime: "solved time", written: "written", challengeAuthor: "challenge author", difficulty: "difficulty", points: "points", tags: "tags", description: "description", cover: "cover", coverAlt: "cover alt text" }
const shown = (key, value) => (key === "solved" || key === "written" ? prettyDay(value) : Array.isArray(value) ? value.join(", ") : String(value))

export async function reviewDrafts(desk, host, message) {
  const { review, token } = await api(`/api/import/review?id=${desk.id}`)
  const again = async () => {
    if (await desk.save()) await reviewDrafts(desk, host)
  }
  const { drafts, excluded } = review
  const pictures = drafts.reduce((n, d) => n + d.pictures.length, 0)
  const held = drafts.reduce((n, d) => n + d.held.length, 0)

  /* solves of yours: off until you turn it on, and then still your word for each one */
  const recorded = drafts.filter((d) => d.record.choice === "new" || d.record.choice === "other").length
  const linked = drafts.filter((d) => d.record.choice === "link").length
  if (recorded || linked) desk.recording = true
  const choose = (picks) => act(document.getElementById("record-solves"), "", async () => {
    for (const [id, { solve = "", record = "" }] of picks) desk.patchIn(id, ({ record: _, ...s }) => ({ ...s, solve, ...(record && { record }) }))
    const focus = document.activeElement?.id
    const top = host.scrollTop
    await again()
    host.scrollTop = top
    document.getElementById(focus)?.focus({ preventScroll: true })
  })
  const solvePicker = (d) => {
    const { choice, match, problem, newCompetition } = d.record
    const { solve } = desk.byId(d.section)
    const others = desk.solves.filter((x) => x.eventSlug === d.event.slug && x.uid !== match?.uid)
    const options = [["draft", "only a draft"], ["new", "my solve, add it"],
      match && ["other", `my solve, and not the “${match.name}” i have`],
      match && [`link:${match.uid}`, `link it to my solve “${match.name}”`],
      ...others.map((x) => [`link:${x.uid}`, `link it to my solve “${x.name}”`])].filter(Boolean)
    const now = choice === "link" ? `link:${solve}` : choice
    if (!options.some(([v]) => v === now)) options.push([now, `linked to “${d.solve?.name ?? "a solve"}”`])
    const id = `record-${d.section}`
    return el("div", { class: "as-solve" }, el("label", { class: "label-text", for: id }, "in my solves"),
      el("select", { id, onchange: (e) => {
        const [kind, uid] = e.target.value.split(":")
        choose([[d.section, kind === "link" ? { solve: uid } : { record: kind === "draft" ? "" : kind }]])
      } }, options.map(([value, label]) => el("option", { value, selected: value === now }, label))),
      choice === "draft" && match && el("p", { class: "hint" }, `you may have this one already: “${match.name}”, ${match.why}.`),
      problem && el("p", { class: "field-error" }, `${problem}.`),
      choice === "link" && el("p", { class: "hint" }, "it is already counted, so your total stays the same."),
      newCompetition && (choice === "new" || choice === "other") && el("p", { class: "hint" }, `“${d.event.name}” is not in your competitions yet, so it is added too.`))
  }
  const recordBox = el("input", { type: "checkbox", id: "record-solves", checked: Boolean(desk.recording), onchange: (e) => {
    desk.recording = e.target.checked
    // turned off means drafts only, links included
    if (e.target.checked) reviewDrafts(desk, host).then(() => document.getElementById("record-solves").focus())
    else choose(drafts.map((d) => [d.section, {}]))
  } })
  const names = drafts.filter((d) => leftoversOf(desk, desk.byId(d.section)).length)

  const card = (d) => {
    const problems = d.errors.length + d.duplicates.length + (d.record.problem ? 1 : 0)
    return el("article", { class: problems ? "draft-card stuck" : "draft-card", "aria-label": d.title || "no title yet" },
      el("header", {}, d.meta.category && drawing("icon", art.icons[d.meta.category]), el("h3", {}, d.title || "no title yet"),
        el("span", { class: "faint" }, d.event.name || "no event"), d.event.isNew && d.event.name && el("span", { class: "pill" }, "new event"),
        el("span", { class: "spacer" }), el("button", { class: "back", type: "button", onclick: () => { desk.closeReview(); desk.open(d.section, { page: true }) } }, "go back to it")),
      el("p", { class: "path small" }, d.event.slug ? d.path : `drafts/…/${d.id.slice(1)}/index.md`),
      el("p", { class: "faint" }, [pagesText(d.pages), count(d.words, "word"), count(d.pictures.length, "picture"), d.held.length && `${d.held.length} held back`].filter(Boolean).join(" · ")),
      d.errors.map((e) => el("p", { class: "field-error" }, e, " ", el("button", { class: "back", type: "button", onclick: () => desk.goToField(d.section, /event/.test(e) ? "d-event" : /address/.test(e) ? "d-slug" : /category/.test(e) ? "d-category" : /cover/.test(e) ? "d-cover" : "d-title") }, "fix it"))),
      d.duplicates.length > 0 && el("div", { class: "field" }, el("p", { class: "field-error" }, "this may already be a write-up. nothing is ever overwritten, so choose what to do:"),
        duplicateList(desk, desk.work.sections.find((s) => s.id === d.section), d.duplicates, again)),
      el("table", { class: "summary" }, el("tbody", {}, Object.entries(LABELS).filter(([key]) => d.meta[key] !== undefined && d.meta[key] !== "").map(([key, label]) =>
        el("tr", {}, el("th", { scope: "row" }, label), el("td", {}, shown(key, d.meta[key]), key === "solvedTime" && el("span", { class: "faint" }, " · stays private")), el("td", { class: "from" }, d.origins[key] && originMark(d.origins[key])))),
        d.solve && el("tr", {}, el("th", { scope: "row" }, "linked solve"), el("td", {}, d.solve.name), el("td")))),
      desk.recording && solvePicker(d),
      d.pictures.length > 0 && el("ul", { class: "thumbs" }, d.pictures.map((p) => el("li", {}, desk.picture(p.name, "", p.as), el("span", { class: "faint" }, p.as)))),
      d.warnings.length > 0 && el("details", { open: d.warnings.length < 5 }, el("summary", {}, `${d.warnings.length} still to check`),
        el("ul", { class: "checks" }, d.warnings.map((w) => el("li", {}, el("div", { class: "grow" },
          el("button", { class: "section-name", type: "button", onclick: () => { desk.closeReview(); w.at === undefined ? desk.open(d.section, { page: w.page }) : desk.reveal(d.section, w.at, w.piece) } }, KINDS[w.kind] ?? KINDS.text),
          el("span", { class: "faint" }, `${w.page ? `page ${w.page}: ` : ""}${w.message}`)))))))
  }

  const boxes = [
    "i worked on these parts myself, or the text is mine to use",
    pictures > 0 && `i looked at ${pictures === 1 ? "the picture" : `all ${pictures} pictures`} for names, tokens and other people's things`,
    recorded > 0 && `${recorded === 1 ? "the solve is" : `all ${recorded} solves are`} my own, not a teammate's`,
    review.open > 0 && `${count(review.open, "thing")} ${review.open === 1 ? "is" : "are"} still marked to check. i will look at ${review.open === 1 ? "it" : "them"} in the ${drafts.length === 1 ? "draft" : "drafts"}`,
  ].filter(Boolean).map((text) => {
    const box = el("input", { type: "checkbox", onchange: () => ready() })
    return [box, el("label", { class: "confirm" }, box, text)]
  })
  const keep = el("input", { type: "checkbox", id: "keep-import" })
  const make = el("button", { class: "btn solid", type: "button", id: "make-drafts", disabled: true, onclick: (e) => act(e.currentTarget, "writing…", async () => {
    try {
      const result = await send("/api/import/create", { id: desk.id, token, confirm: true, keep: keep.checked })
      const { defaults } = desk.work
      const fresh = drafts.find((d) => d.event.slug && !d.event.competition && (!d.record.newCompetition || d.record.choice === "draft") && !drafts.some((x) => x.event.slug === d.event.slug && x.record.newCompetition && (x.record.choice === "new" || x.record.choice === "other")))?.event
      desk.finish()
      done(result, fresh && { name: fresh.name, folder: fresh.slug, ...(defaults.stage && { stage: defaults.stage }), ...(defaults.start && { start: defaults.start }), ...(defaults.end && { end: defaults.end }) })
    } catch (error) {
      if (error.status !== 409 && error.status !== 400) throw error
      // something moved since this was drawn: show it as it is now, with the reason
      await reviewDrafts(desk, host, error.message)
    }
  }) }, `make ${count(drafts.length, "private draft")}${recorded ? ` and record ${count(recorded, "solve")}` : ""}`)
  const ready = () => (make.disabled = !review.ready || !boxes.every(([box]) => box.checked))

  const events = new Set(drafts.map((d) => d.event.slug)).size
  host.replaceChildren(el("div", { class: "page" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: desk.closeReview }, "← back to the desk"), el("h1", { tabindex: "-1" }, "one last look"),
      el("p", { class: "soft" }, `${count(drafts.length, "private draft")} in ${count(events, "event")}, ${count(pictures, "picture")}${held ? `, ${held} held back` : ""}. nothing has been written yet.`)),
    message && el("p", { class: "notice problem", role: "alert" }, message),
    names.length > 0 && el("p", { class: "notice" }, `${count(names.length, "draft")} still ${names.length === 1 ? "has" : "have"} lines that repeat the details or name somebody. `, el("button", { class: "back", type: "button", id: "open-cleanup", onclick: desk.openCleanup }, "look at them")),
    el("section", { class: "record", "aria-label": "your solves" },
      el("label", { class: "confirm" }, recordBox, el("span", {}, el("b", {}, "also put these in my competition solves"), el("br"),
        el("span", { class: "hint" }, "uses the details you have here, nothing is asked twice. you choose for each one: being in this document does not make it your solve."))),
      desk.recording && el("div", { class: "mini-actions" },
        el("button", { class: "btn small", type: "button", id: "all-mine", onclick: () => choose(drafts.filter((d) => d.record.choice === "draft").map((d) => [d.section, { record: "new" }])) }, "i solved all of these"),
        el("button", { class: "btn small", type: "button", onclick: () => choose(drafts.map((d) => [d.section, {}])) }, "back to drafts only"))),
    el("div", { class: "draft-cards" }, drafts.map(card)),
    (recorded > 0 || linked > 0) && el("section", { "aria-label": "what changes in your solves" }, el("h2", {}, "what changes in your solves"), previewNode(review.solves)),
    el("details", {}, el("summary", {}, `${count(excluded.length, "section")} left out`), el("ul", { class: "excluded" }, excluded.map((x) => el("li", {}, el("span", { class: "grow" }, x.title), el("span", { class: "faint" }, [pagesText(x.pages), x.made && "already a draft"].filter(Boolean).join(" · ")))))),
    el("div", { class: "stack-small" }, boxes.map(([, label]) => label)),
    el("div", { class: "publish-bar" },
      make, !review.ready && el("span", { class: "problem" }, "some drafts still need something from you"),
      el("span", { class: "grow" }),
      el("label", { class: "confirm soft" }, keep, "keep this import open, there is more to take from it")),
    el("p", { class: "hint" }, `they stay private until you publish them. ${recorded ? "drafts and solves are written together, or not at all, and there is a backup first." : "your solves and activity do not change."} the document itself is not copied.`)))
  host.scrollTop = 0
  host.querySelector("h1").focus({ preventScroll: true })
}

function done({ drafts, kept, leftover, solves, competition }, event) {
  document.body.classList.remove("editing")
  $("#main").replaceChildren(el("div", { class: "page narrow" },
    el("header", {}, el("h1", { tabindex: "-1" }, drafts.length === 1 ? "one more writeup came home ^^" : `${drafts.length} writeups came home ^^`),
      solves > 0 && el("p", { class: "notice" }, `${count(solves, "solve")} added to your competitions. `, el("button", { class: "back", type: "button", onclick: () => go(`#/competition/${competition}`) }, "have a look")),
      el("p", { class: "soft" }, `private drafts, ready to be polished. ${kept ? "the import is still open under import." : leftover ? "studio's copies of the document are still in use, and go when you start studio again." : "studio's copies of the document are gone."}`)),
    el("ul", {}, drafts.map((d) => el("li", {}, el("span", { class: "grow" }, d.title, el("br"), el("span", { class: "path small" }, `drafts/${d.id}/`)),
      el("button", { class: "btn", type: "button", "aria-label": `link or record a solve for ${d.title}`, onclick: (e) => act(e.target, "", async () => (await import("./record.js")).linkPanel(d.id)) }, "link or record a solve"),
      el("button", { class: "btn lav", type: "button", onclick: () => go(`#/edit/${d.id}`) }, "open editor")))),
    el("div", { class: "actions" },
      el("button", { class: "btn solid", type: "button", onclick: () => go("#/writeups") }, "view all writeups"),
      el("button", { class: "btn", type: "button", onclick: () => go("#/import") }, kept ? "back to import" : "import another")),
    event && el("p", { class: "hint" }, `“${event.name}” is not in your competitions yet. `, el("button", { class: "back", type: "button", onclick: () => { sessionStorage.setItem("studio-new-competition", JSON.stringify(event)); go("#/competitions/new") } }, "add it there, without any solves"))))
  $("#main h1").focus({ preventScroll: true })
}
