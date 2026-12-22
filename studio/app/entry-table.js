// A table you type or paste solves into. What a row means is decided by the page that uses it.
import { el } from "./ui.js"

/**
 * `rows` is the page's own list and stays the same one. `control` may return a
 * field for a column, or nothing for a plain one. `answer` may return a question
 * about a row, from what the server said about it.
 */
export function entryTable({ rows, blank, isBlank, heads, hints, columns, control, take, answer, changed, drawn = () => {} }) {
  const node = el("div", { class: "solve-table" })
  const cells = []

  function draw() {
    const cols = columns()
    cells.length = 0
    const line = (r, at) => {
      const state = el("td", { class: "row-state", "aria-live": "polite" })
      const inputs = {}
      const field = (c) => {
        const label = `${heads[c]}, row ${at + 1}`
        return control(c, r, label) ?? el("input", { "aria-label": label, value: r.row[c], placeholder: hints[c], ...(c === "category" && { list: "known-categories" }),
          oninput: (e) => {
            r.row[c] = e.target.value
            delete r.decision
            if (at === rows.length - 1 && !isBlank(r.row)) { rows.push(blank()); body.append(line(rows.at(-1), rows.length - 1)) }
            changed()
          },
          onpaste: (e) => {
            const text = e.clipboardData.getData("text/plain")
            if (!/[\n\t]/.test(text.trim())) return
            e.preventDefault()
            take(text, at)
          } })
      }
      cells[at] = (said) => {
        const { state: is, problems = {}, why, recorded } = said
        for (const c of cols) {
          inputs[c].setAttribute("aria-invalid", String(Boolean(problems[c])))
          inputs[c].title = problems[c] ?? ""
        }
        state.dataset.state = is ?? ""
        const question = is && is !== "wrong" && answer(r, said, at)
        // keep the menu while you are in it
        if (question && state.querySelector("select") === document.activeElement) return state.querySelector("p")?.replaceChildren(why ?? "")
        state.replaceChildren(...(is === "wrong" ? [el("span", { class: "problem" }, Object.entries(problems).map(([c, text]) => `${heads[c]}: ${text}`).join("; "))]
          : question ? [question, why ? el("p", { class: "hint" }, recorded ? `${why}: ${recorded}` : why) : ""]
          : [is === "new" ? el("span", { class: "ok" }, "new") : ""]))
      }
      return el("tr", {}, cols.map((c) => el("td", { class: `c-${c}`, "data-label": heads[c] }, (inputs[c] = field(c)))), state,
        el("td", { class: "end" }, el("button", { class: "tiny", type: "button", "aria-label": `remove row ${at + 1}`, title: "remove this row", onclick: () => { rows.splice(at, 1); if (!rows.length) rows.push(blank()); draw(); changed() } }, "×")))
    }
    const body = el("tbody", {}, rows.map(line))
    node.replaceChildren(el("table", { class: "records entry" }, el("thead", {}, el("tr", {}, cols.map((c) => el("th", { scope: "col" }, heads[c])), el("th", { scope: "col" }, "what it is"), el("th", {}, el("span", { class: "sr" }, "remove")))), body))
    drawn(cols)
  }

  /** rows land where you paste them, in place of empty ones */
  function put(at, found) {
    const from = at < 0 ? rows.length : at
    let end = from
    while (end < rows.length && isBlank(rows[end].row)) end++
    rows.splice(from, Math.min(end - from, found.length), ...found)
    if (!isBlank(rows.at(-1).row)) rows.push(blank())
    draw()
    changed()
  }

  return {
    node,
    draw,
    put,
    filled: () => rows.map((r, at) => ({ ...r, at })).filter((r) => !isBlank(r.row)),
    firstBlank: () => rows.findIndex((r) => isBlank(r.row)),
    clear: () => { rows.splice(0, rows.length, blank(), blank(), blank()); draw(); changed() },
    more: () => { rows.push(blank()); draw(); node.querySelector("tbody tr:last-child input").focus() },
    /** what the server said, by the place of the row in the table */
    show: (states) => cells.forEach((update, at) => update?.(states.get(at) ?? {})),
  }
}

/** "is it the same one?", with what each answer does */
export const SAME = (state) => [...(state === "decide" ? [["", "is it the same?"]] : []), ["skip", "same, skip it"], ["fill", "same, fill in what is missing"], ["add", "different, add it"]]
