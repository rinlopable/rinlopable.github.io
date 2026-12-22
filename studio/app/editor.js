/*
  The write-up editor. The text is saved exactly as typed, a moment after you
  stop. Until the server has it, a copy stays in this browser, so a crash, a
  closed tab or an ended session loses nothing.
*/
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { search, searchKeymap } from "@codemirror/search"
import { Compartment, EditorState } from "@codemirror/state"
import { drawSelection, EditorView, highlightActiveLine, keymap } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import * as md from "./commands.js"
import { act, ago, api, art, confirmation, count, dialog, drawing, el, $, go, notice, remember, send, size } from "./ui.js"
import { dateInput, effectiveTheme, ogCard } from "./parts.js"
import { categoryPicker, slugOf } from "./writeups.js"

const SAVE_AFTER_MS = 1200
const RENDER_AFTER_MS = 350
const META = ["title", "category", "solved", "written", "challengeAuthor", "difficulty", "points", "tags", "description", "cover", "coverAlt"]

const highlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--lav)", fontWeight: "600" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--lav)" },
  { tag: tags.monospace, color: "var(--code)" },
  { tag: [tags.quote, tags.comment], color: "var(--soft)" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta, tags.labelName], color: "var(--faint)" },
  { tag: [tags.keyword, tags.tagName], color: "var(--lav)" },
  { tag: [tags.string, tags.number], color: "var(--code)" },
])

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--text)", fontSize: "14px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "PlexMono, monospace", lineHeight: "1.75", overflow: "auto" },
  ".cm-content": { maxWidth: "76ch", margin: "0 auto", padding: "24px 20px 45vh", caretColor: "var(--lav)" },
  ".cm-cursor": { borderLeftColor: "var(--lav)", borderLeftWidth: "2px" },
  ".cm-activeLine": { backgroundColor: "var(--line-soft)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--select)" },
  ".cm-panels": { backgroundColor: "var(--panel)", color: "var(--text)", borderColor: "var(--line)" },
  ".cm-textfield, .cm-button": { background: "var(--raise)", border: "1px solid var(--line)", color: "var(--text)" },
  ".cm-searchMatch": { backgroundColor: "var(--lav-bg)", outline: "1px solid var(--lav)" },
})

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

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
  let mode = prefs[modeKey] ?? (narrow ? "write" : "split")

  /* ---- editor ---- */

  const readOnly = new Compartment()
  const view = new EditorView({
    state: EditorState.create({
      doc: doc.body,
      extensions: [
        EditorView.cspNonce.of($('meta[name="csp-nonce"]').content),
        readOnly.of(EditorState.readOnly.of(false)),
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(highlight),
        theme,
        search({ top: true }),
        EditorView.contentAttributes.of({ "aria-label": "markdown source", spellcheck: "false" }),
        keymap.of([
          { key: "Mod-b", run: md.wrap("**") },
          { key: "Mod-i", run: md.wrap("*") },
          { key: "Mod-Shift-x", run: md.wrap("~~") },
          { key: "Mod-`", run: md.wrap("`", "`", "code") },
          { key: "Mod-k", run: md.link },
          { key: "Mod-Alt-m", run: md.wrap("$", "$", "x^2") },
          { key: "Mod-Alt-Shift-m", run: md.mathBlock },
          { key: "Mod-Alt-h", run: md.wrap(":spoiler[", "]") },
          ...[1, 2, 3, 4].map((n) => ({ key: `Mod-Alt-${n}`, run: md.prefix(() => `${"#".repeat(n)} `) })),
          ...searchKeymap,
          ...historyKeymap,
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) changed()
          if (update.selectionSet) rememberCursor()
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

  const STATUS = { saved: "saved", saving: "saving…", unsaved: "unsaved", error: "not saved", conflict: "conflict", locked: "locked" }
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
    saveTimer = setTimeout(save, SAVE_AFTER_MS)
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
        if (dirty()) saveTimer = setTimeout(save, SAVE_AFTER_MS)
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
    banner("locked", "your session ended. the text is still here and kept in this browser. press enter in the terminal and open the new link in this tab to carry on saving.")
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
    if (doc.status !== "published") return
    banner("published", working
      ? "published article: you are editing a working copy. the public file stays as it is until publishing."
      : "published article: your first change starts a working copy. the public file is not touched.")
    if (doc.outdated) banner("outdated", "the published file changed after this working copy was made.")
  }

  /* ---- images ---- */

  function takeImages(event, transfer, position) {
    const files = [...(transfer?.files ?? [])]
    if (!files.length) return false
    event.preventDefault()
    addImages(files, position)
    return true
  }

  async function addImages(files, position) {
    for (const file of files) {
      try {
        if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error(`${file.name} is not a png, jpg, gif or webp image`)
        if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is over 10 MB`)
        const url = await readAsDataUrl(file)
        const pasted = file.name === "image.png"
        const alt = el("input", { id: "img-alt", value: pasted ? "" : file.name.replace(/\.[^.]*$/, ""), autofocus: true })
        const caption = el("input", { id: "img-caption" })
        const ok = await dialog("insert image", el("div", { class: "form" },
          el("img", { class: "preview", src: url, alt: "" }),
          el("div", { class: "field" }, el("label", { for: "img-alt" }, "alt text (what the picture shows)"), alt),
          el("div", { class: "field" }, el("label", { for: "img-caption" }, "caption (optional)"), caption),
        ), [{ label: "insert", value: true }])
        if (!ok) continue
        const stamp = new Date().toISOString().slice(0, 19).replaceAll(/[-:T]/g, "")
        const { ref } = await send("/api/writeups/image", { id, name: pasted ? `screenshot-${stamp}.png` : file.name, data: url.slice(url.indexOf(",") + 1) })
        const words = caption.value.trim().replaceAll("*", "\\*")
        const snippet = `![${alt.value.trim().replaceAll(/[[\]\n]/g, "")}](${ref})${words ? `\n\n*${words}*` : ""}`
        if (position !== null && position !== undefined) view.dispatch({ selection: { anchor: position } })
        position = null
        md.block(view, snippet)
        await refreshImages()
      } catch (error) {
        banner("image", error.message, [["ok", async () => dismiss("image")]])
      }
    }
  }

  async function refreshImages() {
    images = (await api(`/api/writeups/doc?${query}`)).images
    drawInspector()
  }

  const picker = el("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple: true, hidden: true, onchange: (e) => {
    addImages([...e.target.files], null)
    e.target.value = ""
  } })

  /* ---- preview ---- */

  const frame = el("iframe", { sandbox: "allow-scripts", src: "/preview.html", title: "article preview" })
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
      frame.contentWindow.postMessage({ type: "show", html: result.html, images: fresh, theme: effectiveTheme(), blocks: keys }, "*")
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

  const field = (label, control, hint) => {
    const fieldId = `m-${slugOf(label)}`
    control.id = fieldId
    return el("div", { class: "field" }, el("label", { for: fieldId }, label), control, hint && el("p", { class: "hint" }, hint))
  }

  const input = (key, props = {}) => el("input", { value: meta[key] ?? "", oninput: (e) => setMeta(key, e.target.value), ...props })

  /** half-typed values are not applied; they say why instead */
  function checked(key, label, parse, props) {
    const error = el("p", { class: "field-error", role: "alert" })
    const control = el("input", { ...props, onchange: (e) => {
      const result = parse(e.target.value.trim(), e.target)
      error.textContent = result.error ?? ""
      if (!result.error) setMeta(key, result.value)
    } })
    const node = field(label, control)
    node.append(error)
    return node
  }

  const date = (key, label) => {
    const { input: control, note } = dateInput(meta[key] ?? "", (iso) => setMeta(key, iso))
    const node = field(label, control)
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
    if (doc.uid && !doc.uid.startsWith("solve:")) return el("p", { class: "hint" }, `linked by its own uid: ${doc.uid}`)
    const locked = doc.recordedSolve && !doc.uid
    return field("competition solve", el("select", { disabled: locked, onchange: (e) => { solve = e.target.value; changed() } },
      el("option", { value: "" }, "not linked"),
      here.map((s) => el("option", { value: s.uid, selected: s.uid === solve }, `${s.name} · ${s.category}${s.eventSlug === slug ? "" : ` · ${s.event}`}`))),
      locked ? "linked in your solve list. change it with bun run activity:ctfd" : "linked by the solve's stable id")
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
            await send("/api/writeups/image/remove", { id, name: image.name })
            await refreshImages()
          }) }, "remove"))
      })),
      el("button", { class: "btn", type: "button", onclick: () => picker.click() }, "add image"),
    )
  }

  function drawInspector() {
    const scroll = inspector.scrollTop
    inspector.replaceChildren(
      el("h2", {}, "details"),
      checked("title", "title", (value) => (value ? { value } : { error: "a title is needed" }), { value: meta.title ?? "" }),
      ...addressFields(),
      el("div", { class: "field" }, el("span", { class: "label-text" }, "category"), categoryPicker(meta.category, (v) => setMeta("category", v))),
      ...[solveField()].filter(Boolean),
      field("challenge author", input("challengeAuthor")),
      date("solved", "solved date"),
      date("written", "written date"),
      field("difficulty", input("difficulty", { placeholder: "easy, medium…" })),
      checked("points", "points", (value) => (value === "" || Number(value) >= 0 ? { value: value === "" ? "" : Number(value) } : { error: "a number, or empty" }), { inputmode: "numeric", value: meta.points ?? "" }),
      checked("tags", "tags", (value) => {
        const list = value.split(/[,\s]+/).filter(Boolean)
        return list.every((t) => /^[a-z0-9][a-z0-9.+_-]*$/.test(t)) ? { value: list } : { error: "lowercase letters, numbers and dashes" }
      }, { value: (meta.tags ?? []).join(", "), placeholder: "rsa, lattice" }),
      field("description", el("textarea", { rows: 3, value: meta.description ?? "", oninput: (e) => setMeta("description", e.target.value) })),
      field("cover image", el("select", { onchange: (e) => setMeta("cover", e.target.value) },
        el("option", { value: "" }, "none"), images.map((i) => el("option", { value: i.ref, selected: i.ref === meta.cover }, i.name)))),
      field("cover alt text", input("coverAlt")),
      imageList(),
      cardBox,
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

  const chip = el("span", { class: "status", "aria-live": "polite" })
  const words = el("span", { class: "faint words" })
  function updateCount() {
    const n = text().split(/\s+/).filter(Boolean).length
    words.textContent = `${count(n, "word")} · ${Math.max(1, Math.ceil(n / 200))} min`
  }

  const button = (label, title, onclick, props = {}) => {
    const keys = title.match(/\((ctrl\+[^,)]+)/)?.[1].split("+").map((k) => (k === "ctrl" ? "Control" : k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1))).join("+")
    return el("button", { class: "tool", type: "button", title, "aria-label": title, "aria-keyshortcuts": keys, onmousedown: (e) => e.preventDefault(), onclick, ...props }, label)
  }

  const run = (command) => () => command(view)

  async function askCode() {
    const language = el("input", { id: "code-lang", placeholder: "python", autofocus: true })
    const file = el("input", { id: "code-file", placeholder: "solve.py" })
    const ok = await dialog("code block", el("div", { class: "form" },
      el("div", { class: "field" }, el("label", { for: "code-lang" }, "language (optional)"), language),
      el("div", { class: "field" }, el("label", { for: "code-file" }, "filename (optional)"), file)), [{ label: "insert", value: true }])
    if (ok) md.codeBlock(view, language.value.trim(), file.value.trim())
  }

  const group = (...buttons) => el("span", { class: "tool-group" }, buttons)
  const toolbar = el("div", { class: "toolbar", role: "toolbar", "aria-label": "formatting" },
    group(...[1, 2, 3, 4].map((n) => button(`H${n}`, `heading ${n} (ctrl+alt+${n})`, run(md.prefix(() => `${"#".repeat(n)} `))))),
    group(
      button(el("b", {}, "B"), "bold (ctrl+b)", run(md.wrap("**"))),
      button(el("i", {}, "I"), "italic (ctrl+i)", run(md.wrap("*"))),
      button(el("s", {}, "S"), "strikethrough (ctrl+shift+x)", run(md.wrap("~~"))),
    ),
    group(button("`x`", "inline code (ctrl+`)", run(md.wrap("`", "`", "code"))), button("{ }", "code block", askCode)),
    group(button("$x$", "inline math (ctrl+alt+m)", run(md.wrap("$", "$", "x^2"))), button("$$", "display math (ctrl+alt+shift+m)", run(md.mathBlock))),
    group(button("spoiler", "inline spoiler (ctrl+alt+h)", run(md.wrap(":spoiler[", "]"))), button("▒▒", "spoiler block", run(md.spoilerBlock))),
    group(button("link", "link (ctrl+k)", run(md.link)), button("image", "image", () => picker.click())),
    group(
      button("❝", "blockquote", run(md.prefix(() => "> "))),
      button("1.", "numbered list", run(md.prefix((i) => `${i + 1}. `))),
      button("•", "bulleted list", run(md.prefix(() => "- "))),
      button("table", "table", run(md.table)),
      button("―", "divider", run(md.divider)),
    ),
    group(button("↶", "undo (ctrl+z)", run(md.history.undo)), button("↷", "redo (ctrl+y)", run(md.history.redo))),
  )

  const modeButtons = ["write", "split", "preview"].map((name) =>
    button(name, `${name} mode (ctrl+alt+${name[0]})`, () => setMode(name), { "data-mode": name }))
  const syncToggle = button("sync scroll", "preview follows the editor", () => {
    pref("sync", !prefs.sync)
    syncToggle.setAttribute("aria-pressed", String(prefs.sync))
    follow()
  }, { "aria-pressed": String(!!prefs.sync) })
  const deviceButtons = ["desktop", "mobile"].map((name) => button(name, `${name} width`, () => setDevice(name), { "data-device": name }))
  const toolbarToggle = button("Aa", "show or hide the formatting toolbar", () => {
    pref("toolbar", prefs.toolbar === false)
    applyPanels()
  })
  const inspectorToggle = button("details", "show or hide article details", () => {
    pref(inspectorKey, !prefs[inspectorKey])
    applyPanels()
  })
  const focusButton = button("focus", "focus mode (ctrl+shift+f, escape to leave)", () => focusMode(!document.documentElement.classList.contains("focus")))

  const source = el("div", { class: "pane pane-edit" }, view.dom)
  const preview = el("div", { class: "pane pane-preview" }, frame)
  const divider = el("div", { class: "divider", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": "resize editor and preview" })
  const body = el("div", { class: "editor-body" }, source, divider, preview, inspector)
  const editor = el("div", { class: "editor" },
    el("header", { class: "editor-top" },
      button("←", "back to writeups", () => go("#/writeups")),
      drawing("icon", art.icons[meta.category]),
      el("span", { class: "doc-title" }, meta.title),
      chip, words, el("span", { class: "spacer" }),
      group(...deviceButtons, syncToggle),
      group(...modeButtons),
      group(toolbarToggle, focusButton, inspectorToggle),
      el("button", { class: "tool", type: "button", title: "earlier versions", onclick: () => go(`#/history/${id}`) }, "history"),
      el("button", { class: "btn solid publish", type: "button", title: "check everything before it becomes public", onclick: () => go(`#/review/${id}`) },
        doc.status === "published" ? "review changes" : "review & publish"),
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
  view.focus()
  offerRecovery()

  return {
    locked,
    resume,
    check: () => check().catch(() => {}),
    theme: () => frame.contentWindow?.postMessage({ type: "theme", theme: effectiveTheme() }, "*"),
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
