// A line diff that reads like a marked-up page.
import { el } from "./ui.js"

/** [" " | "-" | "+", line] pairs */
export function diffLines(before, after) {
  const a = before.split("\n")
  const b = after.split("\n")
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const x = a.slice(start, a.length - end)
  const y = b.slice(start, b.length - end)

  let middle
  // longest common subsequence; a huge rewrite is just shown as replaced
  if (x.length * y.length > 4_000_000) middle = [...x.map((l) => ["-", l]), ...y.map((l) => ["+", l])]
  else {
    const table = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1))
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) table[i][j] = x[i] === y[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
    middle = []
    let i = 0
    let j = 0
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) middle.push([" ", x[i++]]), j++
      else if (i < x.length && (j === y.length || table[i + 1][j] >= table[i][j + 1])) middle.push(["-", x[i++]])
      else middle.push(["+", y[j++]])
    }
  }
  return [...a.slice(0, start).map((l) => [" ", l]), ...middle, ...a.slice(a.length - end).map((l) => [" ", l])]
}

const WORD = { "-": "removed: ", "+": "added: ", " ": "" }

function textDiff(before, after) {
  const lines = diffLines(before, after)
  if (lines.every(([mark]) => mark === " ")) return el("p", { class: "empty" }, "the text is the same.")
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - 2), i + 3).some(([mark]) => mark !== " "))
  const out = []
  let skipped = 0
  lines.forEach(([mark, line], i) => {
    if (!near[i]) return skipped++
    if (skipped) out.push(el("div", { class: "skip" }, `… ${skipped} unchanged lines`))
    skipped = 0
    out.push(el("div", { class: mark === "+" ? "add" : mark === "-" ? "del" : "same" }, el("span", { class: "sr" }, WORD[mark]), el("span", { "aria-hidden": "true" }, `${mark} `), line))
  })
  if (skipped) out.push(el("div", { class: "skip" }, `… ${skipped} unchanged lines`))
  return el("div", { class: "diff", tabindex: "0" }, out)
}

const value = (v) => (v === undefined || v === null || v === "" ? "—" : Array.isArray(v) ? v.join(", ") : String(v))

/** details that differ, then the text */
export function compare(before, after, labels = ["before", "after"]) {
  const keys = [...new Set([...Object.keys(before.meta), ...Object.keys(after.meta)])].filter((k) => value(before.meta[k]) !== value(after.meta[k]))
  return el("div", { class: "compare" },
    el("h3", {}, "details"),
    keys.length
      ? el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "field"), el("th", {}, labels[0]), el("th", {}, labels[1]))),
          el("tbody", {}, keys.map((k) => el("tr", {}, el("td", {}, k), el("td", { class: "del" }, value(before.meta[k])), el("td", { class: "add" }, value(after.meta[k]))))))
      : el("p", { class: "empty" }, "the details are the same."),
    el("h3", {}, "text"),
    textDiff(before.body, after.body),
  )
}
