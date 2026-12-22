/*
  One field of a section, the same in the details panel and in the overview table:
  its control, where its value came from, and the ways back.
*/
import { el } from "./ui.js"
import { dateInput } from "./parts.js"
import { CATEGORIES } from "./writeups.js"
import { LABEL, shown, withDetail } from "../services/import/metadata.ts"

export const ORIGINS = {
  edited: ["edited", "you filled this in"],
  solve: ["from your solve", "from the competition solve it is linked to"],
  document: ["from the document", "the document says so"],
  default: ["shared", "from the competition details, the same for every challenge"],
  none: ["empty", "nobody said"],
}

/** a dot and a word. never only a colour */
export const originMark = (origin, { small, review } = {}) => {
  const [word, why] = review ? ["check this", review] : ORIGINS[origin]
  return el("span", { class: small ? "origin small" : "origin", "data-origin": review ? "review" : origin, title: why }, el("i", { "aria-hidden": "true" }), el("span", { class: small ? "hidden-text" : undefined }, word))
}

const PARSE = {
  points: (v) => (v === "" || Number(v) >= 0 ? { value: v === "" ? "" : Number(v) } : { error: "a number, or empty" }),
  tags: (v) => {
    const list = v.split(/[,\s]+/).filter(Boolean)
    return list.every((t) => /^[a-z0-9][a-z0-9.+_-]*$/.test(t)) ? { value: list } : { error: "lowercase letters, numbers and dashes" }
  },
  solvedTime: (v) => {
    const m = v.match(/^(\d{1,2})[:.](\d\d)$/)
    return v === "" ? { value: "" } : m && m[1] < 24 && m[2] < 60 ? { value: `${m[1].padStart(2, "0")}:${m[2]}` } : { error: "like 14:05, or empty" }
  },
}
const HINT = { difficulty: "easy, medium…", tags: "rsa, lattice", solvedTime: "14:05" }

/** `after` runs when the value changed, so the marks beside it can follow */
export function control(desk, sectionId, key, after, props = {}) {
  const value = desk.details(desk.byId(sectionId))[key].value
  const set = (next) => {
    desk.patchIn(sectionId, (s) => withDetail(s, key, next, desk.details))
    after()
  }
  const error = el("p", { class: "field-error", role: "alert" })
  if (key === "category") {
    return { node: el("select", { ...props, onchange: (e) => set(e.target.value) }, el("option", { value: "" }, "choose"),
      Object.entries(CATEGORIES).map(([k, label]) => el("option", { value: k, selected: k === value }, label))), error }
  }
  if (key === "solved" || key === "written") {
    const { input, note } = dateInput(value ?? "", set, props)
    return { node: input, error: note }
  }
  if (key === "description") return { node: el("textarea", { rows: 3, ...props, value: value ?? "", oninput: (e) => set(e.target.value) }), error }
  const parse = PARSE[key]
  if (!parse) return { node: el("input", { placeholder: HINT[key], ...props, value: value ?? "", oninput: (e) => set(e.target.value) }), error }
  return { node: el("input", { placeholder: HINT[key], inputmode: key === "points" ? "numeric" : undefined, ...props, value: shown(value), onchange: (e) => {
    const result = parse(e.target.value.trim())
    error.textContent = result.error ?? ""
    if (!result.error) set(result.value)
  } }), error }
}

export const isEdited = (section, key) => Object.hasOwn(section.meta, key)
export function reset(desk, sectionId, key) {
  desk.patchIn(sectionId, (s) => {
    const { [key]: _, ...meta } = s.meta
    return { ...s, meta }
  })
  desk.refresh()
}

/** what is open about a field, with a button for each answer */
export function question(desk, sectionId, key, review) {
  const done = () => {
    desk.work.checked = [...new Set([...desk.work.checked, review.key])]
    desk.touched()
    desk.refresh()
  }
  const now = desk.details(desk.byId(sectionId))[key].value
  return el("div", { class: "ask-field", role: "group", "aria-label": `${LABEL[key]}: ${review.message}` },
    el("p", {}, review.message, "."),
    el("div", { class: "mini-actions" },
      review.options.filter((o) => shown(o.value) !== shown(now)).map((o) => el("button", { class: "btn small lav", type: "button", onclick: () => {
        desk.patchIn(sectionId, (s) => withDetail(s, key, o.value, desk.details))
        done()
      } }, `use ${shown(o.value).slice(0, 48)}${shown(o.value).length > 48 ? "…" : ""}${o.from === "solve" ? " (your solve)" : ""}`)),
      el("button", { class: "back", type: "button", onclick: done }, now === undefined ? "leave it empty" : "keep it as it is"),
      review.options.find((o) => o.piece) && el("button", { class: "back", type: "button", onclick: () => desk.showSource(review.options.find((o) => o.piece).piece) }, "show in document")))
}
