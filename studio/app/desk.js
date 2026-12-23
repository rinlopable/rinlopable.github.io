/*
  The desk: the original document, its text as Markdown, and what should become of
  each section. Every section keeps its own cursor, scroll position and undo steps.

  Everything is saved in .studio/import/ a moment after a change. If the page goes
  away before that, the last changes wait in this tab's sessionStorage and are put
  back when the import is opened again.
*/
import { invertedEffects } from "@codemirror/commands"
import { EditorState, StateEffect, StateField } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import * as md from "./commands.js"
import { createPanels, pagesText } from "./desk-panels.js"
import { reviewDrafts } from "./desk-review.js"
import { createViewer } from "./desk-viewer.js"
import { discardImport } from "./import.js"
import { previewTheme } from "./parts.js"
import { button, formattingToolbar, group, sourceEditing } from "./source.js"
import { act, api, confirmation, count, el, $, go, newLink, remember, send, sendFile } from "./ui.js"
import { overview } from "./desk-overview.js"
import { setupStep } from "./desk-setup.js"
import { cleanup } from "./desk-cleanup.js"
import { equationsDialog } from "./equations.js"
import { findEquations, recoveredIn, restoreEdit, toMath } from "../services/import/equations.ts"
import { dateWarnings, detailsOf, eventFor, fieldWarnings, valuesOf } from "../services/import/metadata.ts"
import { assemble, change, HELD_NOTE, isHeld, pagesOf, pieceAt, pieceMap, picturesIn, replacePictures, slugOf, warningsOf } from "../services/import/sections.ts"

const SAVE_AFTER_MS = 700
const RENDER_AFTER_MS = 350

/* where each piece of the document starts, kept with the text so that undo brings it back too */
const setMarks = StateEffect.define()
const marksField = StateField.define({
  create: () => [],
  update(marks, tr) {
    const kept = tr.effects.filter((e) => e.is(setMarks)).at(-1)
    if (kept) return kept.value
    return tr.docChanged ? marks.map((m) => ({ ...m, at: tr.changes.mapPos(m.at, -1) })) : marks
  },
})
const rememberMarks = invertedEffects.of((tr) => (tr.docChanged ? [setMarks.of(tr.startState.field(marksField))] : []))

/** the same choices, details and text? the server leaves out empty fields and orders the rest its own way */
const sameWork = (a, b) => {
  const plain = (w) => JSON.stringify([w.shown, w.checked, w.distinct, w.setup, Object.entries(w.replaced).sort(), Object.entries(w.defaults).filter(([, v]) => v).sort(), w.sections.map((s) => [s.id, s.title, s.chosen, s.slug, s.event, s.eventName, s.solve, s.record ?? "", s.to ?? "", s.sure ?? false, s.covered ?? "", s.text, Object.entries(s.meta).filter(([, v]) => v !== "" && v !== undefined).sort()])])
  return plain(a) === plain(b)
}

