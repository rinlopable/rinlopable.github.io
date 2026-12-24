/*
  What the media library and the write-up editor share: showing pictures, cropping
  and redacting them, the question before new ones are added, and the look at a change
  before it is saved. A picture you are still working on is only in studio's memory.
*/
import { modal } from "./save-preview.js"
import { api, count, el, notice, remember, send, sendFile, size } from "./ui.js"
import { prefs } from "./prefs.js"

const dataUrl = ({ mime, data }) => `data:${mime};base64,${data}`
export const fullPicture = async (path) => dataUrl(await api(`/api/media/image?path=${encodeURIComponent(path)}`))
export const heldPicture = async (key) => dataUrl(await api(`/api/media/held?key=${key}`))
export const holdFile = (path) => send("/api/media/hold-file", { path })
export const altText = (alt) => alt.trim().replace(/\s+/g, " ").replace(/[\\[\]*_`<>$|~&]/g, "\\$&")

const smalls = new Map()
/** a small picture, once it is on screen. by its contents, so a changed one is asked again */
export function thumb(file) {
  const box = el("span", { class: "shot" })
  const none = () => box.replaceChildren(el("span", { class: "faint" }, file.format))
  if (!file.editable) return none(), box
  const show = (src) => box.replaceChildren(el("img", { src, alt: "", draggable: "false" }))
  if (smalls.has(file.hash)) return show(smalls.get(file.hash)), box
  new IntersectionObserver((entries, watcher) => {
    if (!entries.some((e) => e.isIntersecting)) return
    watcher.disconnect()
    api(`/api/media/image?size=small&path=${encodeURIComponent(file.path)}`).then((r) => {
      if (smalls.size > 600) smalls.clear()
      smalls.set(file.hash, dataUrl(r))
      show(smalls.get(file.hash))
    }).catch(none)
  }, { rootMargin: "300px" }).observe(box)
  return box
}

/** a picture you can come closer to: buttons, + − 0 1, ctrl and the wheel, and dragging it around */
export function zoomable(content, width, height, { pan = true, label = "the picture" } = {}) {
  const frame = el("div", { class: pan ? "zoom-frame pan" : "zoom-frame", tabindex: "0", role: "group", "aria-label": `${label}. plus and minus zoom, zero fits it to the screen, one shows it at 100%, arrow keys move it` }, content)
  const says = el("span", { class: "zoom-says" })
  const fit = el("button", { class: "tool", type: "button", title: "fit to screen (0)", "aria-label": "fit to screen", "aria-keyshortcuts": "0", onclick: () => set(null) }, "fit")
  const actual = el("button", { class: "tool", type: "button", title: "actual size (1)", "aria-label": "100%, actual size", "aria-keyshortcuts": "1", onclick: () => set(1) }, "100%")
  let scale = null
  const fitted = () => Math.min(1, (frame.clientWidth - 2) / width, ((parseFloat(getComputedStyle(frame).maxHeight) || innerHeight) - 4) / height)
  function set(next, at) {
    const old = scale ?? fitted()
    const [wasLeft, wasTop] = [frame.scrollLeft, frame.scrollTop]
    scale = next === null ? null : Math.min(8, Math.max(0.05, next))
    // the bars of a big picture take room, and are gone once it fits
    if (scale === null) content.style.width = content.style.height = "1px"
    const now = scale ?? fitted()
    const [x, y] = at ?? [frame.clientWidth / 2, frame.clientHeight / 2]
    const [left, top] = [(wasLeft + x) / old, (wasTop + y) / old]
    content.style.width = `${Math.max(1, Math.round(width * now))}px`
    content.style.height = `${Math.max(1, Math.round(height * now))}px`
    frame.classList.toggle("near", now >= 2)
    frame.scrollTo(left * now - x, top * now - y)
    says.textContent = `${Math.round(now * 100)}%`
    fit.setAttribute("aria-pressed", String(scale === null))
    actual.setAttribute("aria-pressed", String(scale === 1))
  }
  const by = (factor, at) => set((scale ?? fitted()) * factor, at)
  frame.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    const r = frame.getBoundingClientRect()
    by(e.deltaY < 0 ? 1.2 : 1 / 1.2, [e.clientX - r.left, e.clientY - r.top])
  }, { passive: false })
  frame.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "+" || e.key === "=") by(1.25)
    else if (e.key === "-") by(0.8)
    else if (e.key === "0") set(null)
    else if (e.key === "1") set(1)
    else return
    e.preventDefault()
  })
  if (pan) {
    let from
    frame.addEventListener("pointerdown", (e) => { if (e.button === 0 && e.pointerType === "mouse") { from = [e.clientX + frame.scrollLeft, e.clientY + frame.scrollTop]; frame.setPointerCapture(e.pointerId) } })
    frame.addEventListener("pointermove", (e) => from && frame.scrollTo(from[0] - e.clientX, from[1] - e.clientY))
    for (const type of ["pointerup", "pointercancel"]) frame.addEventListener(type, () => (from = undefined))
    frame.addEventListener("dblclick", (e) => {
      const r = frame.getBoundingClientRect()
      set(scale === null ? Math.max(1, fitted() * 2) : null, [e.clientX - r.left, e.clientY - r.top])
    })
  }
  new ResizeObserver(() => { if (scale === null && frame.isConnected && frame.clientWidth) set(null) }).observe(frame)
  const tools = el("span", { class: "tool-group zoom-tools", role: "group", "aria-label": "zoom" },
    el("button", { class: "tool", type: "button", "aria-label": "smaller", onclick: () => by(0.8) }, "−"), says,
    el("button", { class: "tool", type: "button", "aria-label": "bigger", onclick: () => by(1.25) }, "+"), fit, actual)
  return { frame, tools }
}

const facts = (p) => `${p.width} × ${p.height} · ${p.format} · ${size(p.size)}`
const difference = (before, after) => {
  const less = Math.round((1 - after / before) * 100)
  return less > 0 ? `${less}% smaller` : less < 0 ? `${-less}% bigger` : "the same size"
}

/** two pictures over each other with a line to drag, or next to each other when their shape differs */
export function compare(before, after, [a, b]) {
  const words = el("p", { class: "soft compare-facts" }, el("span", {}, el("b", {}, "before"), ` ${facts(a)}`), el("span", {}, el("b", {}, "after"), ` ${facts(b)}, ${difference(a.size, b.size)}`))
  if (a.width !== b.width || a.height !== b.height) {
    return el("div", { class: "compare-pair" }, words, el("div", { class: "pair" }, [["before", before], ["after", after]].map(([name, src]) => el("figure", {}, el("img", { src, alt: name }), el("figcaption", { class: "hint" }, name)))))
  }
  const top = el("img", { src: after, alt: "after", draggable: "false" })
  const line = el("i", { "aria-hidden": "true" })
  const slide = el("input", { type: "range", min: "0", max: "100", value: "50", "aria-label": "how much of the picture before is shown", oninput: () => draw() })
  const draw = () => {
    top.style.clipPath = `inset(0 0 0 ${slide.value}%)`
    line.style.left = `${slide.value}%`
  }
  const both = el("div", { class: "both" }, el("img", { src: before, alt: "before", draggable: "false" }), top, line)
  const { frame, tools } = zoomable(both, a.width, a.height, { label: "before on the left, after on the right" })
  draw()
  return el("div", { class: "compare-pair" }, words, frame, el("div", { class: "slide" }, el("span", { class: "hint" }, "before"), slide, el("span", { class: "hint" }, "after"), tools))
}

/**
 * what comes out, and only that: someone may be looking at your screen. the original
 * is put on the page when you ask for it, and never before
 */
export function outcome(before, after, [a, b]) {
  const holder = el("div", { class: "form" })
  const plain = () => {
    const { frame, tools } = zoomable(el("img", { src: after, alt: "the result", draggable: "false" }), b.width, b.height, { label: "the result" })
    const ask = el("button", { class: "back", type: "button", onclick: async () => {
      ask.disabled = true
      try {
        holder.replaceChildren(compare(await before(), after, [a, b]), el("button", { class: "back", type: "button", onclick: plain }, "hide the original"))
        holder.querySelector("input, .back").focus()
      } catch (error) {
        ask.replaceWith(el("p", { class: "field-error" }, error.message))
      }
    } }, "compare with the original")
    holder.replaceChildren(el("div", { class: "compare-pair" },
      el("p", { class: "soft compare-facts" }, el("span", {}, el("b", {}, "the result"), ` ${facts(b)}, ${difference(a.size, b.size)}`)), frame,
      el("div", { class: "view-foot" }, el("span", { class: "grow" }, ask, b.redacted && el("span", { class: "hint" }, " · shows what you redacted")), tools)))
  }
  plain()
  return holder
}

/** what redacting cannot take back. `seen` is what the library knows about the file */
const tooLate = (seen) => ({
  now: ["this picture is public right now. redacting changes the next version, which is public only after you apply, commit and push it.", "the old one stays in git history, and maybe in caches and copies of others. if it shows a password, key or token, change that too."],
  maybe: ["this may have been public before. if it was, the old one is still in git history: change any password, key or token it shows."],
})[seen] ?? []

const FORMATS = [["", "keep its format"], ["webp", "webp, every pixel the same"], ["webp-small", "webp, much smaller. look at small text"]]

/**
 * crop, redact, take metadata out, another format. shows what comes out before you
 * say yes. resolves to the new picture in studio's memory, or null
 */
export async function editPicture(held, { label = "use this one", start = "redact", seen } = {}) {
  const src = await heldPicture(held.key)
  const image = el("img", { src, alt: "", draggable: "false" })
  let tool = held.animated ? "" : start
  let crop = null
  let blacks = []
  let result = null
  const sheet = el("div", { class: "draw-sheet" }, image)
  const { frame, tools } = zoomable(sheet, held.width, held.height, { pan: false })
  const list = el("p", { class: "hint", role: "status" })
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v))
  const whole = (r) => {
    const [x, y] = [clamp(Math.floor(r.x), 0, held.width - 1), clamp(Math.floor(r.y), 0, held.height - 1)]
    return { x, y, w: clamp(Math.ceil(r.x + r.w) - x, 1, held.width - x), h: clamp(Math.ceil(r.y + r.h) - y, 1, held.height - y) }
  }
  const place = (node, r) => Object.assign(node.style, { left: `${(r.x / held.width) * 100}%`, top: `${(r.y / held.height) * 100}%`, width: `${(r.w / held.width) * 100}%`, height: `${(r.h / held.height) * 100}%` })

  function boxNode(r, kind, n) {
    const node = el("div", { class: `box ${kind}`, tabindex: "0", role: "group", "aria-label": `${kind === "crop" ? "the part that stays" : `redacted part ${n + 1}`}. arrow keys move it, with shift they change its size, delete takes it away` })
    place(node, r)
    node.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (e.key === "Delete" || e.key === "Backspace") {
        if (kind === "crop") crop = null
        else blacks = blacks.filter((c) => c !== r)
        e.preventDefault()
        e.stopPropagation()
        draw()
        return frame.focus()
      }
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      const far = e.ctrlKey ? 1 : Math.max(2, Math.round(held.width / 100))
      if (e.shiftKey) Object.assign(r, { w: clamp(r.w + step[0] * far, 1, held.width - r.x), h: clamp(r.h + step[1] * far, 1, held.height - r.y) })
      else Object.assign(r, { x: clamp(r.x + step[0] * far, 0, held.width - r.w), y: clamp(r.y + step[1] * far, 0, held.height - r.h) })
      place(node, r)
      say()
    })
    return node
  }
  const say = () => (list.textContent = [blacks.length > 0 && `${count(blacks.length, "part")} redacted`, crop && `${crop.w} × ${crop.h} stays`].filter(Boolean).join(" · ") || "drag over the picture. nothing is saved yet.")
  function draw() {
    sheet.replaceChildren(image, ...blacks.map((r, n) => boxNode(r, "redact", n)), ...(crop ? [boxNode(crop, "crop")] : []))
    for (const b of pick.children) b.setAttribute("aria-pressed", String(b.dataset.tool === tool))
    say()
    late.hidden = !blacks.length
  }
  let from
  const at = (e) => {
    const r = sheet.getBoundingClientRect()
    return [clamp((e.clientX - r.left) / r.width, 0, 1) * held.width, clamp((e.clientY - r.top) / r.height, 0, 1) * held.height]
  }
  sheet.addEventListener("pointerdown", (e) => {
    if (!tool || e.button !== 0) return
    from = { at: at(e), node: el("div", { class: `box ${tool}` }) }
    sheet.append(from.node)
    sheet.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  sheet.addEventListener("pointermove", (e) => {
    if (!from) return
    const [x, y] = at(e)
    from.r = { x: Math.min(x, from.at[0]), y: Math.min(y, from.at[1]), w: Math.abs(x - from.at[0]), h: Math.abs(y - from.at[1]) }
    place(from.node, from.r)
  })
  for (const type of ["pointerup", "pointercancel"]) sheet.addEventListener(type, () => {
    const r = type === "pointerup" ? from?.r : undefined
    from = undefined
    // a click by accident is not a box
    if (r && r.w > 2 && r.h > 2) tool === "crop" ? (crop = whole(r)) : blacks.push(whole(r))
    draw()
  })
  const pick = el("span", { class: "tool-group", role: "group", "aria-label": "what dragging does" }, [["redact", "redact"], ["crop", "crop"]].map(([key, name]) =>
    el("button", { class: "tool", type: "button", "data-tool": key, disabled: held.animated, onclick: () => { tool = key; draw() } }, name)))
  const add = el("button", { class: "tool", type: "button", disabled: held.animated, onclick: () => {
    const r = whole({ x: held.width * 0.3, y: held.height * 0.4, w: held.width * 0.4, h: held.height * 0.2 })
    if (tool === "crop") crop = r
    else blacks.push(r)
    draw()
    ;[...sheet.querySelectorAll(tool === "crop" ? ".crop" : ".redact")].at(-1).focus()
  } }, "add a box")
  const undo = el("button", { class: "tool", type: "button", onclick: () => { blacks.length && tool !== "crop" ? blacks.pop() : (crop = null); draw() } }, "undo last")
  const clean = el("input", { type: "checkbox", checked: held.telling.length > 0 && start === "clean", disabled: !held.hidden.length })
  const format = el("select", { "aria-label": "format", disabled: held.animated }, FORMATS.map(([value, name]) => el("option", { value, selected: value === (start === "smaller" ? prefs.media.format || "webp" : "") }, name)))
  const late = el("ul", { class: "says warning" }, tooLate(seen).map((w) => el("li", {}, w)))
  const first = el("div", { class: "form" },
    el("div", { class: "draw-tools" }, pick, add, undo, el("span", { class: "grow" }), tools),
    frame, list, late,
    el("div", { class: "draw-more" },
      el("label", { class: "confirm" }, clean, held.hidden.length ? `take out ${held.hiddenWords.join(", ")}` : "no metadata in this one"), format),
    el("p", { class: "hint" }, held.animated ? "this one moves, so studio can only take its metadata out." : "what you redact is solid black in the new file, and what was under it is not in there any more. a file that is drawn again never carries metadata."))
  const content = el("div", {}, first)
  const button = () => content.closest("form").querySelector("button[type=submit]")
  draw()
  const done = await modal("change this picture", content, {
    wide: true, label: "see the result",
    run: async () => {
      if (result) return result
      if (!blacks.length && !crop && !clean.checked && !format.value) throw new Error("redact something, crop it, or choose what else to change.")
      const made = await send("/api/media/edit", { key: held.key, redact: blacks, ...(crop && { crop }), clean: clean.checked, ...(format.value && { format: format.value }) })
      const after = await heldPicture(made.key)
      result = made
      content.replaceChildren(el("div", { class: "form" }, outcome(async () => src, after, [held, made]),
        el("p", { class: "hint" }, made.exact ? "the pixels you did not touch are exactly as they were." : "this format changes pixels a little. look at small text at 100% first."),
        el("button", { class: "back", type: "button", onclick: () => { result = null; content.replaceChildren(first); button().textContent = "see the result"; draw() } }, "← change it again")))
      button().textContent = label
    },
  })
  return done
}

/* ---- a look before anything is saved ---- */

const listed = (title, items) => items.length > 0 && el("details", { open: items.length <= 8 }, el("summary", {}, `${title} · ${items.length}`), el("ul", { class: "changes" }, items.map((i) => el("li", {}, i))))
function planNode(p) {
  const says = (kind, items) => items.length > 0 && el("ul", { class: `says ${kind}` }, items.map((m) => el("li", {}, m)))
  const site = p.files.filter((f) => f.public)
  return el("div", { class: "save-preview" },
    says("error", p.errors), says("warning", p.warnings), says("info", p.infos),
    listed("pictures", p.pictures),
    listed("in the text", p.words.map((w) => `${w.title}, ${w.line ? `line ${w.line}` : "cover"}: ${w.before}  →  ${w.after}`)),
    el("p", { class: "where" }, el("b", {}, "on the website"), " ", site.length ? `only after you commit and push: ${site.map((f) => f.path).join(", ")}` : "nothing changes."))
}

const saveOp = async (op, token) => send("/api/media/save", { op, token: token ?? (await send("/api/media/plan", { op })).token, confirm: true })

/** shows what `op` does and saves it on your yes. resolves to the result, or null */
export async function reviewMedia(op, title, label, extra) {
  let planned = await send("/api/media/plan", { op })
  if (planned.empty && !planned.preview.errors.length) return notice("nothing to change."), null
  const holder = el("div", { class: "form" })
  const draw = () => {
    // "maybe used" is yours to decide, one look at a time
    const unsure = op.type === "remove" && (op.sure || planned.preview.errors.some((e) => e.includes("may be used after all")))
    holder.replaceChildren(...[extra, planNode(planned.preview), unsure && el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: op.sure === true, onchange: async (e) => {
      op.sure = e.target.checked
      planned = await send("/api/media/plan", { op })
      draw()
    } }), "i looked, nothing needs these pictures")].filter(Boolean))
  }
  draw()
  const hopeless = planned.preview.errors.some((e) => !e.includes("may be used after all"))
  return modal(title, holder, { wide: true, label: hopeless ? undefined : label, run: async () => {
    if (planned.preview.errors.length) throw new Error("look at the notes first.")
    return saveOp(op, planned.token)
  } })
}

/** without a question, for what is small, visible and can be undone */
export const saveMedia = (op) => saveOp(op)

export function mediaNotice(text, undo, after) {
  notice(text)
  if (undo) document.querySelector("#main .notice")?.append(" ", el("button", { class: "back", type: "button", onclick: () => undoMedia(undo, after) }, "undo"))
}
export async function undoMedia(id, after) {
  try {
    if (await reviewMedia({ type: "undo", id }, "go back to before this change?", "undo it")) {
      await after()
      notice("undone.")
    }
  } catch (error) {
    notice(error.message, true)
  }
}

/* ---- new pictures ---- */

const IMAGE_TYPES = "image/png,image/jpeg,image/gif,image/webp"
export const pictureFiles = (transfer) => [...(transfer?.files ?? [])].filter((f) => f.type.startsWith("image/"))
export const picturePicker = (take, multiple = true) => el("input", { type: "file", accept: IMAGE_TYPES, multiple, hidden: true, onchange: (e) => {
  const files = [...e.target.files]
  e.target.value = ""
  if (files.length) take(files)
} })
const slug = (text) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "")

/** what your settings do to a new picture. the original stays one press away */
async function prepared(held) {
  const { format, clean } = prefs.media
  const edit = (what) => send("/api/media/edit", { key: held.key, clean: true, ...what })
  if (format && !held.animated && held.format !== "webp") {
    const made = await edit({ format })
    if (made.size < held.size) return { held: made, original: held, did: `made ${format === "webp" ? "webp" : "a smaller webp"}, ${size(held.size)} → ${size(made.size)}` }
  }
  if (clean && held.telling.length) return { held: await edit({}), original: held, did: `took out ${held.telling.join(", ")}` }
  return { held }
}

/**
 * new pictures: their name, what they show, and whether something needs redacting.
 * `files` are files, or pictures studio holds already. with `docs` you choose the
 * write-up here. resolves to { doc, items: [{ ref, alt, caption }], undo }, or null
 */
export async function importPictures(files, { doc, docs, words = false, title = "add images", label = "add", before }) {
  const items = []
  const wrong = []
  for (const file of files) {
    try {
      const numbered = prefs.media.names === "writeup"
      const pasted = file.name === "image.png" && !numbered
      const held = file.key ? file : await sendFile("/api/media/hold", file)
      const ready = await prepared(held)
      items.push({ ...ready, name: pasted || numbered ? "" : held.name, pasted, numbered, touched: false, alt: "", caption: "", choice: undefined })
    } catch (error) {
      wrong.push(`${file.name}: ${error.message}`)
    }
  }
  if (!items.length) throw new Error(wrong.join("; "))
  const where = docs && el("select", { id: "img-doc", onchange: () => { doc = where.value; number(); check() } }, docs.map((d) => el("option", { value: d.id, selected: d.id === doc }, `${d.title} · ${d.group}${d.status === "published" ? " (published)" : ""}`)))
  if (where) doc = where.value
  const fallback = () => `${doc.split("/").at(-1)}-image`
  const op = () => ({ type: "add", doc, items: items.map((i) => ({ key: i.held.key, name: i.name || fallback(), use: i.choice ?? "same" })) })
  const number = () => items.forEach((item, n) => {
    if (!item.numbered || item.touched) return
    item.name = `${doc.split("/").at(-1)}-${n + 1}`
    if (item.field) item.field.value = item.name
  })
  number()
  const cards = el("div", { class: items.length === 1 ? "imports one" : "imports" })
  const notes = el("ul", { class: "says info" })
  let turn = 0
  let timer
  const later = () => { clearTimeout(timer); timer = setTimeout(check, 250) }

  /** asks studio what would happen, while you type. a suggested name moves out of the way by itself, yours does not */
  async function check() {
    clearTimeout(timer)
    const mine = ++turn
    let planned
    try {
      planned = await send("/api/media/plan", { op: op() })
    } catch (error) {
      if (mine === turn) notes.replaceChildren(el("li", {}, error.message))
      return
    }
    if (mine !== turn) return
    let again = false
    planned.preview.items.forEach((state, n) => {
      const item = items[n]
      if (state.state === "taken" && !item.touched) {
        item.name = item.field.value = state.free.replace(/\.[^.]*$/, "")
        again = true
      }
      item.field.disabled = state.state === "same"
      item.says.replaceChildren(...{
        new: () => [el("span", { class: "faint" }, state.name)],
        same: () => ["already here as ", el("b", {}, state.name), ", so that one is used. ", !item.same && el("button", { class: "back", type: "button", onclick: () => { item.choice = "again"; check() } }, "add it once more")].filter(Boolean),
        taken: () => [el("b", {}, state.name), " is another picture. ", el("button", { class: "back", type: "button", onclick: () => { item.name = item.field.value = state.free.replace(/\.[^.]*$/, ""); check() } }, `use ${state.free}`)],
        wrong: () => [state.why],
      }[state.state]())
      item.says.dataset.state = state.state
    })
    if (again) return check()
    notes.replaceChildren(...[...wrong, ...planned.preview.infos].map((m) => el("li", {}, m)))
  }

  async function redraw(item) {
    const src = await heldPicture(item.held.key)
    item.picture.src = src
    item.facts.textContent = facts(item.held)
    const heavy = prefs.media.large > 0 && item.held.size > prefs.media.large * 1000
    item.made.replaceChildren(...[
      item.original && el("span", {}, `${item.did}. `),
      item.original && el("button", { class: "back", type: "button", onclick: async () => { item.held = item.original; item.original = undefined; await redraw(item); check() } }, "use the original"),
      heavy && el("span", { class: "problem" }, `${item.original ? " " : ""}that is a big one: ${size(item.held.size)}. crop it, or choose a smaller format.`)].filter(Boolean))
    item.carries.replaceChildren(...(item.held.telling.length ? [el("span", {}, `it carries ${item.held.telling.join(", ")}. `), el("button", { class: "back", type: "button", onclick: async () => {
      item.held = { ...(await send("/api/media/edit", { key: item.held.key, clean: true })) }
      await redraw(item)
      check()
    } }, "take that out")] : []))
  }
  items.forEach((item, n) => {
    const id = (name) => `img-${name}${n ? `-${n + 1}` : ""}`
    const field = (name, words, input) => el("div", { class: "field" }, el("label", { for: id(name) }, words), input)
    item.picture = el("img", { class: "preview", alt: "" })
    item.facts = el("span", { class: "hint" })
    item.carries = el("p", { class: "carries" })
    item.made = el("p", { class: "hint made" })
    item.says = el("p", { class: "hint name-says", role: "status" })
    item.field = el("input", { id: id("name"), value: item.name, placeholder: "a-short-name", spellcheck: "false", autocomplete: "off", oninput: (e) => { item.touched = true; item.name = e.target.value.trim(); later() } })
    const alt = el("input", { id: id("alt"), autocomplete: "off", autofocus: words && n === 0, oninput: (e) => {
      item.alt = e.target.value
      // a pasted screenshot has no name of its own, so it takes the one you describe it with
      if (item.pasted && !item.touched) { item.name = item.field.value = slug(item.alt); later() }
    } })
    cards.append(el("article", { class: "import-card" },
      el("div", { class: "import-picture" }, item.picture, el("div", { class: "mini-actions" }, item.facts, el("button", { class: "back", type: "button", id: id("edit"), onclick: async () => {
        const next = await editPicture(item.held)
        if (!next) return
        item.held = next
        // your own version now, so there is nothing to go back to with one press
        item.original = undefined
        await redraw(item)
        check()
      } }, "crop or redact"))),
      el("div", { class: "form" }, item.carries, item.made,
        words && field("alt", "alt text (what the picture shows)", alt),
        field("name", "file name", item.field), item.says,
        words && field("caption", "caption (optional)", el("input", { id: id("caption"), autocomplete: "off", oninput: (e) => (item.caption = e.target.value) })))))
  })
  await Promise.all(items.map(redraw))
  await check()
  return modal(title, el("div", { class: "form" }, where && el("div", { class: "field" }, el("label", { for: "img-doc" }, "next to"), where), cards, notes), {
    wide: true, label,
    run: async () => {
      const silent = words && prefs.media.remindAlt ? items.filter((i) => !i.alt.trim() && !i.reminded) : []
      if (silent.length) {
        for (const i of silent) i.reminded = true
        throw new Error(`${silent.length === 1 ? "one picture has" : `${silent.length} pictures have`} no alt text yet. say what it shows, or press again to add it without.`)
      }
      await check()
      await before?.()
      const planned = await send("/api/media/plan", { op: op() })
      if (planned.preview.errors.length) throw new Error(planned.preview.errors.join(" "))
      const saved = await saveOp(op(), planned.token)
      return { doc, undo: saved.undo, items: saved.items.map((s, n) => ({ ref: s.ref, name: s.name, alt: items[n].alt, caption: items[n].caption })) }
    },
  })
}

/**
 * pasted and dropped pictures, straight in, with no question. your picture settings
 * still apply. named after the write-up and numbered: a name that is taken moves on,
 * and the very same picture is used again instead of being kept twice
 */
export async function addPictures(files, doc) {
  const stem = doc.split("/").at(-1).slice(0, 50)
  const items = []
  for (const [n, file] of files.entries()) {
    const { held } = await prepared(await sendFile("/api/media/hold", file))
    const op = { type: "add", doc, items: [{ key: held.key, name: `${stem}-${n + 1}`, use: "same" }] }
    let planned = await send("/api/media/plan", { op })
    const [state] = planned.preview.items
    if (state.state === "taken") {
      op.items[0].name = state.free.replace(/\.[^.]*$/, "")
      planned = await send("/api/media/plan", { op })
    }
    if (planned.preview.errors.length) throw new Error(planned.preview.errors.join(" "))
    if (planned.preview.items[0].state === "wrong") throw new Error(planned.preview.items[0].why)
    const saved = await saveOp(op, planned.token)
    items.push({ ref: saved.items[0].ref, name: saved.items[0].name, alt: "", caption: "" })
  }
  return items
}

/** what goes into the text for new pictures */
export const markdownFor = (items) => items.map(({ ref, alt, caption }) => `![${altText(alt)}](${ref})${caption.trim() ? `\n\n*${caption.trim().replaceAll("*", "\\*")}*` : ""}`).join("\n\n")
/** the write-up you had open last */
export const lastWriteup = (docs) => docs.find((d) => d.id === remember.get("studio-last", null))
