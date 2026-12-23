// Looking at equations: the picture beside what the latex renders to, and what to do about each.
import temml from "temml"
import { texProblem } from "../services/import/equations.ts"
import { count, el } from "./ui.js"

const MATHML = "http://www.w3.org/1998/Math/MathML"

/** built element by element: studio's page does not allow style written into markup */
function copy(from) {
  if (from.nodeType === Node.TEXT_NODE) return document.createTextNode(from.textContent)
  const node = document.createElementNS(MATHML, from.localName)
  for (const { name, value } of from.attributes) {
    if (name === "style") node.style.cssText = value
    else if (name !== "xmlns") node.setAttribute(name, value)
  }
  node.append(...[...from.childNodes].map(copy))
  return node
}

export function mathNode(tex, display) {
  try {
    const markup = temml.renderToString(tex, { displayMode: display, throwOnError: true, xml: true })
    const root = new DOMParser().parseFromString(markup, "application/xml").documentElement
    if (root.localName !== "math") throw new Error("the preview could not be drawn")
    return copy(root)
  } catch (error) {
    return el("span", { class: "eq-problem" }, error.message.split("\n")[0].slice(0, 160))
  }
}

/**
  `rows()` is asked again after every change. a row: { picture, tex, display,
  state: "written" | "review" | "found" | "image", why?, use(tex, display), keep?: { label, run } }
*/
export function equationsDialog({ title, note, rows, picture, undo }) {
  const box = el("dialog", { class: "ask equations", "aria-label": title })
  const list = el("div", { class: "eq-list" })
  const summary = el("p", { class: "soft", role: "status" })
  let open = false

  function editor(row) {
    const source = el("textarea", { rows: "2", spellcheck: "false", "aria-label": `latex for ${row.picture}` })
    source.value = row.tex
    const block = el("input", { type: "checkbox" })
    block.checked = row.display
    const preview = el("div", { class: "eq-math" })
    const save = el("button", { class: "btn", type: "button", onclick: () => { row.use(source.value.trim(), block.checked); draw() } }, row.state === "written" ? "save the change" : "use this latex")
    const check = () => {
      const tex = source.value.trim()
      preview.replaceChildren(tex ? mathNode(tex, block.checked) : "")
      save.disabled = !tex || Boolean(texProblem(tex))
    }
    source.addEventListener("input", check)
    block.addEventListener("change", check)
    check()
    return el("details", { class: "eq-edit" },
      el("summary", {}, row.state === "image" ? "write latex for it" : "edit"),
      source, el("label", { class: "eq-block" }, block, " on a line of its own"), preview, save)
  }

  function line(row) {
    const words = { written: "recovered", review: "needs review", found: "found", image: "regular image" }[row.state]
    return el("article", { class: "eq-row", "data-state": row.state },
      el("div", { class: "eq-side" }, el("span", { class: "faint" }, row.picture), picture(row.picture)),
      el("div", { class: "eq-side" },
        el("span", { class: "eq-state" }, words),
        row.tex ? el("div", { class: "eq-math" }, mathNode(row.tex, row.display)) : "",
        row.why && el("p", { class: "soft" }, row.why),
        el("div", { class: "eq-actions" },
          (row.state === "review" || row.state === "found") && el("button", { class: "btn lav", type: "button", disabled: Boolean(texProblem(row.tex)), onclick: () => { row.use(row.tex, row.display); draw() } }, "accept"),
          row.keep && el("button", { class: "btn", type: "button", onclick: () => { row.keep.run(); draw() } }, row.keep.label)),
        editor(row)))
  }

  function draw() {
    const all = rows()
    const of = (state) => all.filter((r) => r.state === state)
    const equations = all.filter((r) => r.state !== "image")
    const images = of("image")
    open = list.querySelector("details.eq-images")?.open ?? open
    summary.textContent = [
      of("written").length && `${count(of("written").length, "equation")} recovered`,
      of("found").length && `${count(of("found").length, "equation")} found`,
      of("review").length && `${count(of("review").length, "equation")} need${of("review").length === 1 ? "s" : ""} review`,
      `${count(images.length, "regular image")} preserved`,
    ].filter(Boolean).join(" · ")
    list.replaceChildren(
      ...["review", "found", "written"].flatMap(of).map(line),
      ...(equations.length ? [] : [el("p", { class: "empty" }, "no equations from the add-on here.")]),
      ...(images.length ? [el("details", { class: "eq-images", open }, el("summary", {}, `${count(images.length, "regular image")} · turn one into latex by hand`), images.map(line))] : []))
  }

  const close = () => { box.close(); box.remove() }
  box.append(el("div", { class: "eq-body" },
    el("h2", {}, title),
    note && el("p", { class: "soft" }, note),
    summary, list,
    el("div", { class: "ask-actions" },
      undo && el("button", { class: "btn", type: "button", onclick: () => { undo(); draw() } }, "undo last change"),
      el("button", { class: "btn lav", type: "button", onclick: close }, "done"))))
  box.addEventListener("cancel", (e) => { e.preventDefault(); close() })
  draw()
  document.body.append(box)
  box.showModal()
}