export async function openDesk(id) {
  const [data, center] = await Promise.all([api(`/api/import/open?id=${id}`), api("/api/import")])
  if (location.hash !== `#/import/${id}`) return null
  // half a batch comes first
  if (center.pending?.session === id) {
    go("#/import")
    return null
  }
  const { document: doc } = data
  const of = pieceMap(doc)
  const markdown = doc.kind === "markdown"
  const unsavedKey = `studio-import-unsaved:${id}`
  const placeKey = `studio-import-place:${id}`
  const tabStore = {
    get: (key) => { try { return JSON.parse(sessionStorage.getItem(key)) } catch { return null } },
    set: (key, value) => { try { sessionStorage.setItem(key, JSON.stringify(value)) } catch {} },
    drop: (key) => sessionStorage.removeItem(key),
  }

  let rev = data.session.rev
  let found = {}
  let status = "saved"
  let edits = 0
  let savedEdits = 0
  let saving = null
  let saveTimer
  let drawTimer
  let renderTimer
  let finished = false
  let destroyed = false
  /** what covers the desk: "setup", "overview", "cleanup", "review" or nothing */
  let cover = ""
  let reviewing = false
  let mode = "write"
  const undoSteps = []
  const states = new Map()
  const images = new Map()
  const controller = new AbortController()
  const listen = (target, type, handler, options) => target.addEventListener(type, handler, { ...options, signal: controller.signal })
  const prefs = remember.get("studio-desk", {})

  const desk = {
    id, doc, of,
    work: data.work,
    events: data.events,
    solves: data.solves,
    aliases: data.aliases,
    suggested: data.suggested,
    reference: data.session.reference,
    canShowPages: data.canShowPages,
    current: "",
    post: send,
    /** where you were, for after a refresh */
    place: tabStore.get(placeKey) ?? {},
    keep(change_) {
      Object.assign(desk.place, change_)
      tabStore.set(placeKey, desk.place)
    },
    pref(key, value) {
      if (value === undefined) return prefs[key]
      prefs[key] = value
      remember.set("studio-desk", prefs)
    },
    section: () => desk.work.sections.find((s) => s.id === desk.current),
    byId: (sectionId) => desk.work.sections.find((s) => s.id === sectionId),
    solveOf: (s) => (s.solve ? desk.solves.find((x) => x.uid === s.solve) : undefined),
    details: (s) => detailsOf(s, desk.work, doc, desk.solveOf(s)),
    eventOf: (s) => eventFor(s, desk.work, doc, desk.events, desk.solveOf(s)),
    /** what stops a draft, what is worth a look, and what is only good to know */
    state(s) {
      const errors = []
      const { slug } = desk.eventOf(s)
      if (!s.title.trim()) errors.push("needs a title")
      if (!slug) errors.push("needs an event")
      if (!desk.details(s).category.value) errors.push("needs a category")
      if (!s.text.trim()) errors.push("has no text")
      if (picturesIn(s.text).some((p) => !desk.work.replaced[p.name] && doc.pictures.some((x) => x.name === p.name && x.missing))) errors.push("misses a picture")
      const address = `${slug}/${s.slug || slugOf(s.title)}`
      if (slug && desk.work.sections.some((x) => x !== s && x.chosen && s.chosen && `${desk.eventOf(x).slug}/${x.slug || slugOf(x.title)}` === address)) errors.push("same address as another one")
      if (desk.found(s.id).duplicates.length) errors.push("may be a duplicate")
      const info = s.marks.reduce((n, m) => n + (of.get(m.piece)?.notes.filter((x) => x.level === "info").length ?? 0), 0)
      return { errors, open: desk.warnings(s).filter((w) => !w.checked).length, info }
    },
    showSource(piece) {
      closeCover()
      // a markdown file is its own source
      if (markdown) { setMode("write"); return showTab("text") }
      if (prefs.doc === false) { desk.pref("doc", true); layout() }
      showTab("document")
      viewer.goTo(piece)
    },
    openSetup: () => openCover("setup"),
    openOverview: () => openCover("overview"),
    openCleanup: () => openCover("cleanup"),
    found: (sectionId) => (found[sectionId] ??= { personal: [], duplicates: [] }),
    warnings(section) {
      const checked = new Set(desk.work.checked)
      const details = desk.details(section)
      return [...fieldWarnings(details), ...dateWarnings(section, desk.work, doc, details, desk.eventOf(section), desk.events), ...warningsOf(section, doc, desk.work, of), ...desk.found(section.id).personal].map((w) => ({ ...w, checked: checked.has(w.key) }))
    },
    cursor: () => view.state.selection.main.head,
    currentPiece: () => pieceAt(desk.section(), view.state.selection.main.head),

    /** a picture of the document, loaded once */
    picture(name, className = "", alt = "", { look } = {}) {
      if (doc.pictures.some((p) => p.name === name && p.missing) && !desk.work.replaced[name]) return el("span", { class: `${className} covered`, role: "img", "aria-label": `${name}, missing` }, "missing")
      // held back means nowhere: not blurred, not small, not in the page at all
      if (!look && isHeld(name, doc, desk.work)) return el("span", { class: `${className} covered`, role: "img", "aria-label": `${name}, held back` }, "held back")
      const node = el("img", { class: className, alt })
      const file = (!look && desk.work.replaced[name]) || name
      if (!images.has(file)) images.set(file, api(`/api/import/picture?id=${id}&name=${encodeURIComponent(file)}${doc.pictures.find((p) => p.name === file)?.held ? "&look=1" : ""}`).then((p) => `data:${p.mime};base64,${p.data}`))
      images.get(file).then((src) => (node.src = src)).catch(() => images.delete(file))
      return node
    },
    /** another picture in its place. `blob` was drawn by this browser, so it has no metadata */
    async replacePicture(name, blob) {
      const { name: own } = await sendFile(`/api/import/picture?id=${id}&name=${encodeURIComponent(name)}`, new File([blob], "picture.png"))
      desk.work.replaced = { ...desk.work.replaced, [name]: own }
      desk.picturesChanged()
    },
    /** after a decision about a picture: the document beside it follows */
    picturesChanged() {
      desk.touched()
      desk.refresh()
      viewer.redraw()
      sent = new Set()
      scheduleRender()
    },
    page: (n, width) => api(`/api/import/page?id=${id}&page=${n}&width=${width}`).then((p) => `data:${p.mime};base64,${p.data}`),

    say(text) {
      line.textContent = text
      clearTimeout(line.timer)
      line.timer = setTimeout(() => (line.textContent = ""), 9000)
    },

    /** something changed that has to be saved */
    touched() {
      edits++
      if (status !== "conflict" && status !== "locked") {
        setStatus("unsaved")
        clearTimeout(saveTimer)
        saveTimer = setTimeout(save, SAVE_AFTER_MS)
      }
      drawTop()
    },

    /** details of the open section. typing is not an undo step */
    patch(with_) {
      desk.work.sections = change(desk.work.sections, desk.current, with_)
      desk.touched()
      scheduleRender()
    },

    patchIn(sectionId, make) {
      desk.work.sections = desk.work.sections.map((s) => (s.id === sectionId ? make(s) : s))
      desk.touched()
      if (sectionId === desk.current) scheduleRender()
    },

    choose(ids, on) {
      desk.restructure(on ? "choosing" : "leaving out", desk.work.sections.map((s) => (ids.includes(s.id) && s.chosen !== on ? { ...s, chosen: on } : s)))
    },
    rename(title) {
      desk.restructure("the new title", change(desk.work.sections, desk.current, { title }))
    },

    /** one change to the text of the open section, that ctrl+z can take back */
    edit(change_) {
      if (change_) view.dispatch({ changes: change_ })
      desk.refresh()
    },

    /** a change to the sections themselves. the old list is the way back */
    restructure(label, next, open = desk.current) {
      keepPlace()
      const before = desk.work.sections
      undoSteps.push({ label, before, after: next, current: desk.current, states: new Map(states) })
      if (undoSteps.length > 50) undoSteps.shift()
      desk.work.sections = next
      settle(open)
    },

    undoLabel: () => undoSteps.at(-1)?.label,
    async undo() {
      const step = undoSteps.at(-1)
      if (!step) return
      keepPlace()
      const now = new Map(desk.work.sections.map((s) => [s.id, s]))
      const after = new Map(step.after.map((s) => [s.id, s]))
      const plain = (s) => s && JSON.stringify({ ...s, chosen: 0, marks: 0 })
      // sections this step did not touch keep whatever happened to them since
      const touched = step.after.filter((s) => !step.before.includes(s))
      const lost = touched.filter((s) => now.has(s.id) && plain(now.get(s.id)) !== plain(s))
      if (lost.length && !(await confirmation(`undo ${step.label}?`, `you changed ${lost.map((s) => `“${s.title}”`).join(" and ")} after that. those later changes are lost.`, "undo anyway"))) return
      undoSteps.pop()
      desk.work.sections = step.before.map((s) => {
        const current = now.get(s.id)
        if (after.get(s.id) === s) return current ?? s
        return step.label.startsWith("choosing") || step.label === "leaving out" || !current ? s : { ...s, chosen: current.chosen }
      })
      for (const [key, kept] of step.states) {
        const s = desk.work.sections.find((x) => x.id === key)
        if (s && kept.state.doc.toString() === s.text && !(states.get(key)?.state.doc.toString() === s.text)) states.set(key, kept)
      }
      settle(desk.work.sections.some((s) => s.id === desk.current) ? desk.current : step.current)
    },

    /** opens a section where you left it */
    open(sectionId, { page } = {}) {
      if (sectionId !== desk.current) {
        keepPlace()
        load(sectionId)
        desk.refresh()
      }
      if (typeof page === "number") viewer.goTo(doc.pieces.find((p) => p.page === page)?.id)
      else if (page) viewer.goTo(desk.section().heading?.piece ?? desk.section().marks[0]?.piece)
    },

    /** shows a place in the text, and the piece it came from */
    reveal(sectionId, at, piece) {
      desk.open(sectionId)
      if (mode !== "write") setMode("write")
      showTab("text")
      const anchor = Math.min(at, view.state.doc.length)
      view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) })
      view.focus()
      if (piece) viewer.goTo(piece)
    },
    revealPiece(sectionId, piece) {
      const s = desk.work.sections.find((x) => x.id === sectionId)
      const mark = s?.marks.find((m) => m.piece === piece)
      desk.reveal(sectionId, mark?.at ?? 0)
      viewer.mark()
    },
    goToField(sectionId, fieldId) {
      closeCover()
      desk.open(sectionId)
      openSide()
      panels.show("details")
      document.getElementById(fieldId)?.focus()
    },

    refresh() {
      drawTop()
      drawEquations()
      panels.draw()
      viewer.mark()
    },
    save,
    finish() {
      finished = true
      tabStore.drop(unsavedKey)
      tabStore.drop(placeKey)
    },
    closeReview: () => closeCover(),
  }

  /* ---- equations ---- */

  /** what became of every picture: formulas written from the document, and pictures still in the text */
  function equationRows() {
    const kept = new Set(desk.work.checked)
    return desk.work.sections.flatMap((s) => {
      const change_ = (make) => { desk.open(s.id); desk.edit(make(desk.section().text)) }
      const written = recoveredIn(s, doc.pieces).map((r) => ({
        picture: r.original.picture, tex: r.original.tex, display: r.original.display, state: "written",
        use: (tex, display) => change_((text) => toMath(text, r, tex, display)),
        keep: { label: "keep the image", run: () => { desk.work.checked = [...new Set([...desk.work.checked, `eq|${r.original.picture}`])]; change_(() => restoreEdit(r)) } },
      }))
      // a held picture is shown nowhere until you decide about it
      const still = findEquations(s.text).filter((e) => !isHeld(e.picture, doc, desk.work)).map((e) => {
        const key = `eq|${e.picture}`
        const state = e.status === "image" || kept.has(key) ? "image" : e.status === "review" ? "review" : "found"
        return {
          picture: e.picture, tex: e.tex, display: e.display, state, why: state === "review" ? e.why : undefined,
          use: (tex, display) => change_((text) => toMath(text, e, tex, display)),
          keep: state === "image" ? undefined : { label: "keep the image", run: () => { desk.work.checked = [...desk.work.checked, key]; desk.touched(); desk.refresh() } },
        }
      })
      return [...written, ...still]
    })
  }
  const openEquations = () => equationsDialog({
    title: "equations",
    note: "recovered from the latex that google docs kept with each picture. ctrl+z in the text takes a change back too.",
    rows: equationRows,
    picture: (name) => desk.picture(name, "", `${name}, as it was in the document`),
  })
  function drawEquations() {
    const rows = equationRows()
    const n = (state) => rows.filter((r) => r.state === state).length
    const [written, review, found, images] = ["written", "review", "found", "image"].map(n)
    if (!written && !review && !found) return dismiss("equations")
    const words = [written && `${count(written, "equation")} recovered`, found && `${count(found, "equation")} found`, review && `${review} ${review === 1 ? "needs" : "need"} review`, `${count(images, "regular image")} preserved`].filter(Boolean).join(" · ")
    if (banners.querySelector('[data-kind="equations"] .grow')?.textContent !== words) banner("equations", words, [["review equations", openEquations]])
  }

  /* ---- text ---- */

  const makeState = (s) => EditorState.create({
    doc: s.text,
    extensions: [
      marksField.init(() => s.marks),
      rememberMarks,
      sourceEditing(),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          desk.work.sections = change(desk.work.sections, desk.current, { text: update.state.doc.toString(), marks: update.state.field(marksField) })
          desk.touched()
          scheduleRender()
          clearTimeout(drawTimer)
          drawTimer = setTimeout(() => !destroyed && !panels.busy() && desk.refresh(), 400)
        } else if (update.selectionSet) {
          clearTimeout(drawTimer)
          drawTimer = setTimeout(() => !destroyed && viewer.mark(), 200)
        }
      }),
    ],
  })
  const view = new EditorView({ state: EditorState.create({ extensions: sourceEditing() }) })

  /** remembers the open section's cursor, scroll position and undo steps */
  function keepPlace() {
    if (!desk.current) return
    states.set(desk.current, { state: view.state, top: mode === "write" && !reviewing ? view.scrollDOM.scrollTop : keptTop })
  }
  function load(sectionId, place) {
    desk.current = sectionId
    const s = desk.section()
    const kept = states.get(sectionId)
    const fits = kept && kept.state.doc.toString() === s.text
    view.setState(fits ? kept.state : makeState(s))
    if (!fits && (kept || place)) view.dispatch({ selection: { anchor: Math.min(kept ? kept.state.selection.main.head : place.head, s.text.length) } })
    const top = kept?.top ?? place?.top ?? 0
    keptTop = top
    // twice: the first pass measures the lines, the second lands on the right one
    const settleScroll = () => { if (!destroyed && desk.current === sectionId) view.scrollDOM.scrollTop = top }
    requestAnimationFrame(() => { settleScroll(); requestAnimationFrame(settleScroll) })
    desk.keep({ current: sectionId })
    scheduleRender(true)
  }
  /** after the list changed: the open section may have other text, or be gone */
  function settle(open) {
    for (const key of states.keys()) if (!desk.work.sections.some((s) => s.id === key)) states.delete(key)
    const target = desk.work.sections.some((s) => s.id === open) ? open : desk.work.sections[0].id
    if (target !== desk.current || view.state.doc.toString() !== desk.section().text) load(target)
    desk.touched()
    desk.refresh()
  }

  let keptTop = 0
  async function startOver() {
    const s = desk.section()
    const pieces = [...new Set(s.marks.map((m) => m.piece))]
    if (desk.work.sections.some((x) => x.id !== s.id && x.marks.some((m) => pieces.includes(m.piece)))) {
      return desk.say("a part of this section was split off or moved, so its first version cannot be put back in one step. undo the split first.")
    }
    const fresh = assemble(pieces.flatMap((p) => of.get(p) ?? []))
    if (fresh.text === s.text) return desk.say(markdown ? "this is still exactly what your file says." : "this is still exactly what the converter made.")
    if (!(await confirmation("throw away your edits to this section?", `its text goes back to ${markdown ? "what your file says" : "what the converter made"}. title and details stay, and you can undo it.`, "throw them away"))) return
    desk.restructure("going back to the first version", change(desk.work.sections, s.id, fresh))
  }

  /* ---- saving ---- */

  const STATUS = { saved: "saved", saving: "saving…", unsaved: "unsaved", error: "not saved", conflict: "conflict", locked: "locked" }
  function setStatus(next, why = "") {
    status = next
    chip.textContent = STATUS[next]
    chip.dataset.status = next
    chip.title = why
  }
  const dirty = () => edits !== savedEdits
  const mirror = () => (dirty() && !finished ? tabStore.set(unsavedKey, { rev, work: desk.work }) : tabStore.drop(unsavedKey))

  /** true when everything is on disk */
  async function save() {
    clearTimeout(saveTimer)
    if (saving) await saving
    if (finished) return true
    if (status === "conflict" || status === "locked") return false
    if (!dirty()) return setStatus("saved"), true
    const sending = edits
    setStatus("saving")
    saving = send("/api/import/save", { id, rev, work: desk.work })
      .then((result) => {
        rev = result.rev
        savedEdits = sending
        setStatus(dirty() ? "unsaved" : "saved")
        mirror()
        dismiss("error")
        if (dirty()) saveTimer = setTimeout(save, SAVE_AFTER_MS)
        else inspectSoon()
        return true
      })
      .catch(async (error) => {
        mirror()
        if (error.status === 401) return locked(), false
        // a conflict, or studio is only busy publishing something
        const now = error.status === 409 && (await api(`/api/import/progress?id=${id}`).catch(() => null))
        if (now && now.rev !== rev) return conflict(), false
        setStatus("error", error.message)
        banner("error", `not saved yet: ${error.message}`, [["try again", save]])
        if (error.status === 409 || error.status === 0) saveTimer = setTimeout(save, 4000)
        return false
      })
    const ok = await saving
    saving = null
    return ok
  }

  async function inspectSoon() {
    const at = edits
    const fresh = await api(`/api/import/inspect?id=${id}`).catch(() => null)
    if (!fresh || destroyed || at !== edits) return
    const same = JSON.stringify(fresh) === JSON.stringify(found)
    found = fresh
    if (!same && !panels.busy()) desk.refresh()
  }

  const banners = el("div", { class: "editor-banners" })
  const dismiss = (kind) => banners.querySelector(`[data-kind="${kind}"]`)?.remove()
  function banner(kind, message, actions = []) {
    dismiss(kind)
    banners.append(el("div", { class: "banner", "data-kind": kind, role: kind === "equations" ? "status" : "alert" }, el("span", { class: "grow" }, message),
      actions.map(([label, run]) => el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", run) }, label))))
  }

  /** starts again from this work, with this version as its base */
  function replaceWork(work, base) {
    desk.work = work
    rev = base
    undoSteps.length = 0
    states.clear()
    found = {}
    load(work.sections.some((s) => s.id === desk.current) ? desk.current : work.sections[0].id)
    desk.refresh()
  }
  function conflict() {
    setStatus("conflict", "changed in another tab")
    banner("conflict", "this import changed in another tab. nothing was overwritten, and saving is paused.", [
      ["keep mine", async () => {
        if (!(await confirmation("replace the other version with this one?", "the choices and edits from the other tab are lost.", "keep mine"))) return
        rev = (await api(`/api/import/progress?id=${id}`)).rev
        dismiss("conflict")
        setStatus("unsaved")
        edits++
        await save()
      }],
      ["use the other one", async () => {
        if (!(await confirmation("use the other version?", "what you changed in this tab and is not saved is lost.", "use the other one"))) return
        const fresh = await api(`/api/import/open?id=${id}`)
        savedEdits = edits
        replaceWork(fresh.work, fresh.session.rev)
        dismiss("conflict")
        setStatus("saved")
        mirror()
      }],
    ])
  }
  function locked() {
    setStatus("locked", "the session ended")
    mirror()
    banner("locked", `your session ended. everything is still here. ${newLink()} to carry on.`)
  }

  /* ---- rendered preview ---- */

  const frame = el("iframe", { sandbox: "allow-scripts", allow: "clipboard-write", src: "/preview.html", title: "rendered preview" })
  let ready = false
  let sent = new Set()
  let turn = 0
  let toTop = false
  function scheduleRender(fresh) {
    if (fresh) toTop = true
    clearTimeout(renderTimer)
    renderTimer = setTimeout(render, RENDER_AFTER_MS)
  }
  async function render() {
    if (!ready || mode === "write" || destroyed) return
    const mine = ++turn
    const s = desk.section()
    try {
      const { cover, ...meta } = valuesOf(s, desk.details(s))
      const body = replacePictures(s.text, (all, name) => (isHeld(name, doc, desk.work) ? HELD_NOTE : all))
      const shown = cover && !isHeld(cover.slice(9), doc, desk.work) ? { cover } : {}
      const result = await send("/api/render", { body, meta: { ...meta, ...shown, title: s.title }, group: desk.eventOf(s).name || "no event yet", draft: true })
      const fresh = {}
      await Promise.all(result.assets.filter((ref) => !sent.has(ref) && doc.pictures.some((p) => `./assets/${p.name}` === ref)).map(async (ref) => {
        desk.picture(ref.slice(9))
        const src = await images.get(desk.work.replaced[ref.slice(9)] ?? ref.slice(9))?.catch(() => null)
        if (src) fresh[ref] = src
      }))
      if (mine !== turn || destroyed) return
      Object.keys(fresh).forEach((ref) => sent.add(ref))
      frame.contentWindow.postMessage({ type: "show", html: result.html, images: fresh, theme: previewTheme(), still: document.documentElement.dataset.motion === "reduce", blocks: md.blocks(view.state.doc).map((b) => b.key) }, "*")
      if (toTop) frame.contentWindow.postMessage({ type: "top" }, "*")
      toTop = false
      dismiss("preview")
    } catch (error) {
      if (error.status !== 401) banner("preview", `the preview could not be made: ${error.message}`)
    }
  }
  listen(window, "message", (event) => {
    if (event.source !== frame.contentWindow) return
    if (event.data?.type === "ready") {
      ready = true
      sent = new Set()
      render()
    }
    if (event.data?.type === "key" && event.data.key === "save") save()
  })

  /* ---- layout ---- */

  // markdown has no other document to show beside it: the text is the document
  const viewer = markdown ? { node: el("div"), draw() {}, redraw() {}, mark() {}, goTo() {}, destroy() {} } : createViewer(desk)
  const panels = createPanels(desk)
  const chip = el("span", { class: "status", "aria-live": "polite" })
  const line = el("span", { class: "desk-line", role: "status" })
  const heading = el("span", { class: "doc-title" })
  const where = el("span", { class: "faint desk-where" })
  const reviewButton = el("button", { class: "btn solid publish", type: "button", id: "desk-review", onclick: (e) => act(e.currentTarget, "", openReview) })
  const progress = el("button", { class: "progress-pill", type: "button", id: "desk-progress", "aria-live": "polite", onclick: () => desk.openOverview() })
  const setupButton = button("competition details", "what is the same for every challenge in this document", () => desk.openSetup())
  const modes = [["write", "markdown"], ["preview", "rendered"]].map(([name, label]) => button(label, `${label} (ctrl+alt+p switches)`, () => setMode(name), { "data-mode": name }))
  const docToggle = !markdown && button("document", "show or hide the original document", () => { desk.pref("doc", prefs.doc === false); layout() })
  const sideToggle = button("sections & details", "show or hide sections and details", () => { desk.pref("side", prefs.side === false); layout() })
  const narrowTabs = el("div", { class: "narrow-tabs", role: "group", "aria-label": "what to show" }, [!markdown && ["document", "document"], ["text", "text"], ["side", "sections & details"]].filter(Boolean).map(([name, label]) =>
    el("button", { class: "tool", type: "button", "data-tab": name, onclick: () => showTab(name) }, label)))

  const textPane = el("section", { class: "desk-text", "aria-label": "converted text" },
    el("div", { class: "doc-bar" }, heading, where, group(...modes), el("span", { class: "spacer" }),
      !markdown && button("find in document", "show where the cursor's text came from (ctrl+alt+o)", () => findSource(), { class: "tool find" }),
      button("equations", "compare equation pictures with their latex, or write latex for a picture", openEquations),
      button("start over", markdown ? "go back to the text of the file" : "go back to what the converter made", startOver)),
    formattingToolbar(() => view),
    el("div", { class: "pane pane-edit" }, view.dom),
    el("div", { class: "pane pane-preview" }, frame),
    line)
  const dividers = [["docWidth", "resize the document", 1], ["sideWidth", "resize sections and details", -1]].map(([key, label, sign]) => {
    const node = el("div", { class: "divider", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": label })
    const panelOf = () => (key === "docWidth" ? viewer.node : panels.node)
    const resize = (px) => {
      const limit = key === "docWidth" ? [240, body.clientWidth * 0.6] : [250, 460]
      const value = Math.round(Math.min(limit[1], Math.max(limit[0], px)))
      desk.pref(key, value)
      node.setAttribute("aria-valuenow", String(value))
      body.style.setProperty(`--${key}`, `${value}px`)
    }
    listen(node, "pointerdown", (e) => { node.setPointerCapture(e.pointerId); node.start = [e.clientX, panelOf().offsetWidth]; root.classList.add("dragging") })
    listen(node, "pointermove", (e) => node.start && resize(node.start[1] + sign * (e.clientX - node.start[0])))
    for (const type of ["pointerup", "pointercancel"]) listen(node, type, () => { node.start = null; root.classList.remove("dragging") })
    listen(node, "keydown", (e) => {
      const step = { ArrowLeft: -24, ArrowRight: 24 }[e.key]
      if (!step) return
      e.preventDefault()
      resize(panelOf().offsetWidth + sign * step)
    })
    listen(node, "dblclick", () => { desk.pref(key, 0); body.style.removeProperty(`--${key}`) })
    return node
  })
  const body = el("div", { class: "desk-body" }, !markdown && viewer.node, !markdown && dividers[0], textPane, dividers[1], panels.node)
  const reviewHost = el("div", { class: "desk-review", hidden: true })
  const facts = [doc.pages && count(doc.pages, "page"), "read on this computer"].filter(Boolean).join(" · ")
  const root = el("div", { class: "editor desk" },
    el("header", { class: "editor-top" },
      button("←", "back to import", () => (cover ? closeCover() : go("#/import"))),
      el("span", { class: "doc-title" }, data.session.name), chip, el("span", { class: "faint words" }, facts),
      el("span", { class: "spacer" }),
      progress,
      group(setupButton, docToggle, sideToggle),
      el("button", { class: "tool", type: "button", onclick: (e) => act(e.currentTarget, "", () => discardImport(id, data.session.name, () => { desk.finish(); go("#/import") })) }, "discard"),
      reviewButton),
    banners, narrowTabs, body, reviewHost)

  function drawTop() {
    const list = desk.work.sections.filter((s) => s.chosen)
    const chosen = list.length
    const states = list.map(desk.state)
    const blocked = states.filter((s) => s.errors.length).length
    const review = states.filter((s) => !s.errors.length && s.open).length
    const sum = (key) => states.reduce((n, s) => n + (key === "errors" ? s.errors.length : s[key]), 0)
    progress.hidden = !chosen
    const parts = [["", `${chosen} selected`], ["ready", `${chosen - blocked - review} ready`], review && ["open", `${review} ${review === 1 ? "needs" : "need"} review`], blocked && ["blocked", `${blocked} blocked`]].filter(Boolean)
    const words = parts.map(([, text]) => text).join(" · ")
    // only when it says something new, so a screen reader is not told the same thing again
    if (progress.dataset.words !== words) {
      progress.dataset.words = words
      progress.replaceChildren(...parts.map(([kind, text]) => el("span", { "data-kind": kind }, text)))
    }
    progress.title = `${count(sum("errors"), "thing")} to fix before drafts can be made, ${count(sum("open"), "thing")} worth a look, ${count(sum("info"), "note")} that only ${sum("info") === 1 ? "tells" : "tell"} you something. press for the details of all of them.`
    reviewButton.textContent = chosen ? `review ${count(chosen, "draft")}` : "choose a section"
    reviewButton.disabled = !chosen || cover === "review" || cover === "setup"
    const s = desk.section()
    heading.textContent = s.title || "no title yet"
    where.textContent = pagesText(pagesOf(s, of, doc))
  }
  function layout() {
    root.classList.toggle("no-doc", prefs.doc === false)
    root.classList.toggle("no-side", prefs.side === false)
    if (docToggle) docToggle.setAttribute("aria-pressed", String(prefs.doc !== false))
    sideToggle.setAttribute("aria-pressed", String(prefs.side !== false))
    for (const key of ["docWidth", "sideWidth"]) if (prefs[key]) body.style.setProperty(`--${key}`, `${prefs[key]}px`)
    view.requestMeasure()
  }
  const openSide = () => { desk.pref("side", true); layout(); showTab("side") }
  function showTab(name) {
    if (root.dataset.tab === "text" && name !== "text" && mode === "write") keptTop = view.scrollDOM.scrollTop
    root.dataset.tab = name
    narrowTabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === name)))
    view.requestMeasure()
  }
  function setMode(next) {
    if (mode === "write") keptTop = view.scrollDOM.scrollTop
    mode = next
    root.dataset.mode = next
    modes.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === next)))
    if (next === "write") requestAnimationFrame(() => { view.requestMeasure(); view.scrollDOM.scrollTop = keptTop })
    else render()
  }
  function findSource() {
    if (markdown) return
    const piece = desk.currentPiece()
    if (!piece) return
    if (prefs.doc === false) { desk.pref("doc", true); layout() }
    showTab("document")
    if (doc.pages === null && desk.reference) desk.say("a word file and its pdf are not linked page by page. choose “parts” to jump to the exact place.")
    viewer.goTo(piece)
  }

  /* ---- review ---- */

  async function openReview() {
    if (!(await save())) throw new Error("your last changes are not saved yet. try again in a moment")
    await openCover("review")
    await reviewDrafts(desk, reviewHost)
    // act() puts the button back the way it was, so it is set right after that
    queueMicrotask(() => setTimeout(drawTop))
  }
  async function openCover(what) {
    if (!cover) keepPlace()
    cover = what
    reviewing = true
    root.classList.add("in-review")
    body.hidden = narrowTabs.hidden = true
    reviewHost.hidden = false
    drawTop()
    if (what === "setup") setupStep(desk, reviewHost, { first: !desk.work.setup, done: closeCover })
    if (what === "overview") overview(desk, reviewHost, { close: closeCover, batch: panels.batch })
    if (what === "cleanup") cleanup(desk, reviewHost, { close: closeCover })
  }
  function closeCover() {
    if (!cover) return
    cover = ""
    reviewing = false
    root.classList.remove("in-review")
    reviewHost.hidden = true
    reviewHost.replaceChildren()
    body.hidden = narrowTabs.hidden = false
    const top = states.get(desk.current)?.top ?? 0
    requestAnimationFrame(() => { view.requestMeasure(); view.scrollDOM.scrollTop = top })
    desk.refresh()
    // the event or the details may have changed while the page behind was covered
    scheduleRender()
  }

  listen(window, "keydown", (event) => {
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.altKey && event.code === "KeyS") {
      event.preventDefault()
      return save()
    }
    if (cover || $("dialog[open]")) return
    if (mod && event.altKey && event.code === "KeyP") {
      event.preventDefault()
      return setMode(mode === "write" ? "preview" : "write")
    }
    if (mod && event.altKey && event.code === "KeyO") {
      event.preventDefault()
      findSource()
    }
  })
  // a refresh does not ask anything: what is not on disk yet is put back afterwards
  listen(window, "pagehide", () => {
    mirror()
    if (!finished) desk.keep({ head: view.state.selection.main.head, top: mode === "write" && !reviewing ? view.scrollDOM.scrollTop : keptTop })
  })
  listen(document, "visibilitychange", () => document.hidden && dirty() && (mirror(), save()))

  /* ---- start ---- */

  document.body.classList.add("editing")
  $("#main").replaceChildren(root)
  setStatus("saved")
  let kept = tabStore.get(unsavedKey)
  // often the last save did arrive, only its answer did not
  if (kept && sameWork(kept.work, desk.work)) {
    tabStore.drop(unsavedKey)
    kept = null
  }
  if (kept?.rev === rev) {
    desk.work = kept.work
    edits++
  }
  const first = desk.work.sections.find((s) => s.id === desk.place.current) ?? desk.work.sections.find((s) => s.chosen) ?? desk.work.sections.find((s) => s.looks === "section") ?? desk.work.sections[0]
  load(first.id, desk.place.current === first.id && desk.place.head !== undefined ? desk.place : undefined)
  showTab("side")
  // markdown opens as the page it would become
  setMode(markdown ? "preview" : "write")
  layout()
  viewer.draw()
  desk.refresh()
  viewer.goTo(first.heading?.piece ?? first.marks[0]?.piece)
  if (kept?.rev === rev) {
    desk.say("your last changes are back.")
    save()
  } else if (kept) {
    banner("recover", "there are changes from before that were not saved, and this import was changed since.", [
      ["use them", async () => {
        if (!(await confirmation("use those changes?", "they replace the version that is open now.", "use them"))) return
        replaceWork(kept.work, rev)
        dismiss("recover")
        desk.touched()
      }],
      ["forget them", async () => { tabStore.drop(unsavedKey); dismiss("recover") }],
    ])
  }
  if (!dirty()) inspectSoon()
  if (!desk.work.setup) openCover("setup")

  return {
    save: () => finished || !dirty() || save(),
    locked,
    async resume() {
      dismiss("locked")
      if (status === "locked") setStatus(dirty() ? "unsaved" : "saved")
      await save()
    },
    async check() {
      if (saving || finished || status === "conflict" || status === "locked") return
      const now = await api(`/api/import/progress?id=${id}`).catch(() => null)
      if (now && !saving && now.rev !== rev) conflict()
    },
    theme: () => frame.contentWindow?.postMessage({ type: "theme", theme: previewTheme(), still: document.documentElement.dataset.motion === "reduce" }, "*"),
    async leave() {
      if (finished || !dirty()) return true
      if (await save()) return true
      return confirmation("leave with unsaved changes?", "they stay in this tab until you close it.", "leave")
    },
    destroy() {
      destroyed = true
      for (const timer of [saveTimer, drawTimer, renderTimer, line.timer]) clearTimeout(timer)
      controller.abort()
      viewer.destroy()
      view.destroy()
    },
  }
}
