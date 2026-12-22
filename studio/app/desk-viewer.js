/*
  The left side of the desk: the original document. A pdf is shown page by page,
  as pictures drawn on this computer. A word file has no pages of its own, so its
  parts are listed in order, or a matching pdf is shown beside it.
*/
import { act, api, el, notice, sendFile } from "./ui.js"
import { button, group } from "./source.js"
import { isHeld } from "../services/import/sections.ts"

const WIDTHS = [900, 1400, 2000]
const FULL = 800
const short = (text) => text.replace(/\s+/g, " ").trim().slice(0, 70)

export function createViewer(desk) {
  const { id, doc } = desk
  const pages = new Map()
  let reference = desk.reference
  let canShow = desk.canShowPages
  let page = 1
  let zoom = "fit"
  let turn = 0
  let parts = !canShow

  const total = () => reference?.pages ?? doc.pages ?? 0
  const scroller = el("div", { class: "doc-scroll", tabindex: "0", role: "region", "aria-label": "original document" })
  const bar = el("div", { class: "doc-bar" })
  const node = el("section", { class: "desk-doc", "aria-label": "original document" }, bar, scroller)
  const sheet = el("div", { class: "sheet" })
  const picture = el("img", { alt: "", draggable: "false" })
  const cover = el("div", { class: "spots" })
  sheet.append(picture, cover)

  const width = () => (zoom === "fit" ? Math.max(200, scroller.clientWidth - 24) : FULL * zoom)

  function load(n, size) {
    const key = `${n}-${size}`
    if (!pages.has(key)) {
      const job = api(`/api/import/page?id=${id}&page=${n}&width=${size}`).then((p) => `data:${p.mime};base64,${p.data}`)
      job.catch(() => pages.delete(key))
      pages.set(key, job)
      // a long document would otherwise pile up in memory
      if (pages.size > 14) pages.delete(pages.keys().next().value)
    }
    return pages.get(key)
  }

  // boxes belong to the document that was read; a pdf beside a word file has none
  const hasSpots = () => doc.kind === "pdf" && (!reference || reference.pages === doc.pages)

  function drawSpots() {
    if (!hasSpots()) return cover.replaceChildren()
    const here = desk.section()
    const own = new Map(desk.work.sections.flatMap((s) => [...s.marks.map((m) => [m.piece, s.id]), ...(s.heading?.piece ? [[s.heading.piece, s.id]] : [])]))
    const at = desk.currentPiece()
    cover.replaceChildren(...doc.pieces.flatMap((piece) => piece.boxes.filter((b) => b[0] === page).map(([, left, top, right, bottom]) => {
      const owner = own.get(piece.id)
      const spot = el("button", {
        type: "button", tabindex: "-1", title: owner ? "show in the text" : "not in the text any more",
        class: ["spot", owner && owner === here?.id && "mine", piece.id === at && "now", piece.notes.some((n) => n.level === "check") && "odd"].filter(Boolean).join(" "),
        "aria-label": `show in the text: ${short(piece.text) || piece.kind}`, disabled: !owner,
        onclick: () => desk.revealPiece(owner, piece.id),
      })
      Object.assign(spot.style, { left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, height: `${(bottom - top) * 100}%` })
      return spot
    })))
  }

  async function drawPage() {
    if (parts) return
    const mine = ++turn
    sheet.style.width = `${width()}px`
    const need = width() * Math.min(2, devicePixelRatio || 1)
    const size = WIDTHS.find((w) => w >= need) ?? WIDTHS.at(-1)
    sheet.classList.add("loading")
    try {
      const src = await load(page, size)
      if (mine !== turn) return
      picture.src = src
      picture.alt = `page ${page} of the document`
      sheet.classList.remove("loading")
      drawSpots()
      if (page < total()) load(page + 1, size).catch(() => {})
    } catch (error) {
      if (mine === turn) scroller.replaceChildren(el("p", { class: "doc-note" }, error.message), el("button", { class: "btn", type: "button", onclick: draw }, "try again"))
    }
  }

  function show(n) {
    const next = Math.min(total(), Math.max(1, Math.round(n) || 1))
    if (parts || next === page) return drawSpots()
    page = next
    scroller.scrollTop = 0
    drawBar()
    drawPage()
  }

  function setZoom(next) {
    const before = zoom === "fit" ? width() / FULL : zoom
    zoom = next === "fit" ? "fit" : Math.min(3, Math.max(0.25, before * next))
    drawBar()
    drawPage()
  }

  /** as high as it will be before it is loaded, so nothing jumps */
  const pictureOf = (name) => {
    const node = desk.picture(name, isHeld(name, doc, desk.work) ? "part-picture covered" : "part-picture")
    node.style.height = `${Math.min(180, doc.pictures.find((p) => p.name === name)?.height ?? 180)}px`
    return node
  }

  /** the document as the converter found it, for when there are no pages to show */
  function drawParts() {
    const own = new Map(desk.work.sections.flatMap((s) => [...s.marks.map((m) => [m.piece, s.id]), ...(s.heading?.piece ? [[s.heading.piece, s.id]] : [])]))
    const here = desk.section()?.id
    const at = desk.currentPiece()
    const block = (piece) => {
      const owner = own.get(piece.id)
      const content = piece.kind === "heading" ? el("b", { class: `l${Math.min(4, piece.level ?? 2)}` }, piece.text)
        : piece.pictures.length ? [...piece.pictures.map(pictureOf), piece.text && el("span", {}, piece.text)]
        : /code|table|formula/.test(piece.kind) ? el("code", { class: "part-code" }, piece.text || piece.markdown) : piece.text || piece.markdown
      return el("button", {
        type: "button", "data-piece": piece.id, disabled: !owner, title: owner ? "show in the text" : "not in the text any more",
        class: ["part", owner && owner === here && "mine", piece.id === at && "now", piece.notes.some((n) => n.level === "check") && "odd"].filter(Boolean).join(" "),
        onclick: () => desk.revealPiece(owner, piece.id),
      }, content)
    }
    scroller.replaceChildren(
      el("p", { class: "doc-note" }, doc.kind === "docx"
        ? "a word file has no fixed pages, so these are its parts in order. fonts, colours, drawings and the exact layout are not shown. saved it as a pdf too? you can look at that here instead."
        : "studio's copy of this pdf was cleaned up after two weeks without use, so these are its parts in order. choose the pdf again to see its pages."),
      el("div", { class: "parts" }, doc.pieces.map(block)))
  }

  const picker = el("input", { type: "file", accept: ".pdf,application/pdf", hidden: true, onchange: async (e) => {
    const [file] = e.target.files
    e.target.value = ""
    if (!file) return
    adding.disabled = true
    adding.textContent = "opening…"
    try {
      const session = await sendFile(`/api/import/reference?id=${id}`, file)
      Object.assign(desk, { reference: session.reference })
      reference = session.reference
      canShow = true
      parts = false
      page = 1
      pages.clear()
      draw()
    } catch (error) {
      notice(error.message, true)
      drawBar()
    }
  } })
  let adding = el("button", {})

  function drawBar() {
    adding = button("add a pdf", "show a pdf of the same document here. it is only looked at, never converted", () => picker.click())
    const number = el("input", { class: "page-number", id: "desk-page", inputmode: "numeric", value: String(page), "aria-label": `page, of ${total()}`, onchange: (e) => { show(Number(e.target.value)); e.target.value = String(page) } })
    bar.replaceChildren(...[
      canShow && !parts && group(
        button("‹", "previous page", () => show(page - 1), { disabled: page <= 1 }),
        el("span", { class: "page-of" }, number, ` / ${total()}`),
        button("›", "next page", () => show(page + 1), { disabled: page >= total() })),
      canShow && !parts && group(
        button("−", "zoom out", () => setZoom(0.8)),
        el("span", { class: "zoom" }, zoom === "fit" ? "fit" : `${Math.round(zoom * 100)}%`),
        button("+", "zoom in", () => setZoom(1.25)),
        button("fit width", "fit the page to this panel", () => setZoom("fit"), { "aria-pressed": String(zoom === "fit") })),
      el("span", { class: "spacer" }),
      canShow && doc.kind === "docx" && group(...[["parts", true], ["pdf", false]].map(([label, value]) =>
        button(label, value ? "the parts of the word file" : `pages of ${reference?.name ?? "the pdf"}`, () => { parts = value; draw() }, { "aria-pressed": String(parts === value) }))),
      !canShow && adding,
      canShow && reference && button("remove pdf", `remove studio's copy of ${reference.name}`, (e) => act(e.currentTarget, "", async () => {
        await desk.post("/api/import/reference/remove", { id })
        const fresh = await api(`/api/import/open?id=${id}`)
        reference = desk.reference = undefined
        canShow = fresh.canShowPages
        parts = !canShow
        page = Math.min(page, total() || 1)
        pages.clear()
        draw()
      })),
      picker,
    ].filter(Boolean))
  }

  function draw() {
    drawBar()
    if (parts) return drawParts()
    scroller.replaceChildren(sheet)
    drawPage()
  }

  let sizing
  const watch = new ResizeObserver(() => {
    if (zoom !== "fit" || parts) return
    sheet.style.width = `${width()}px`
    clearTimeout(sizing)
    sizing = setTimeout(drawPage, 200)
  })
  watch.observe(scroller)

  scroller.addEventListener("keydown", (e) => {
    const step = { PageDown: 1, PageUp: -1 }[e.key]
    if (step && !parts) {
      e.preventDefault()
      show(page + step)
    }
  })

  return {
    node,
    draw,
    redraw() {
      if (!parts) return
      const top = scroller.scrollTop
      drawParts()
      scroller.scrollTop = top
    },
    /** marks what belongs to the open section, without moving anything */
    mark: () => (parts ? drawPartsInPlace() : drawSpots()),
    /** shows where a piece came from */
    goTo(pieceId) {
      const piece = desk.of.get(pieceId)
      if (!piece) return
      if (parts) {
        drawPartsInPlace()
        return scroller.querySelector(`[data-piece="${CSS.escape(pieceId)}"]`)?.scrollIntoView({ block: "center" })
      }
      // a word file knows its page numbers only when word saved them, and a pdf beside it may differ
      if (doc.pages === null) return
      show(piece.page)
      const box = piece.boxes.find((b) => b[0] === page)
      if (box) scroller.scrollTop = Math.max(0, box[2] * sheet.clientHeight - scroller.clientHeight / 3)
    },
    destroy() {
      clearTimeout(sizing)
      watch.disconnect()
    },
  }

  function drawPartsInPlace() {
    const top = scroller.scrollTop
    drawParts()
    scroller.scrollTop = top
  }
}
