/*
  The write-up editor. The text is saved exactly as typed, a moment after you
  stop. Until the server has it, a copy stays in this browser, so a crash, a
  closed tab or an ended session loses nothing.
*/
import { Compartment, EditorState } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import * as md from "./commands.js"
import { button, formattingToolbar, group, sourceEditing } from "./source.js"
import { undo } from "@codemirror/commands"
import { findEquations, toMath } from "../services/import/equations.ts"
import { equationsDialog } from "./equations.js"
import { addPictures, importPictures, markdownFor, pictureFiles, picturePicker, reviewMedia } from "./media-tools.js"
import { tableCell } from "./context.js"
import { contextBar, lastLanguage } from "./context-bar.js"
import { choosePlace } from "./capture-place.js"
import { prefs as chosen } from "./prefs.js"
import { act, ago, api, art, confirmation, count, dialog, drawing, el, $, go, menu, newLink, notice, remember, send, size } from "./ui.js"
import { stateOf } from "./publishing.js"
import { dateInput, previewTheme, ogCard } from "./parts.js"
import { categoryPicker, slugOf } from "./writeups.js"

const RENDER_AFTER_MS = 350
const META = ["title", "category", "solved", "solvedTime", "written", "challengeAuthor", "difficulty", "points", "tags", "description", "cover", "coverAlt", "archive"]

const empty = (value) => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)
const sameValue = (a, b) => (empty(a) && empty(b)) || JSON.stringify(a) === JSON.stringify(b)
const metaChanges = (now, saved) =>
  Object.fromEntries(META.filter((key) => !sameValue(now[key], saved[key])).map((key) => [key, empty(now[key]) ? "" : now[key]]))

