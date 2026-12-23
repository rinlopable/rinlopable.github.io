/*
  The right side of the desk: which sections become drafts, their details, their
  pictures, and what is still worth a look. Nothing here is filled in for you.
*/
import { confirmation, count, dialog, el, go } from "./ui.js"
import { dateInput } from "./parts.js"
import { CATEGORIES, categoryPicker } from "./writeups.js"
import { control, isEdited, originMark, question, reset } from "./desk-fields.js"
import { chooseReplacement, cutFromPage } from "./desk-pictures.js"
import { leftoversOf } from "./desk-cleanup.js"
import { aliasForm } from "./desk-setup.js"
import { LABEL, likelyYours, peopleIn, ROLES, saidAbout, withDetail } from "../services/import/metadata.ts"
import {
  addPicture, applyEdit, captionOf, hasDetails, isHeld, joinUp, KINDS, leftOut, move, pagesOf, picturesIn,
  reassignPicture, removePicture, setAlt, setCaption, slugOf, splitAt,
} from "../services/import/sections.ts"
import { recoveredIn } from "../services/import/equations.ts"

const TABS = ["sections", "details", "pictures", "check"]
const blank = (v) => v === undefined || v === "" || (Array.isArray(v) && !v.length)
const NEW = "\u0000new"

export const pagesText = (pages) => (pages ? (pages[0] === pages[1] ? `page ${pages[0]}` : `pages ${pages[0]}–${pages[1]}`) : "")

/** an existing event, or the name of a new one */
export function eventPicker(desk, { event, eventName }, onchange, idBase, extra) {
  const name = el("input", { id: `${idBase}-name`, value: eventName, placeholder: "name of the event", "aria-label": "name of the new event", hidden: !eventName, onchange: (e) => onchange({ event: "", eventName: e.target.value.trim() }) })
  const select = el("select", { id: idBase, onchange: (e) => {
    const isNew = e.target.value === NEW
    name.hidden = !isNew
    if (isNew) return name.focus()
    name.value = ""
    onchange({ event: e.target.value, eventName: "" })
  } },
    el("option", { value: "" }, extra ?? "choose an event"),
    desk.events.map((e) => el("option", { value: e.slug, selected: !eventName && e.slug === event }, e.name)),
    el("option", { value: NEW, selected: Boolean(eventName) }, "a new event…"))
  return [select, name]
}

/** look-alikes, and what you can do about each of them */
export function duplicateList(desk, section, duplicates, after = () => {}) {
  return duplicates.map((d) => el("div", { class: "alike", role: "group", "aria-label": `possible duplicate: ${d.title}` },
    el("p", {}, el("b", {}, d.title), ` · ${d.status}`, el("br"), el("span", { class: "faint" }, `${d.why} (${d.id})`)),
    el("div", { class: "mini-actions" },
      el("button", { class: "back", type: "button", onclick: () => go(`#/edit/${d.id}`) }, "review the existing one"),
      el("button", { class: "back", type: "button", onclick: () => desk.goToField(section.id, "d-slug") }, "change the address"),
      el("button", { class: "back", type: "button", onclick: async () => { desk.choose([section.id], false); await after() } }, "skip this section"),
      d.key && el("button", { class: "back", type: "button", onclick: async () => {
        desk.work.distinct = [...new Set([...desk.work.distinct, d.key])]
        desk.found(section.id).duplicates = desk.found(section.id).duplicates.filter((x) => x.key !== d.key)
        desk.touched()
        await after()
      } }, "it is something else"))))
}

