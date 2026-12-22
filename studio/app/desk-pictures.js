/*
  Another picture in place of one from the document: a file of yours, or a piece
  cut out of the page as it looks. Both are drawn again by this browser first, so
  only pixels go on: no metadata, and nothing that was underneath.
*/
import { dialog, el } from "./ui.js"
import { button, group } from "./source.js"

const MAX_SIDE = 6000

async function redraw(bitmap, [x, y, w, h] = [0, 0, bitmap.width, bitmap.height]) {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
  const canvas = el("canvas", { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) })
  canvas.getContext("2d").drawImage(bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"))
  if (!blob) throw new Error("this browser could not draw the picture")
  return blob
}

/** resolves once a file was chosen and put in its place */
export function chooseReplacement(desk, name) {
  const picker = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: async () => {
    const [file] = picker.files
    if (!file) return
    try {
      const bitmap = await createImageBitmap(file)
      await desk.replacePicture(name, await redraw(bitmap))
      desk.say(`your picture is used in place of ${name}.`)
    } catch (error) {
      desk.say(error.status ? error.message : "this file is not a picture studio can use. png, jpg and webp work.")
    }
  } })
  picker.click()
}

/** a rectangle on a page of the pdf: exactly what a reader of it sees, cover included */
export async function cutFromPage(desk, name) {
  const total = desk.reference?.pages ?? desk.doc.pages ?? 1
  const piece = desk.doc.pieces.find((p) => p.pictures.includes(name))
  let page = Math.min(total, Math.max(1, desk.doc.pages ? (piece?.page ?? 1) : 1))
  let rect = { x: 0.15, y: 0.2, w: 0.7, h: 0.3 }
  const image = el("img", { alt: "", draggable: "false" })
  const box = el("div", { class: "cut", tabindex: "0", role: "group", "aria-label": "the part that is cut out. arrow keys move it, with shift they change its size" })
  const sheet = el("div", { class: "cut-sheet" }, image, box)
  const where = el("span", { class: "page-of" })
  const problem = el("p", { class: "field-error", role: "alert" })
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v))
  const place = () => {
    rect.w = clamp(rect.w, 0.02, 1)
    rect.h = clamp(rect.h, 0.01, 1)
    rect.x = clamp(rect.x, 0, 1 - rect.w)
    rect.y = clamp(rect.y, 0, 1 - rect.h)
    Object.assign(box.style, { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` })
  }
  let turn = 0
  async function show(n) {
    page = clamp(n, 1, total)
    where.textContent = `page ${page} of ${total}`
    const mine = ++turn
    try {
      const src = await desk.page(page, 2000)
      if (mine === turn) image.src = src
    } catch (error) {
      problem.textContent = error.message
    }
  }
  let from
  const at = (e) => {
    const r = sheet.getBoundingClientRect()
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]
  }
  sheet.addEventListener("pointerdown", (e) => { from = at(e); sheet.setPointerCapture(e.pointerId); e.preventDefault() })
  sheet.addEventListener("pointermove", (e) => {
    if (!from) return
    const [x, y] = at(e)
    rect = { x: Math.min(x, from[0]), y: Math.min(y, from[1]), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) }
    place()
  })
  for (const type of ["pointerup", "pointercancel"]) sheet.addEventListener(type, () => (from = undefined))
  box.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!step) return
    e.preventDefault()
    if (e.shiftKey) rect = { ...rect, w: rect.w + step[0] * 0.01, h: rect.h + step[1] * 0.01 }
    else rect = { ...rect, x: rect.x + step[0] * 0.01, y: rect.y + step[1] * 0.01 }
    place()
  })
  place()
  show(page)
  const ok = await dialog("cut out what is visible", el("div", { class: "form look-box" },
    el("p", { class: "hint" }, "draw a box around the picture on the page. you get the page exactly as it looks there, with whatever covers it. the picture underneath is not used."),
    el("div", { class: "mini-actions" }, group(button("‹", "previous page", () => show(page - 1)), where, button("›", "next page", () => show(page + 1)))),
    el("div", { class: "look-frame" }, sheet), problem), [{ label: "use this part", value: true }])
  if (!ok || !image.naturalWidth) return
  const [w, h] = [image.naturalWidth, image.naturalHeight]
  await desk.replacePicture(name, await redraw(image, [rect.x * w, rect.y * h, rect.w * w, rect.h * h].map(Math.round)))
  desk.say(`the visible part of the page is used in place of ${name}. look at it once before you go on.`)
}