export async function openEditor(id) {
  const query = `id=${encodeURIComponent(id)}`
  const [doc, list] = await Promise.all([api(`/api/writeups/doc?${query}`), api("/api/writeups")])

  const unsavedKey = `studio-unsaved:${id}`
  const cursorKey = `studio-cursor:${id}`
  let hash = doc.hash
  let meta = { ...doc.meta }
  let solve = doc.solve ?? ""
  let saved = { body: doc.body, meta: { ...doc.meta }, solve }
  let working = doc.working
  let images = doc.images
  let status = "saved"
  let saving = null
  let addingImages = false
  let saveTimer
  let renderTimer
  let destroyed = false
  const controller = new AbortController()
  const listen = (target, type, handler, options) => target.addEventListener(type, handler, { ...options, signal: controller.signal })

  const prefs = remember.get("studio-editor", {})
  const pref = (key, value) => {
    prefs[key] = value
    remember.set("studio-editor", prefs)
  }
  // a phone-width window starts with just the words, and remembers its own choice
  const narrow = matchMedia("(max-width: 700px)").matches
  const modeKey = narrow ? "narrowMode" : "mode"
  // there the details cover the words, so they always start closed
  const inspectorKey = narrow ? "narrowInspector" : "inspector"
  if (narrow) prefs.narrowInspector = false
  let mode = (!narrow && chosen.editor.mode !== "last" && chosen.editor.mode) || (prefs[modeKey] ?? (narrow ? "write" : "split"))
  const saveAfter = chosen.editor.autosave * 1000

  /* ---- editor ---- */

  const readOnly = new Compartment()
  const view = new EditorView({
    state: EditorState.create({
      doc: doc.body,
      extensions: [
        readOnly.of(EditorState.readOnly.of(false)),
        // before the others: tab moves between cells only while the cursor is in a table
        keymap.of([{ key: "Tab", run: (v) => toCell(v, false), shift: (v) => toCell(v, true) }]),
        sourceEditing(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) changed()
          if (update.selectionSet) rememberCursor()
          if (update.selectionSet || update.docChanged) context?.update()
        }),
        EditorView.domEventHandlers({
          paste: (event) => takeImages(event, event.clipboardData, null),
          drop: (event, v) => takeImages(event, event.dataTransfer, v.posAtCoords({ x: event.clientX, y: event.clientY })),
        }),
      ],
    }),
  })
  const text = () => view.state.doc.toString()
  // what the editor holds is the baseline, so opening alone never counts as a change
  saved.body = text()

  function toCell(v, back) {
    if (v.state.readOnly) return false
    const next = tableCell(v.state.doc.toString(), v.state.selection.main.head, back)
    if (!next) return false
    v.dispatch({ changes: next.changes, selection: { anchor: next.anchor, head: next.head }, scrollIntoView: true, userEvent: "input" })
    return true
  }

  let context
  function replaceText(next) {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }
  const lockText = (on) => view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(on)) })

  let cursorTimer
  function rememberCursor() {
    clearTimeout(cursorTimer)
    cursorTimer = setTimeout(() => !destroyed && remember.set(cursorKey, { pos: view.state.selection.main.head }), 300)
  }

  /* ---- saving ---- */

  const dirty = () => text() !== saved.body || solve !== saved.solve || Object.keys(metaChanges(meta, saved.meta)).length > 0

  function mirror() {
    try {
      if (dirty()) remember.set(unsavedKey, { body: text(), meta, solve, base: hash, at: new Date().toISOString() })
      else remember.drop(unsavedKey)
    } catch {
      notice("this browser has no room for a safety copy. press ctrl+s often", true)
    }
  }

  const STATUS = { saved: "saved", saving: "saving…", unsaved: "unsaved changes", error: "not saved!", conflict: "not saving: conflict", locked: "kept in browser: locked" }
  function setStatus(next, why) {
    status = next
    chip.textContent = STATUS[next]
    chip.dataset.status = next
    chip.title = why ?? ""
  }

  function changed() {
    mirror()
    updateCount()
    scheduleRender()
    if (status === "conflict" || status === "locked") return
    setStatus(dirty() ? "unsaved" : "saved")
    clearTimeout(saveTimer)
    saveTimer = setTimeout(save, saveAfter)
  }

  /** true when everything is on disk */
  async function save(extra = {}) {
    clearTimeout(saveTimer)
    if (saving) await saving
    if (status === "conflict" || status === "locked") return false
    if (!dirty()) {
      setStatus("saved")
      mirror()
      return true
    }
    const sending = { body: text(), meta: { ...meta }, solve }
    const change = { id, hash, ...extra }
    if (sending.body !== saved.body) change.body = sending.body
    const fields = metaChanges(sending.meta, saved.meta)
    if (Object.keys(fields).length) change.meta = fields
    if (sending.solve !== saved.solve) change.solve = sending.solve

    setStatus("saving")
    saving = send("/api/writeups/save", change)
      .then((result) => {
        hash = result.hash
        saved = sending
        if (!working && doc.status === "published") {
          working = true
          drawBanners()
          drawInspector()
        }
        setStatus(dirty() ? "unsaved" : "saved")
        mirror()
        if (dirty()) saveTimer = setTimeout(save, saveAfter)
        return true
      })
      .catch((error) => {
        if (error.status === 409) conflict()
        else if (error.status === 401) locked()
        else {
          setStatus("error", error.message)
          banner("error", `not saved: ${error.message}`, [["try again", () => save()]])
        }
        return false
      })
    const ok = await saving
    saving = null
    if (ok) banners.querySelector('[data-kind="error"]')?.remove()
    return ok
  }

  /* ---- conflicts, recovery, session ---- */

  const banners = el("div", { class: "editor-banners" })
  function banner(kind, message, actions = []) {
    banners.querySelector(`[data-kind="${kind}"]`)?.remove()
    banners.append(
      el("div", { class: "banner", "data-kind": kind, role: "alert" }, el("span", { class: "grow" }, message),
        actions.map(([label, run]) => el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", run) }, label))),
    )
  }
  const dismiss = (kind) => banners.querySelector(`[data-kind="${kind}"]`)?.remove()

  function load(fresh) {
    hash = fresh.hash
    meta = { ...fresh.meta }
    solve = fresh.solve ?? ""
    images = fresh.images
    working = fresh.working
    saved = { body: fresh.body, meta: { ...fresh.meta }, solve }
    if (text() !== fresh.body) replaceText(fresh.body)
    saved.body = text()
    remember.drop(unsavedKey)
    setStatus("saved")
    drawInspector()
    updateCount()
    scheduleRender()
  }

  function conflict() {
    setStatus("conflict", "the file changed somewhere else")
    mirror()
    banner("conflict", "this file changed somewhere else. nothing was overwritten, and saving is paused.", [
      ["see their version", async () => {
        const theirs = await api(`/api/writeups/doc?${query}`)
        await dialog("the version on disk", el("pre", { class: "theirs", tabindex: "0" }, `${JSON.stringify(theirs.meta, null, 2)}\n\n${theirs.body}`), [{ label: "close", value: true }])
      }],
      ["keep mine", async () => {
        if (!(await confirmation("replace their version with yours?", "their version is kept in .studio/history.", "keep mine"))) return
        const theirs = await api(`/api/writeups/doc?${query}`)
        hash = theirs.hash
        saved = { body: theirs.body, meta: { ...theirs.meta }, solve: theirs.solve ?? "" }
        dismiss("conflict")
        setStatus("unsaved")
        await save({ keepVersion: true })
      }],
      ["use theirs", async () => {
        if (!(await confirmation("use their version?", "your unsaved text here is thrown away.", "use theirs"))) return
        load(await api(`/api/writeups/doc?${query}`))
        dismiss("conflict")
      }],
      ["save mine as a copy", async () => {
        const mine = { body: text(), meta: { ...meta } }
        const { id: copy } = await send("/api/writeups/duplicate", { id })
        const fresh = await api(`/api/writeups/doc?id=${encodeURIComponent(copy)}`)
        const fields = metaChanges({ ...mine.meta, title: `${mine.meta.title} (my copy)` }, fresh.meta)
        await send("/api/writeups/save", { id: copy, hash: fresh.hash, body: mine.body, meta: fields })
        remember.drop(unsavedKey)
        setStatus("saved")
        saved = { body: mine.body, meta: { ...mine.meta }, solve }
        meta = { ...mine.meta }
        go(`#/edit/${copy}`)
      }],
    ])
  }

  function locked() {
    setStatus("locked", "the session ended")
    mirror()
    banner("locked", `your session ended. the text is still here and kept in this browser. ${newLink()} to carry on saving.`)
  }

  async function resume() {
    dismiss("locked")
    if (status === "locked") setStatus(dirty() ? "unsaved" : "saved")
    await check()
    await save()
  }

  /** has the file changed under us? (on returning to the window) */
  async function check() {
    if (saving || status === "conflict" || status === "locked") return
    const current = await api(`/api/writeups/version?${query}`).catch(() => null)
    if (!current || current.hash === hash || saving) return
    if (dirty()) return conflict()
    load(await api(`/api/writeups/doc?${query}`))
    banner("reloaded", "updated with changes made outside studio.", [["ok", async () => dismiss("reloaded")]])
  }

  function offerRecovery() {
    const kept = remember.get(unsavedKey, null)
    if (!kept) return
    if (kept.body === saved.body && kept.solve === solve && !Object.keys(metaChanges(kept.meta, meta)).length) return remember.drop(unsavedKey)
    lockText(true)
    banner("recover", `there are unsaved changes from ${ago(kept.at)}${kept.base === hash ? "" : " (the file has changed since)"}.`, [
      ["restore them", async () => {
        dismiss("recover")
        lockText(false)
        meta = { ...kept.meta }
        solve = kept.solve
        drawInspector()
        replaceText(kept.body)
        // the file moved on: let you decide rather than overwrite it
        if (kept.base !== hash) conflict()
        else changed()
      }],
      ["discard", async () => {
        if (!(await confirmation("discard the unsaved changes?", "they cannot be brought back.", "discard"))) return
        remember.drop(unsavedKey)
        dismiss("recover")
        lockText(false)
      }],
    ])
  }

  function drawBanners() {
    dismiss("published")
    if (id.startsWith("captures/")) banner("place", "this capture has no event yet. it needs one before it can be published.", [["choose where it belongs", place]])
    if (doc.status !== "published") return
    banner("published", working
      ? "published article: you are editing a working copy. the public file stays as it is until publishing."
      : "published article: your first change starts a working copy. the public file is not touched.")
    if (doc.outdated) banner("outdated", "the published file changed after this working copy was made.")
  }

  /* ---- images ---- */

  function takeImages(event, transfer, position) {
    if (!transfer?.files?.length) return false
    event.preventDefault()
    const files = pictureFiles(transfer)
    if (files.length) (prefs.askPictures ? addImages : dropIn)(files, position)
    else banner("image", "only png, jpg, gif and webp images can go in here.", [["ok", async () => dismiss("image")]])
    return true
  }

  /** look at it, name it, cover what nobody should see. only then it becomes a file, and a line in your text */
  async function addImages(files, position) {
    if (addingImages) return
    addingImages = true
    try {
      const done = await importPictures(files, { doc: id, words: true, title: files.length > 1 ? "insert images" : "insert image", label: "insert",
        before: async () => { if (dirty() && !(await save())) throw new Error("your words are not saved yet. fix that first, then insert this") } })
      if (!done || destroyed) return
      if (position !== null && position !== undefined) view.dispatch({ selection: { anchor: Math.min(position, view.state.doc.length) } })
      md.block(view, markdownFor(done.items))
      await refreshImages()
    } catch (error) {
      if (!destroyed) banner("image", error.message, [["ok", async () => dismiss("image")]])
    } finally {
      addingImages = false
    }
  }

  /** pasted or dropped: straight into the text. alt and caption are written afterwards */
  let arriving = Promise.resolve()
  function dropIn(files, position) {
    // taken now: the clipboard is emptied as soon as the event is over
    const taken = [...files]
    arriving = arriving.then(() => putIn(taken, position))
  }
  async function putIn(files, position) {
    if (destroyed || view.state.readOnly) return
    // the dialog is open: what comes now would land behind it
    if (addingImages) return banner("image", "finish the picture you are adding, then paste this one again", [["ok", async () => dismiss("image")]])
    try {
      if (dirty() && !(await save())) throw new Error("your words are not saved yet. fix that first, then insert this")
      const added = await addPictures(files, id)
      if (destroyed) return
      dismiss("image")
      if (position !== null && position !== undefined) view.dispatch({ selection: { anchor: Math.min(position, view.state.doc.length) } })
      md.block(view, markdownFor(added))
      await refreshImages()
    } catch (error) {
      if (!destroyed) banner("image", error.message, [["ok", async () => dismiss("image")]])
    }
  }

  /** a capture without an event: it gets one here, pictures and all */
  async function place() {
    if (!(await save())) return
    try {
      const next = await choosePlace(id)
      if (next) go(`#/edit/${next}`)
    } catch (error) {
      banner("place", error.message, [["ok", async () => dismiss("place")]])
    }
  }

  /** where a picture can be cropped or covered before anyone else sees it */
  async function crop(ref) {
    if (!(await save())) return
    const mine = (await api("/api/media")).files.filter((f) => f.owner?.id === id && f.ref === ref).sort((a, b) => a.public - b.public)
    if (mine[0]) return go(`#/media/${encodeURIComponent(mine[0].path)}`)
    banner("image", `${ref} is not there. the text points at a picture that was moved or never added`, [["ok", async () => dismiss("image")]])
  }

  async function refreshImages() {
    images = (await api(`/api/writeups/doc?${query}`)).images
    drawInspector()
  }

  const picker = picturePicker((files) => addImages(files, null))

  /* ---- preview ---- */

  const frame = el("iframe", { sandbox: "allow-scripts", allow: "clipboard-write", src: "/preview.html", title: "article preview" })
  const assets = new Map()
  let sent = new Set()
  let ready = false
  let renderCount = 0

  function scheduleRender() {
    clearTimeout(renderTimer)
    renderTimer = setTimeout(render, RENDER_AFTER_MS)
  }

  async function render() {
    if (!ready || mode === "write" || destroyed) return
    const turn = ++renderCount
    try {
      const result = await send("/api/render", { body: text(), meta, group: doc.group.name, draft: doc.status === "draft" })
      await Promise.all(result.assets.filter((ref) => !assets.has(ref)).map(async (ref) => {
        const image = await api(`/api/writeups/asset?${query}&ref=${encodeURIComponent(ref)}`).catch(() => null)
        if (image) assets.set(ref, `data:${image.mime};base64,${image.data}`)
      }))
      if (turn !== renderCount || destroyed) return
      const fresh = Object.fromEntries(result.assets.filter((ref) => assets.has(ref) && !sent.has(ref)).map((ref) => [ref, assets.get(ref)]))
      Object.keys(fresh).forEach((ref) => sent.add(ref))
      const keys = md.blocks(view.state.doc).map((b) => b.key)
      frame.contentWindow.postMessage({ type: "show", html: result.html, images: fresh, theme: previewTheme(), still: document.documentElement.dataset.motion === "reduce", blocks: keys }, "*")
      dismiss("preview")
    } catch (error) {
      if (error.status !== 401) banner("preview", `the preview could not be made: ${error.message}`)
    }
  }

  let followFrame = 0
  function follow() {
    if (!prefs.sync || mode !== "split" || followFrame) return
    followFrame = requestAnimationFrame(() => {
      followFrame = 0
      const scroller = view.scrollDOM
      const top = scroller.scrollTop
      const at = (line) => view.lineBlockAt(view.state.doc.line(line).from).top
      const max = Math.max(1, scroller.scrollHeight - scroller.clientHeight)
      const found = md.blocks(view.state.doc)
      // the block at the top of the editor, and how far through it we are
      let low = 0
      let high = found.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (at(found[middle].line) <= top) low = middle
        else high = middle - 1
      }
      const start = found.length ? at(found[low].line) : 0
      const end = low + 1 < found.length ? at(found[low + 1].line) : scroller.scrollHeight
      const fraction = Math.min(1, Math.max(0, (top - start) / Math.max(1, end - start)))
      frame.contentWindow?.postMessage({ type: "follow", at: low + fraction, ratio: top / max }, "*")
    })
  }

  listen(window, "message", (event) => {
    if (event.source !== frame.contentWindow) return
    if (event.data?.type === "ready") {
      ready = true
      sent = new Set()
      render()
    }
    if (event.data?.type === "key") {
      if (event.data.key === "save") save()
      else focusMode(false)
    }
  })

  /* ---- inspector ---- */

  const inspector = el("aside", { class: "inspector", "aria-label": "article details" })

  function setMeta(key, value) {
    meta = { ...meta, [key]: value }
    changed()
    if (key === "title" || key === "category") drawCard()
  }

  const part = (title, ...children) => el("section", { class: "part-of-details" }, el("h3", {}, title), ...children)

  const field = (label, control, hint) => {
    const fieldId = `m-${slugOf(label)}`
    control.id = fieldId
    return el("div", { class: "field" }, el("label", { for: fieldId }, label), control, hint && el("p", { class: "hint" }, hint))
  }

  const input = (key, props = {}) => el("input", { value: meta[key] ?? "", oninput: (e) => setMeta(key, e.target.value), ...props })

  /** half-typed values are not applied; they say why instead */
  function checked(key, label, parse, props, hint) {
    const error = el("p", { class: "field-error", role: "alert" })
    const control = el("input", { ...props, onchange: (e) => {
      const result = parse(e.target.value.trim(), e.target)
      error.textContent = result.error ?? ""
      if (!result.error) setMeta(key, result.value)
    } })
    const node = field(label, control, hint)
    node.append(error)
    return node
  }

  const date = (key, label, hint) => {
    const { input: control, note } = dateInput(meta[key] ?? "", (iso) => setMeta(key, iso))
    const node = field(label, control, hint)
    node.append(note)
    return node
  }

  const card = ogCard()
  let cardTimer
  const cardBox = el("details", { class: "card-box", ontoggle: () => drawCard() }, el("summary", {}, "social card"), card.node)
  /** only its own words redraw it, never the article text */
  function drawCard() {
    clearTimeout(cardTimer)
    if (!cardBox.open) return
    cardTimer = setTimeout(() => !destroyed && card.update({ title: meta.title, category: meta.category, event: doc.group.name }), 500)
  }

  function solveField() {
    const slug = doc.group.slug
    const free = list.solves.filter((s) => s.uid === solve || !s.writeup || s.writeup === id)
    // a folder named differently from the competition still gets to choose
    const same = free.filter((s) => s.uid === solve || s.eventSlug === slug)
    const here = list.solves.some((s) => s.eventSlug === slug) || doc.group.kind !== "competition" ? same : free
    if (!here.length) return null
    if (doc.uid?.startsWith("practice:")) return null
    if (doc.uid && !doc.uid.startsWith("solve:")) return el("p", { class: "hint" }, `linked by its own uid: ${doc.uid}`)
    const locked = doc.recordedSolve && !doc.uid
    return field("competition solve", el("select", { disabled: locked, onchange: (e) => { solve = e.target.value; changed() } },
      el("option", { value: "" }, "not linked"),
      here.map((s) => el("option", { value: s.uid, selected: s.uid === solve }, `${s.name} · ${s.category}${s.eventSlug === slug ? "" : ` · ${s.event}`}`))),
      locked ? "linked in your solve list. change it on the competitions page" : "linked by the solve's stable id")
  }

  /** which solve this is about, and whether you solved it after its event */
  function recordFields() {
    if (meta.category === "notes") return []
    // said once, where the choice is made
    // a published article changes together with its records, so it has a way of its own
    const move = doc.status === "published" && !doc.working && !doc.uid?.startsWith("practice:") && el("button", { class: "btn", type: "button", id: "reclassify", onclick: (e) => act(e.target, "", async () => {
      const { reclassifyForm } = await import("./record.js")
      if (!(await reclassifyForm(id))) return
      const fresh = await api(`/api/writeups/doc?${query}`)
      doc.uid = fresh.uid
      load(fresh)
      drawInspector()
    }) }, "make it archived practice")
    return [
      move,
      !doc.uid && !solve && el("p", { class: "hint" }, "linking says which solve this is about, so it is counted once."),
      el("div", { class: "field" },
        el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "meta-archive", checked: Boolean(meta.archive), onchange: (e) => setMeta("archive", e.target.checked) }), "from the ctf archive"),
        el("p", { class: "hint" }, "you solved it after the event. it then never counts as playing it.")),
      doc.uid?.startsWith("practice:") ? el("p", { class: "hint" }, "linked to a solve in your practice list.")
        : !doc.uid && !solve && el("button", { class: "btn", type: "button", id: "link-record", onclick: (e) => act(e.target, "", async () => {
            if (!(await save())) throw new Error("save first, then link")
            const { linkPanel } = await import("./record.js")
            if (!(await linkPanel(id))) return
            const fresh = await api(`/api/writeups/doc?${query}`)
            doc.uid = fresh.uid
            load(fresh)
            drawInspector()
          }) }, "link or record a solve"),
    ].filter(Boolean)
  }

  function addressFields() {
    if (doc.status !== "draft" || !doc.path.startsWith("drafts/")) {
      return [el("p", { class: "hint" }, `${doc.group.name} / ${doc.slug} — change a published address under “review changes”.`)]
    }
    const slug = el("input", { value: doc.slug })
    const event = el("select", {}, list.events.map((e) => el("option", { value: e.slug, selected: e.slug === doc.group.slug }, e.name)),
      !list.events.some((e) => e.slug === doc.group.slug) && el("option", { value: doc.group.slug, selected: true }, doc.group.name))
    return [
      field("event", event),
      field("slug", slug),
      el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "moving…", async () => {
        if (!(await save())) throw new Error("save first, then move")
        const { id: next } = await send("/api/writeups/move", { id, event: event.value, slug: slug.value.trim(), hash })
        if (next === id) return
        remember.drop(cursorKey)
        remember.set("studio-last", next)
        go(`#/edit/${next}`)
      }) }, "apply new address"),
    ]
  }

  function imageList() {
    return el("div", { class: "field" },
      el("span", { class: "label-text" }, `images · ${images.length}`),
      el("ul", { class: "images" }, images.map((image) => {
        const thumb = el("img", { alt: "" })
        api(`/api/writeups/asset?${query}&ref=${encodeURIComponent(image.ref)}`).then((a) => (thumb.src = `data:${a.mime};base64,${a.data}`)).catch(() => {})
        const used = text().includes(image.ref.slice(2)) || meta.cover === image.ref
        return el("li", {}, thumb, el("span", { class: "grow" }, image.name, el("br"), el("span", { class: "faint" }, `${size(image.size)} · ${used ? "used" : "not used"}`)),
          el("button", { class: "back", type: "button", onclick: () => md.block(view, `![${image.name.replace(/\.[^.]*$/, "")}](${image.ref})`) }, "insert"),
          !used && el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", async () => {
            if (!(await save())) throw new Error("save first, then remove")
            // what waits in the working copy comes first, as everywhere
            const mine = (await api("/api/media")).files.filter((f) => f.owner?.id === id && f.ref === image.ref).sort((a, b) => a.public - b.public)
            if (mine[0] && await reviewMedia({ type: "remove", paths: [mine[0].path] }, `delete ${image.name}?`, "delete")) await refreshImages()
          }) }, "remove"))
      })),
      el("button", { class: "btn", type: "button", onclick: () => picker.click() }, "add image"),
      el("a", { class: "back", href: "#/media" }, "media library"),
    )
  }

  function drawInspector() {
    const scroll = inspector.scrollTop
    inspector.replaceChildren(
      el("h2", {}, "details"),
      part("needed to publish",
        checked("title", "title", (value) => (value ? { value } : { error: "a title is needed" }), { value: meta.title ?? "" }, "the heading, and the name in lists."),
        el("div", { class: "field" }, el("span", { class: "label-text" }, "category"), categoryPicker(meta.category, (v) => setMeta("category", v)), el("p", { class: "hint" }, "picks its icon and where it is counted."))),
      part("event and address", ...addressFields()),
      meta.category !== "notes" && part("solve", ...[solveField()].filter(Boolean), ...recordFields()),
      part("optional, shown on the website",
        field("description", el("textarea", { rows: 3, value: meta.description ?? "", oninput: (e) => setMeta("description", e.target.value) }), "a line or two for link previews, lists and rss."),
        date("solved", "solved date", "puts it on your activity calendar. leave empty if you don't know."),
        date("written", "written date", "shown on the article. counts nothing."),
        field("challenge author", input("challengeAuthor")),
        field("difficulty", input("difficulty", { placeholder: "easy, medium…" })),
        checked("points", "points", (value) => (value === "" || Number(value) >= 0 ? { value: value === "" ? "" : Number(value) } : { error: "a number, or empty" }), { inputmode: "numeric", value: meta.points ?? "" }),
        checked("tags", "tags", (value) => {
          const list = value.split(/[,\s]+/).filter(Boolean)
          return list.every((t) => /^[a-z0-9][a-z0-9.+_-]*$/.test(t)) ? { value: list } : { error: "lowercase letters, numbers and dashes" }
        }, { value: (meta.tags ?? []).join(", "), placeholder: "rsa, lattice" }, "each one gets a page listing its write-ups.")),
      part("pictures",
        imageList(),
        field("cover image", el("select", { onchange: (e) => setMeta("cover", e.target.value) },
          el("option", { value: "" }, "none"), images.map((i) => el("option", { value: i.ref, selected: i.ref === meta.cover }, i.name))), "the picture on top of the article."),
        field("cover alt text", input("coverAlt"), "what the cover shows, for screen readers."),
        cardBox),
      part("private, never published",
        checked("solvedTime", "solved time, private", (value) => {
          const m = value.match(/^(\d{1,2})[:.](\d\d)$/)
          return !value ? { value: "" } : m && m[1] < 24 && m[2] < 60 ? { value: `${m[1].padStart(2, "0")}:${m[2]}` } : { error: "like 14:05, or empty" }
        }, { value: meta.solvedTime ?? "", placeholder: "14:05" })),
      doc.status === "published" && el("p", { class: "hint" }, "unpublish takes it off the website and keeps your text as a draft. it needs a push to show."),
      el("div", { class: "inspector-actions" },
        el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "copying…", async () => {
          if (!(await save())) throw new Error("save first, then duplicate")
          go(`#/edit/${(await send("/api/writeups/duplicate", { id })).id}`)
        }) }, "duplicate"),
        ((doc.status === "draft" && doc.path.startsWith("drafts/")) || working) &&
          el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
            const published = doc.status === "published"
            const sure = await confirmation(published ? "discard the working copy?" : `delete “${meta.title}”?`,
              published ? "the published article stays as it is. a backup is made first." : "it goes to the trash, where you can bring it back. a backup is made first.",
              published ? "discard" : "delete")
            if (!sure) return
            await save()
            await send("/api/writeups/delete", { id, confirm: true })
            remember.drop(unsavedKey)
            saved = { body: text(), meta: { ...meta }, solve }
            go("#/writeups")
          }) }, doc.status === "published" ? "discard changes" : "delete draft"),
        doc.status === "published" && doc.path.length > 0 &&
          el("button", { class: "btn", type: "button", onclick: () => go(`#/unpublish/${id}`) }, "unpublish"),
      ),
    )
    inspector.scrollTop = scroll
  }

  /* ---- layout ---- */

  // no question first: the language is changed in the strip at the foot of the text
  const toolbar = formattingToolbar(() => view, () => picker.click(), () => openEquations(), () => md.codeBlock(view, lastLanguage()))

  // nothing here changes until a button in the list is pressed
  function openEquations() {
    const kept = new Set()
    equationsDialog({
      title: "equations in this draft",
      note: "nothing changes until you accept it. ctrl+z takes it back, and the picture file stays where it is.",
      undo: () => undo(view),
      rows: () => findEquations(view.state.doc.toString()).map((e) => ({
        picture: e.picture, tex: e.tex, display: e.display,
        state: e.status === "image" || kept.has(e.original) ? "image" : e.status === "review" ? "review" : "found",
        why: e.why,
        use: (tex, display) => view.dispatch({ changes: toMath(view.state.doc.toString(), e, tex, display) }),
        keep: e.status === "image" || kept.has(e.original) ? undefined : { label: "keep the image", run: () => kept.add(e.original) },
      })),
      picture: (name) => {
        const image = el("img", { alt: `${name}, as it is now` })
        api(`/api/writeups/asset?${query}&ref=${encodeURIComponent(`./assets/${name}`)}`).then((a) => (image.src = `data:${a.mime};base64,${a.data}`)).catch(() => image.replaceWith("this picture could not be read"))
        return image
      },
    })
  }

  // where the article is, said under the same words as the publishing page
  const where = el("a", { class: "pill where", href: "#/publishing", title: "open publishing" }, doc.status === "published" ? "published here" : "private draft")
  api("/api/publishing").then((found) => {
    const stands = found.articles.find((a) => a.id === id)
    if (!stands) return
    const [text, tone] = stateOf(stands)
    where.textContent = text
    where.className = `pill where state-${tone}`
  }).catch(() => {})
  const chip = el("span", { class: "status", "aria-live": "polite" })
  const words = el("span", { class: "faint words" })
  function updateCount() {
    const n = text().split(/\s+/).filter(Boolean).length
    words.textContent = `${count(n, "word")} · ${Math.max(1, Math.ceil(n / 200))} min`
  }

  const modeButtons = ["write", "split", "preview"].map((name) =>
    button(name, `${name} mode (ctrl+alt+${name[0]})`, () => setMode(name), { "data-mode": name }))
  const syncToggle = button("sync scroll", "preview follows the editor", () => {
    pref("sync", !prefs.sync)
    syncToggle.setAttribute("aria-pressed", String(prefs.sync))
    follow()
  }, { "aria-pressed": String(!!prefs.sync) })
  const deviceButtons = ["desktop", "mobile"].map((name) => button(name, `${name} width`, () => setDevice(name), { "data-device": name }))
  // auto is studio's own theme; light and dark only change the preview
  const themes = ["", "light", "dark"]
  const themeLabel = () => `theme: ${prefs.previewTheme || "auto"}`
  const themeToggle = button(themeLabel(), "preview theme: follow studio, light or dark", () => {
    pref("previewTheme", themes[(themes.indexOf(prefs.previewTheme || "") + 1) % themes.length])
    themeToggle.textContent = themeLabel()
    frame.contentWindow?.postMessage({ type: "theme", theme: previewTheme() }, "*")
  }, { "data-preview-theme": "" })
  const toolbarToggle = button("formatting bar", "show or hide the formatting toolbar", () => {
    pref("toolbar", prefs.toolbar === false)
    applyPanels()
  })
  const inspectorToggle = button("details", "show or hide article details", () => {
    pref(inspectorKey, !prefs[inspectorKey])
    applyPanels()
  })
  const focusButton = button("focus", "focus mode (ctrl+shift+f, escape to leave)", () => focusMode(!document.documentElement.classList.contains("focus")))

  const askToggle = button("ask before pictures", "name and check pasted or dropped pictures before they go in", () => {
    pref("askPictures", !prefs.askPictures)
    askToggle.setAttribute("aria-pressed", String(!!prefs.askPictures))
  }, { "aria-pressed": String(!!prefs.askPictures) })
  context = contextBar(view, { crop })
  const source = el("div", { class: "pane pane-edit" }, view.dom, context.node)
  const preview = el("div", { class: "pane pane-preview" }, frame)
  const divider = el("div", { class: "divider", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": "resize editor and preview" })
  const body = el("div", { class: "editor-body" }, source, divider, preview, inspector)
  const editor = el("div", { class: "editor" },
    el("header", { class: "editor-top" },
      button("←", "back to writeups", () => go("#/writeups")),
      drawing("icon", art.icons[meta.category]),
      el("span", { class: "doc-title" }, meta.title),
      where,
      chip, words, el("span", { class: "spacer" }),
      group(...modeButtons),
      menu("view", [...deviceButtons, themeToggle, syncToggle, toolbarToggle, askToggle], "view"),
      el("span", { class: "tool-group leave" }, focusButton, inspectorToggle),
      el("button", { class: "tool", type: "button", title: "earlier versions", onclick: () => go(`#/history/${id}`) }, "history"),
      el("button", { class: "btn solid publish", type: "button", title: "check everything before it becomes public", onclick: () => go(`#/review/${id}`) },
        "review", el("span", { class: "wide-only" }, doc.status === "published" ? " changes" : " & publish")),
    ),
    toolbar, banners, body, picker,
  )

  function setSplit(percent) {
    const value = Math.round(Math.min(75, Math.max(25, percent)))
    // the inspector takes its width first; the split divides what is left
    body.style.setProperty("--split", prefs[inspectorKey] ? `calc((100% - 300px) * ${value / 100})` : `${value}%`)
    divider.setAttribute("aria-valuenow", String(value))
    pref("split", value)
  }
  listen(divider, "pointerdown", (event) => {
    divider.setPointerCapture(event.pointerId)
    editor.classList.add("dragging")
  })
  listen(divider, "pointermove", (event) => {
    if (!editor.classList.contains("dragging")) return
    const left = source.getBoundingClientRect().left
    const width = body.clientWidth - (prefs[inspectorKey] ? inspector.offsetWidth : 0)
    setSplit(((event.clientX - left) / width) * 100)
  })
  listen(divider, "pointerup", () => editor.classList.remove("dragging"))
  listen(divider, "keydown", (event) => {
    const step = { ArrowLeft: -5, ArrowRight: 5 }[event.key]
    if (step) {
      event.preventDefault()
      setSplit((prefs.split ?? 50) + step)
    }
  })

  let kept = 0
  function setMode(next) {
    // hiding the editor would lose its place
    if (mode !== "preview") kept = view.scrollDOM.scrollTop
    mode = next
    pref(modeKey, next)
    editor.dataset.mode = next
    modeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === next)))
    view.requestMeasure()
    if (next !== "preview") requestAnimationFrame(() => (view.scrollDOM.scrollTop = kept))
    scheduleRender()
  }
  function setDevice(name) {
    preview.dataset.device = name
    deviceButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.device === name)))
  }
  function applyPanels() {
    editor.classList.toggle("no-toolbar", prefs.toolbar === false)
    editor.classList.toggle("with-inspector", !!prefs[inspectorKey])
    toolbarToggle.setAttribute("aria-pressed", String(prefs.toolbar !== false))
    inspectorToggle.setAttribute("aria-pressed", String(!!prefs[inspectorKey]))
    setSplit(prefs.split ?? 50)
    view.requestMeasure()
  }
  function focusMode(on) {
    document.documentElement.classList.toggle("focus", on)
    focusButton.setAttribute("aria-pressed", String(on))
    if (on && mode !== "write") setMode("write")
    if (on) view.focus()
    view.requestMeasure()
  }

  listen(view.scrollDOM, "scroll", follow)
  listen(window, "keydown", (event) => {
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.altKey && event.code === "KeyS") {
      event.preventDefault()
      return save()
    }
    const wanted = mod && event.altKey && { KeyW: "write", KeyS: "split", KeyP: "preview" }[event.code]
    if (wanted) {
      event.preventDefault()
      return setMode(wanted)
    }
    if (mod && event.shiftKey && event.code === "KeyF") {
      event.preventDefault()
      return focusButton.click()
    }
    if (event.key === "Escape" && !event.defaultPrevented && !$("dialog[open]")) focusMode(false)
  })
  listen(window, "beforeunload", (event) => {
    if (dirty()) event.preventDefault()
  })
  // leaving the tab is a good moment to save
  listen(document, "visibilitychange", () => document.hidden && save())

  /* ---- start ---- */

  document.body.classList.add("editing")
  $("#main").replaceChildren(editor)
  remember.set("studio-last", id)
  setStatus("saved")
  updateCount()
  drawInspector()
  drawBanners()
  setMode(mode)
  setDevice("desktop")
  applyPanels()
  setSplit(prefs.split ?? 50)
  const jump = remember.get("studio-jump", null)
  remember.drop("studio-jump")
  const cursor = jump?.id === id
    ? { pos: view.state.doc.line(Math.min(jump.line, view.state.doc.lines)).from }
    : remember.get(cursorKey, null)
  // a line from the review is in the text, so the text has to be on screen
  if (jump?.id === id && mode === "preview") setMode(narrow ? "write" : "split")
  if (cursor) {
    const anchor = Math.min(cursor.pos, view.state.doc.length)
    view.dispatch({ selection: { anchor } })
    // after setMode has put its own scroll position back
    requestAnimationFrame(() => destroyed || view.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: "center" }) }))
  }
  if (chosen.editor.focus && jump?.id !== id) focusMode(true)
  view.focus()
  offerRecovery()
  // chosen in the media library, for here
  const insert = remember.get("studio-insert", null)
  remember.drop("studio-insert")
  if (insert?.id === id) md.block(view, insert.text)

  return {
    save,
    locked,
    resume,
    check: () => check().catch(() => {}),
    theme: () => frame.contentWindow?.postMessage({ type: "theme", theme: previewTheme(), still: document.documentElement.dataset.motion === "reduce" }, "*"),
    async leave() {
      if (!dirty()) return true
      if (status !== "conflict" && status !== "locked" && (await save())) return true
      return confirmation("leave with unsaved changes?", "they stay in this browser, and studio will offer them when you come back.", "leave")
    },
    destroy() {
      destroyed = true
      clearTimeout(saveTimer)
      clearTimeout(renderTimer)
      clearTimeout(cursorTimer)
      clearTimeout(cardTimer)
      controller.abort()
      view.destroy()
    },
  }
}