export function createPanels(desk) {
  const { doc, of } = desk
  let tab = TABS.includes(desk.place.tab) ? desk.place.tab : "sections"
  const tabs = el("div", { class: "desk-tabs", role: "tablist", "aria-label": "sections and details" })
  const panel = el("div", { class: "desk-panel", id: "desk-panel", role: "tabpanel", tabindex: "-1" })
  const node = el("aside", { class: "inspector desk-side", "aria-label": "sections and details" }, tabs, panel)

  function drawTabs() {
    const open = desk.warnings(desk.section()).filter((w) => !w.checked).length
    const pictures = picturesIn(desk.section().text).length
    const labels = { sections: "sections", details: "details", pictures: `pictures${pictures ? ` · ${pictures}` : ""}`, check: `to check${open ? ` · ${open}` : ""}` }
    tabs.replaceChildren(...TABS.map((name) => el("button", {
      class: "tool", type: "button", role: "tab", id: `tab-${name}`, "aria-selected": String(name === tab), "aria-controls": "desk-panel", tabindex: name === tab ? "0" : "-1",
      onclick: () => show(name),
      onkeydown: (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
        if (!step) return
        e.preventDefault()
        show(TABS[(TABS.indexOf(name) + step + TABS.length) % TABS.length])
        tabs.querySelector(`#tab-${tab}`).focus()
      },
    }, labels[name])))
  }

  function show(name) {
    tab = name
    desk.keep({ tab: name })
    draw()
    panel.scrollTop = 0
  }

  /** redrawn whole; what had the focus gets it back */
  function draw() {
    const focused = node.contains(document.activeElement) ? document.activeElement.id : ""
    const top = panel.scrollTop
    drawTabs()
    panel.setAttribute("aria-labelledby", `tab-${tab}`)
    panel.replaceChildren(...{ sections: sectionsTab, details: detailsTab, pictures: picturesTab, check: checkTab }[tab]().flat().filter(Boolean))
    panel.scrollTop = top
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true })
  }

  const field = (label, id, control, ...more) => {
    control.id = id
    return el("div", { class: "field" }, el("label", { for: id }, label), control, ...more)
  }

  /* ---- sections ---- */

  /** author lines as the document has them, and whether one of your names is in there */
  const said = (s) => {
    const { likely, you, others } = likelyYours(s, doc, desk.aliases)
    const people = peopleIn(s, doc)
    return [
      likely && el("span", { class: "yours" }, `maybe yours: ${you.map((p) => `${p.name} (${ROLES[p.role]})`).join(", ")}${others.length ? `, together with ${others.map((p) => p.name).join(", ")}` : ""}`),
      !likely && people.length > 0 && el("span", { class: "says" }, people.map((p) => `${p.name}: ${ROLES[p.role]}`).join(" · ")),
      !likely && !people.length && s.says.length > 0 && el("span", { class: "says" }, `in the document: “${s.says.join("”, “")}”`),
    ]
  }

  async function names() {
    const form = aliasForm(desk)
    if (await dialog("your names", form.node, [{ label: "save", value: true }])) await form.save().catch((e) => desk.say(e.message))
  }

  /** every section with one of your names next to it. you see who else is there, and you tick */
  async function likely() {
    const list = desk.work.sections.filter((s) => !s.chosen && !s.made).map((s) => [s, likelyYours(s, doc, desk.aliases)]).filter(([, x]) => x.likely)
    const boxes = list.map(([s, { you, others }]) => {
      // shared or unclear ones start empty: that is for you to know
      const box = el("input", { type: "checkbox", checked: !others.length && you.every((p) => p.role !== "author") })
      return [s, box, el("label", { class: "confirm" }, box, el("span", {}, el("b", {}, s.title), el("br"), el("span", { class: "faint" }, [...you, ...others].map((p) => `${p.name}: ${ROLES[p.role]}`).join(" · "))))]
    })
    const ok = await dialog("likely yours", el("div", { class: "form" },
      el("p", { class: "hint" }, "a name can be there for other reasons. ticked are only the ones where you are named alone and it is clear what for."),
      boxes.map(([, , label]) => label)), [{ label: "select these", value: true }])
    if (ok) desk.choose(boxes.filter(([, box]) => box.checked).map(([s]) => s.id), true)
  }

  let foldOpen = false
  function sectionRow(s) {
    const pictures = picturesIn(s.text).length
    const open = desk.warnings(s).filter((w) => !w.checked).length
    const alike = desk.found(s.id).duplicates.length
    const facts = [pagesText(pagesOf(s, of, doc)), pictures && count(pictures, "picture"), open && `${open} to check`].filter(Boolean).join(" · ")
    return el("li", { class: s.id === desk.current ? "desk-section now" : "desk-section" },
      el("input", { type: "checkbox", id: `pick-${s.id}`, checked: s.chosen, "aria-label": `make a draft from ${s.title || "this section"}`, onchange: (e) => desk.choose([s.id], e.target.checked) }),
      el("div", { class: "grow" },
        el("button", { class: "section-name", type: "button", id: `open-${s.id}`, "aria-current": s.id === desk.current ? "true" : undefined, onclick: () => desk.open(s.id, { page: true }) }, s.title || "no title yet"),
        el("span", { class: "faint" }, facts),
        said(s),
        alike > 0 && el("span", { class: "problem" }, "may already be a write-up"),
        s.made && el("a", { href: `#/edit/${s.made}` }, "already made into a draft")))
  }

  function sectionsTab() {
    const all = desk.work.sections
    const chosen = all.filter((s) => s.chosen)
    const real = all.filter((s) => s.looks === "section")
    const rest = all.filter((s) => s.looks !== "section")
    const index = all.findIndex((s) => s.id === desk.current)
    const here = all[index]
    const mine = all.filter((s) => !s.chosen && !s.made && likelyYours(s, doc, desk.aliases).likely).length
    const restNow = rest.some((s) => s.id === desk.current || s.chosen)
    return [
      el("p", { class: "hint" }, chosen.length ? `${count(chosen.length, "draft")} will be made. the rest stays out.` : "tick the parts you worked on. nothing is chosen for you."),
      el("div", { class: "mini-actions" },
        mine > 0 && el("button", { class: "btn small lav", type: "button", id: "do-likely", onclick: likely }, `select likely mine · ${mine}`),
        el("button", { class: "back", type: "button", id: "do-names", onclick: names }, desk.aliases.length ? "your names…" : "which ones are yours? add your names…")),
      el("ul", { class: "desk-sections" }, real.map(sectionRow)),
      rest.length > 0 && el("details", { open: foldOpen || restNow, ontoggle: (e) => (foldOpen = e.target.open) },
        el("summary", { id: "fold-rest" }, `${count(rest.length, "part")} that probably ${rest.length === 1 ? "is" : "are"} not a write-up`), el("ul", { class: "desk-sections" }, rest.map(sectionRow))),
      el("div", { class: "field" },
        el("span", { class: "label-text" }, `change “${here.title || "this section"}”`),
        el("div", { class: "mini-actions" },
          el("button", { class: "btn small", type: "button", id: "do-split", title: "everything from the cursor on becomes its own section", onclick: () => split() }, "split at cursor"),
          el("button", { class: "btn small", type: "button", id: "do-join", disabled: index < 1, title: index > 0 ? `adds it to the end of “${all[index - 1].title}”` : "there is nothing above it", onclick: join }, "join above"),
          el("button", { class: "btn small", type: "button", id: "do-up", disabled: index < 1, "aria-label": "move this section up", onclick: () => desk.restructure("the move", move(all, here.id, -1)) }, "↑"),
          el("button", { class: "btn small", type: "button", id: "do-down", disabled: index === all.length - 1, "aria-label": "move this section down", onclick: () => desk.restructure("the move", move(all, here.id, 1)) }, "↓"))),
      el("div", { class: "mini-actions" },
        el("button", { class: "btn small", type: "button", id: "do-undo", disabled: !desk.undoLabel(), onclick: () => desk.undo() }, desk.undoLabel() ? `undo ${desk.undoLabel()}` : "nothing to undo"),
        el("button", { class: "btn small", type: "button", id: "do-batch", disabled: !chosen.length, onclick: batch }, "fill in for all chosen…"),
        el("button", { class: "btn small", type: "button", id: "do-overview", disabled: !chosen.length, onclick: desk.openOverview }, "compare details…"),
        cleanupButton()),
    ]
  }

  function cleanupButton() {
    const lines = desk.work.sections.filter((s) => s.chosen).flatMap((s) => leftoversOf(desk, s))
    return lines.length > 0 && el("button", { class: "btn small", type: "button", id: "do-cleanup", title: "lines that only repeat the details, or name somebody", onclick: desk.openCleanup }, `said twice · ${lines.length}…`)
  }

  function split() {
    const at = desk.cursor()
    const before = desk.work.sections
    let next
    try {
      next = splitAt(before, desk.current, at)
    } catch (error) {
      return desk.say(`${error.message}. put the cursor where the new section should start.`)
    }
    const made = next[next.findIndex((s) => s.id === desk.current) + 1]
    desk.restructure("the split", next, made.id)
  }

  async function join() {
    const all = desk.work.sections
    const here = desk.section()
    const above = all[all.findIndex((s) => s.id === here.id) - 1]
    if (hasDetails(here) && !(await confirmation(`join “${here.title}” with “${above.title}”?`, "the text and your edits stay. the details you filled in for this section are dropped, because the one above keeps its own. you can undo it.", "join"))) return
    desk.restructure("the join", joinUp(desk.work.sections, here.id), above.id)
  }

  /* ---- details ---- */

  const meta = () => desk.section().meta
  const setMeta = (key, value) => desk.patch({ meta: { ...meta(), [key]: value } })
  const input = (key, props = {}) => el("input", { value: meta()[key] ?? "", oninput: (e) => setMeta(key, e.target.value), ...props })

  /** its label, where the value came from, and what is still open about it */
  function detail(key, props) {
    const { id } = desk.section()
    const head = el("div", { class: "field-head" })
    const open = el("div", {})
    const mark = () => {
      const s = desk.byId(id)
      if (!s) return
      const { origin, review, piece } = desk.details(s)[key]
      head.replaceChildren(...[el("label", key === "category" ? { id: "label-category" } : { for: `d-${key}` }, LABEL[key]), originMark(origin, { review: review?.message }), el("span", { class: "grow" }),
        piece && el("button", { class: "back", type: "button", "aria-label": `show in the document where the ${LABEL[key]} is from`, onclick: () => desk.showSource(piece) }, "source"),
        isEdited(s, key) && el("button", { class: "back", type: "button", id: `reset-${key}`, "aria-label": `reset the ${LABEL[key]} to what it was before you edited it`, onclick: () => reset(desk, id, key) }, "reset")].filter(Boolean))
      open.replaceChildren(...(review ? [question(desk, id, key, review)] : []))
    }
    mark()
    if (key === "category") {
      const picker = categoryPicker(desk.details(desk.section()).category.value, (v) => { desk.patchIn(id, (s) => withDetail(s, key, v, desk.details)); mark() })
      return el("div", { class: "field", id: "d-category", role: "group", "aria-labelledby": "label-category", tabindex: "-1" }, head, picker, open)
    }
    const { node: box, error } = control(desk, id, key, mark, { ...props, id: `d-${key}` })
    return el("div", { class: "field" }, head, box, error, open)
  }

  function solveField(s) {
    const { slug } = desk.eventOf(s)
    const here = desk.solves.filter((x) => x.uid === s.solve || x.eventSlug === slug)
    if (!here.length) return null
    const alike = !s.solve && here.find((x) => !x.writeup && slugOf(x.name) === slugOf(s.title))
    return field("competition solve (optional)", "d-solve", el("select", { onchange: (e) => { desk.patch({ solve: e.target.value }); draw() } },
      el("option", { value: "" }, "not linked"),
      here.map((x) => el("option", { value: x.uid, selected: x.uid === s.solve, disabled: Boolean(x.writeup) && x.uid !== s.solve }, `${x.name} · ${x.category}${x.writeup ? " · has a write-up" : ""}`))),
      alike && el("button", { class: "back", type: "button", onclick: () => { desk.patch({ solve: alike.uid }); draw() } }, `you have a solve called “${alike.name}”. is it this one? link it`),
      el("p", { class: "hint" }, s.solve ? "its date and category are used here, unless you change them. your solve list does not change." : "only links the draft. no solve is added, and your solve list does not change."))
  }

  const eventField = (s) => {
    const event = desk.eventOf(s)
    const known = desk.events.some((e) => e.slug === event.slug)
    return el("div", { class: "field" },
      el("div", { class: "field-head" }, el("label", { for: "d-event" }, "event"), originMark(event.origin), el("span", { class: "grow" }),
        event.piece && el("button", { class: "back", type: "button", "aria-label": "show in the document where the event is from", onclick: () => desk.showSource(event.piece) }, "source"),
        (s.event || s.eventName) && el("button", { class: "back", type: "button", id: "reset-event", "aria-label": "reset the event to the shared one", onclick: () => { desk.patch({ event: "", eventName: "" }); draw() } }, "reset")),
      eventPicker(desk, { event: event.slug, eventName: known ? "" : event.name }, (value) => { desk.patch(value); draw() }, "d-event"))
  }

  /** who the document talks about. only shown here, never put in a draft by itself */
  const peopleNote = (s) => {
    const people = peopleIn(s, doc)
    return people.length > 0 && el("div", { class: "people" }, el("span", { class: "label-text" }, "people in the document"),
      el("ul", {}, people.map((p) => el("li", {}, el("span", { class: "grow" }, el("b", {}, p.name), " ", el("span", { class: "faint" }, ROLES[p.role])), el("button", { class: "back", type: "button", "aria-label": `show ${p.name} in the document`, onclick: () => desk.showSource(p.piece) }, "source")))),
      el("p", { class: "hint" }, "private. only a challenge author you accept goes into the draft's details."))
  }

  function detailsTab() {
    const s = desk.section()
    const address = () => `drafts/${desk.eventOf(desk.section()).slug || "…"}/${desk.section().slug || slugOf(desk.section().title) || "…"}/`
    const path = el("p", { class: "path small" }, address())
    const pictures = picturesIn(s.text)
    const title = el("input", { value: s.title, onchange: (e) => desk.rename(e.target.value.trim()) })
    const slug = el("input", { value: s.slug, placeholder: slugOf(s.title), oninput: (e) => { desk.patch({ slug: e.target.value.trim() }); path.textContent = address() } })
    const { duplicates } = desk.found(s.id)
    const called = saidAbout(s, doc).filter((f) => f.field === "title").map((f) => String(f.value)).find((t) => slugOf(t) !== slugOf(s.title))
    return [
      el("button", { class: "btn small", type: "button", id: "open-setup", onclick: desk.openSetup }, "competition details, shared by all…"),
      field("title", "d-title", title, called && el("button", { class: "back", type: "button", onclick: () => desk.rename(called) }, `the document also says “${called}”. use that`)),
      eventField(s),
      field("address", "d-slug", slug, path),
      duplicates.length > 0 && el("div", { class: "field" }, el("span", { class: "label-text problem" }, "may already be a write-up"), duplicateList(desk, s, duplicates)),
      detail("category"),
      solveField(s),
      detail("solved"),
      detail("solvedTime"),
      detail("written"),
      detail("challengeAuthor"),
      detail("points"),
      detail("difficulty"),
      detail("tags"),
      detail("description"),
      peopleNote(s),
      field("cover image", "d-cover", el("select", { onchange: (e) => setMeta("cover", e.target.value) }, el("option", { value: "" }, "none"),
        [...new Set([...pictures.map((p) => p.name), ...(meta().cover ? [meta().cover.slice(9)] : [])])].map((name) =>
          el("option", { value: `./assets/${name}`, selected: meta().cover === `./assets/${name}`, disabled: isHeld(name, doc, desk.work) }, isHeld(name, doc, desk.work) ? `${name} (held back)` : name)))),
      field("cover alt text", "d-coverAlt", input("coverAlt")),
      el("p", { class: "hint" }, "leave empty what you do not know. the exact time stays private, and the publication date stays empty until you publish."),
    ]
  }

  async function batch() {
    const chosen = desk.work.sections.filter((s) => s.chosen)
    const value = { event: "", eventName: "", solved: "", written: "", category: "" }
    const replace = el("input", { type: "checkbox", id: "b-replace" })
    const days = ["solved", "written"].map((key) => {
      const { input: control, note } = dateInput("", (iso) => (value[key] = iso))
      return field(`${key} date`, `b-${key}`, control, note)
    })
    const ok = await dialog(`details for ${count(chosen.length, "section")}`, el("div", { class: "form" },
      el("p", { class: "hint" }, `for ${chosen.map((s) => s.title).join(", ")}. what you leave empty here stays as it is. for all of them, now and later, use “competition details” instead.`),
      el("div", { class: "field" }, el("label", { for: "b-event" }, "event"), eventPicker(desk, value, (v) => Object.assign(value, v), "b-event", "leave as it is")),
      days,
      field("category", "b-category", el("select", { onchange: (e) => (value.category = e.target.value) }, el("option", { value: "" }, "leave as it is"), Object.entries(CATEGORIES).map(([key, label]) => el("option", { value: key }, label)))),
      el("label", { class: "confirm" }, replace, "also replace what is already filled in")), [{ label: "fill in", value: true }])
    if (!ok) return
    const all = replace.checked
    let kept = 0
    const next = desk.work.sections.map((s) => {
      if (!s.chosen) return s
      const fresh = { ...s, meta: { ...s.meta } }
      if (value.event || value.eventName) {
        if (all || (!s.event && !s.eventName)) Object.assign(fresh, { event: value.event, eventName: value.eventName, solve: "" })
        else kept++
      }
      for (const key of ["solved", "written", "category"]) {
        if (!value[key]) continue
        if (all || blank(s.meta[key])) fresh.meta[key] = value[key]
        else if (s.meta[key] !== value[key]) kept++
      }
      return fresh
    })
    desk.restructure("the shared details", next)
    if (kept) desk.say(`${count(kept, "field")} already had something else and stayed as ${kept === 1 ? "it was" : "they were"}.`)
  }

  /* ---- pictures ---- */

  const infoOf = (name) => doc.pictures.find((p) => p.name === name)
  const decide = (name, use) => {
    const { work } = desk
    work.shown = use ? [...new Set([...work.shown, name])] : work.shown.filter((n) => n !== name)
    desk.picturesChanged()
  }

  const canCut = () => desk.canShowPages || Boolean(desk.reference)
  const putBack = (name) => {
    const { [name]: _, ...replaced } = desk.work.replaced
    desk.work.replaced = replaced
    desk.picturesChanged()
  }

  /** the picture on its own, as large as the window allows, or at its real size */
  function look(name, alt) {
    const held = isHeld(name, doc, desk.work)
    const info = infoOf(name)
    const image = desk.picture(name, "look", alt, { look: held })
    const frame = el("div", { class: "look-frame" }, image)
    const real = el("button", { class: "btn small", type: "button", "aria-pressed": "false", onclick: () => {
      const on = frame.classList.toggle("real")
      real.setAttribute("aria-pressed", String(on))
    } }, "real size")
    return dialog(name, el("div", { class: "form look-box" }, frame,
      el("div", { class: "mini-actions" }, real, info && el("span", { class: "hint" }, `${info.width} × ${info.height}`)),
      held && el("p", { class: "field-error" }, "this is the whole picture, without what covers it in the document. check every corner for names, tokens, flags and other people's things.")),
      [held ? { label: "i looked, use the original anyway", value: "use" } : { label: "close", value: null }]).then((answer) => answer === "use" && decide(name, true))
  }

  function pictureCard(s, p) {
    const info = infoOf(p.name)
    const held = isHeld(p.name, doc, desk.work)
    const own = desk.work.replaced[p.name]
    const allowed = info?.held && !held && !own
    const key = p.name.replace(/\W/g, "-")
    return el("li", { class: held ? "picture held" : "picture" },
      el("div", { class: "picture-top" },
        el("button", { class: held ? "thumb covered" : "thumb", type: "button", id: `look-${key}`, "aria-label": `look at ${p.name}`, onclick: () => look(p.name, p.alt) }, desk.picture(p.name)),
        el("div", { class: "grow" }, el("b", {}, p.name), el("span", { class: "faint" }, own ? "your own picture is used instead" : info ? [info.width && `${info.width} × ${info.height}`, info.how].filter(Boolean).join(" · ") : "not from this document"),
          info?.notes.filter(() => !info.held && !own).map((n) => el("span", { class: "faint" }, n.message)))),
      info?.missing && !own && el("div", { class: "decide" },
        el("p", {}, "the text points at ", el("code", {}, info.missing), ", and it did not come with the file."),
        el("div", { class: "mini-actions" },
          el("button", { class: "btn small lav", type: "button", id: `find-${key}`, onclick: () => chooseReplacement(desk, p.name) }, "choose the picture"),
          el("button", { class: "btn small", type: "button", onclick: () => remove(s, p.name) }, "leave it out"))),
      held && el("div", { class: "decide" },
        el("p", {}, "held back: something is drawn over this picture in the document, perhaps to hide a part of it. the picture itself may still show what is underneath, like a name, a token or a flag."),
        el("div", { class: "mini-actions" },
          canCut() && el("button", { class: "btn small lav", type: "button", onclick: () => cutFromPage(desk, p.name) }, "cut out what is visible"),
          el("button", { class: "btn small", type: "button", onclick: () => chooseReplacement(desk, p.name) }, "use another picture"),
          el("button", { class: "btn small", type: "button", onclick: () => look(p.name, p.alt) }, "look at the original…"),
          el("button", { class: "btn small", type: "button", onclick: () => remove(s, p.name) }, "leave it out")),
        el("p", { class: "hint" }, canCut() ? "until you decide, the draft gets a note in its place." : "until you decide, the draft gets a note in its place. with a pdf of the same document (“add a pdf”, on the left) you can also cut out just what is visible.")),
      allowed && el("p", { class: "hint" }, "you decided to use it. ", el("button", { class: "back", type: "button", onclick: () => decide(p.name, false) }, "hold it back again")),
      field("alt text (what it shows)", `alt-${key}`, el("input", { value: p.alt, onchange: (e) => desk.edit(setAlt(desk.section().text, p.name, e.target.value)) })),
      field("caption (optional)", `cap-${key}`, el("input", { value: captionOf(s.text, p.name), onchange: (e) => desk.edit(setCaption(desk.section().text, p.name, e.target.value)) })),
      el("div", { class: "mini-actions" },
        el("button", { class: "back", type: "button", onclick: () => desk.reveal(s.id, p.from) }, "show in the text"),
        !held && el("button", { class: "back", type: "button", onclick: () => remove(s, p.name) }, "leave it out"),
        !held && info && !(info.missing && !own) && el("button", { class: "back", type: "button", onclick: () => chooseReplacement(desk, p.name) }, "replace it"),
        own && el("button", { class: "back", type: "button", onclick: () => putBack(p.name) }, info?.held ? "remove mine, hold it back again" : "use the document's own again"),
        desk.work.sections.length > 1 && el("select", { class: "small", id: `move-${key}`, "aria-label": `move ${p.name} to another section`, onchange: (e) => {
          const target = desk.work.sections.find((x) => x.id === e.target.value)
          if (target) desk.restructure("moving the picture", reassignPicture(desk.work.sections, s.id, target.id, p.name))
          if (target) desk.say(`${p.name} is now at the end of “${target.title}”.`)
        } }, el("option", { value: "" }, "move to…"), desk.work.sections.filter((x) => x.id !== s.id).map((x) => el("option", { value: x.id }, x.title)))))
  }

  const remove = (s, name) => desk.restructure("leaving out the picture", desk.work.sections.map((x) => (x.id === s.id ? applyEdit(x, removePicture(x.text, name)) : x)))

  function picturesTab() {
    const s = desk.section()
    const own = picturesIn(s.text)
    // a picture that is now written as math is in the equations list, not missing
    const math = new Set(recoveredIn(s, doc.pieces).map((r) => r.original.picture))
    const out = leftOut(desk.work, s, doc).filter((name) => !math.has(name))
    return [
      el("p", { class: "hint" }, own.length ? "in the order they appear in the text. only these go into the draft." : "there are no pictures in this section."),
      el("ul", { class: "pictures" }, own.map((p) => pictureCard(s, p))),
      out.length > 0 && el("div", { class: "field" }, el("span", { class: "label-text" }, "left out"),
        el("ul", { class: "pictures" }, out.map((name) => el("li", { class: "picture out" }, el("div", { class: "picture-top" },
          el("button", { class: isHeld(name, doc, desk.work) ? "thumb covered" : "thumb", type: "button", "aria-label": `look at ${name}`, onclick: () => look(name, "") }, desk.picture(name)),
          el("div", { class: "grow" }, el("b", {}, name),
            el("button", { class: "back", type: "button", onclick: () => {
              const piece = doc.pieces.find((x) => x.pictures.includes(name))
              const alt = piece ? (picturesIn(piece.markdown).find((x) => x.name === name)?.alt ?? "") : ""
              desk.restructure("putting the picture back", desk.work.sections.map((x) => (x.id === s.id ? addPicture(x, name, alt, piece?.id) : x)))
            } }, "put it back"))))))),
    ]
  }

  /* ---- to check ---- */

  function warningRow(s, w) {
    const details = () => { desk.open(s.id); show("details"); (panel.querySelector(w.kind === "date" ? "#d-solved" : ".ask-field"))?.scrollIntoView({ block: "center" }) }
    const go = () => w.kind === "date" ? details() : (w.at !== undefined ? desk.reveal(s.id, w.at, w.piece) : desk.open(s.id, { page: w.page }))
    return el("li", { class: w.checked ? "check done" : "check" },
      el("div", { class: "grow" },
        el("button", { class: "section-name", type: "button", title: "go there", onclick: go }, KINDS[w.kind] ?? KINDS.text),
        el("span", { class: "faint" }, `${w.page ? `page ${w.page}: ` : ""}${w.message}`)),
      w.kind === "field" ? el("button", { class: "back", type: "button", onclick: details }, "decide")
        : w.kind === "decision" ? el("button", { class: "back", type: "button", onclick: () => { desk.open(s.id); show("pictures") } }, "decide")
        : el("button", { class: "back", type: "button", id: `ok-${s.id}-${w.key}`.replace(/\W+/g, "-").slice(0, 120), "aria-label": `${w.checked ? "not checked after all" : "i checked this"}: ${w.message}`, onclick: () => {
            const { work } = desk
            work.checked = w.checked ? work.checked.filter((k) => k !== w.key) : [...work.checked, w.key]
            desk.touched()
            desk.refresh()
          } }, w.checked ? "undo" : "ok"))
  }

  function checkTab() {
    const s = desk.section()
    const own = desk.warnings(s)
    const { errors } = s.chosen ? desk.state(s) : { errors: [] }
    const info = s.marks.flatMap((m) => (of.get(m.piece)?.notes ?? []).filter((n) => n.level === "info").map((n) => ({ ...n, piece: m.piece, at: m.at })))
    const others = desk.work.sections.filter((x) => x.chosen && x.id !== s.id).map((x) => [x, desk.warnings(x).filter((w) => !w.checked)]).filter(([, list]) => list.length)
    const sorted = [...own.filter((w) => !w.checked), ...own.filter((w) => w.checked)]
    return [
      errors.length > 0 && el("div", { class: "field" }, el("span", { class: "label-text problem" }, "has to be fixed first"), el("ul", { class: "checks" }, errors.map((e) => el("li", {}, el("button", { class: "section-name problem", type: "button", onclick: () => desk.goToField(s.id, /event/.test(e) ? "d-event" : /category/.test(e) ? "d-category" : /address|duplicate/.test(e) ? "d-slug" : "d-title") }, e))))),
      el("p", { class: "hint" }, own.length ? "where the conversion was not sure. click one to go there, press ok once it is right." : "nothing to check in this section. a quick read never hurts though."),
      el("ul", { class: "checks" }, sorted.map((w) => warningRow(s, w))),
      info.length > 0 && el("details", {}, el("summary", {}, `good to know · ${info.length}`), el("ul", { class: "checks" }, info.map((n) => el("li", {}, el("button", { class: "back", type: "button", onclick: () => desk.reveal(s.id, n.at, n.piece) }, n.message))))),
      ...others.map(([x, list]) => el("div", { class: "field" }, el("span", { class: "label-text" }, x.title), el("ul", { class: "checks" }, list.map((w) => warningRow(x, w))))),
    ]
  }

  return { node, draw, drawTabs, show, batch, get tab() { return tab }, busy: () => panel.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) }
}
