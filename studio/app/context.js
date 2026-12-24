// What the cursor is in (a picture, code, a table, maths) and the small edits offered there.
// Plain text in, a change out: nothing outside the part you edit is ever rewritten.

const FENCE = /^(\s{0,3})(`{3,}|~{3,})([ \t]*)([^\s`{]*)(.*)$/
const RULE = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/
const IMAGE = /!\[((?:\\.|[^\]\\])*)\]\(([^()\s]*(?:\([^()]*\))?[^()\s]*)(\s+"[^"]*")?\)/g
const INLINE = /(?<![\\$\w])\$(?=[^\s$])((?:\\.|[^$\\])*?[^\s$\\])\$(?![$\d])/g
const CAPTION = /^\*(?!\*)((?:\\\*|[^*])+)\*$/

const linesOf = (text) => {
  let from = 0
  return text.split("\n").map((line) => {
    const found = { from, to: from + line.length, text: line }
    from = found.to + 1
    return found
  })
}

/** every fenced block, as the numbers of its first and last line */
function fences(lines) {
  const found = []
  let open = null
  lines.forEach((line, n) => {
    const mark = line.text.match(FENCE)
    if (!open) {
      if (mark) open = { first: n, ticks: mark[2] }
    } else if (mark && mark[2][0] === open.ticks[0] && mark[2].length >= open.ticks.length && !mark[4] && !mark[5].trim()) {
      found.push({ ...open, last: n })
      open = null
    }
  })
  if (open) found.push({ ...open, last: lines.length - 1 })
  return found
}

/** the cells of one row: where each begins and ends, between the bars */
function cells(line) {
  const bars = [...line.text.matchAll(/(?<!\\)\|/g)].map((m) => line.from + m.index)
  if (line.text.trimEnd().at(-1) !== "|") bars.push(line.to)
  return bars.slice(1).map((end, i) => ({ from: bars[i] + 1, to: end }))
}

function tableAt(lines, row, code) {
  const is = (n) => n >= 0 && n < lines.length && /^\s*\|/.test(lines[n].text) && !code(n)
  if (!is(row)) return null
  let first = row
  while (is(first - 1)) first--
  let last = row
  while (is(last + 1)) last++
  return first < last && RULE.test(lines[first + 1].text) ? { first, last } : null
}

function mathBlockAt(lines, row, code) {
  let open = -1
  for (let n = 0; n < lines.length; n++) {
    if (code(n)) continue
    const text = lines[n].text.trim()
    if (text === "$$") {
      if (open < 0) open = n
      else {
        if (row >= open && row <= n) return lines.slice(open + 1, n).map((l) => l.text).join("\n")
        open = -1
      }
    } else if (open < 0 && n === row && /^\$\$.+\$\$$/.test(text)) return text.slice(2, -2)
  }
  return null
}

export function contextAt(text, pos) {
  const lines = linesOf(text)
  const row = lines.findIndex((l) => pos >= l.from && pos <= l.to)
  if (row < 0) return null
  const blocks = fences(lines)
  const code = (n) => blocks.some((b) => n >= b.first && n <= b.last)
  const block = blocks.find((b) => row >= b.first && row <= b.last)
  if (block) {
    const head = lines[block.first]
    const [, indent, ticks, space, word] = head.text.match(FENCE)
    // ```title="x" names no language
    const lang = word.includes("=") ? "" : word
    const langFrom = head.from + indent.length + ticks.length + (lang ? space.length : 0)
    return { kind: "code", lang, langFrom, langTo: langFrom + lang.length, rest: head.text.slice(langFrom - head.from + lang.length) }
  }
  const line = lines[row]
  // code in a line is only code
  const plain = line.text.replace(/`[^`]*`/g, (m) => " ".repeat(m.length))

  const images = [...plain.matchAll(IMAGE)]
  const image = images.find((m) => pos >= line.from + m.index && pos <= line.from + m.index + m[0].length) ?? (images.length === 1 ? images[0] : undefined)
  if (image) {
    const altFrom = line.from + image.index + 2
    const alt = line.text.slice(image.index + 2, image.index + 2 + image[1].length)
    let caption = null
    const next = lines[row + 1]?.text === "" ? row + 2 : row + 1
    const match = lines[next]?.text.match(CAPTION)
    if (match) caption = { from: lines[next].from, to: lines[next].to, text: match[1].replaceAll("\\*", "*") }
    return { kind: "image", alt: alt.replace(/\\(.)/g, "$1"), altFrom, altTo: altFrom + alt.length, ref: image[2], lineTo: line.to, caption }
  }

  const table = tableAt(lines, row, code)
  if (table) {
    const found = cells(line)
    const column = Math.max(0, found.findLastIndex((c) => pos >= c.from))
    return { kind: "table", ...table, row: row - table.first, column: Math.min(column, found.length - 1) }
  }

  const tex = mathBlockAt(lines, row, code)
  if (tex !== null) return { kind: "math", tex: tex.trim(), display: true }
  const inline = [...plain.matchAll(INLINE)].find((m) => pos >= line.from + m.index && pos <= line.from + m.index + m[0].length)
  if (inline) return { kind: "math", tex: line.text.slice(inline.index + 1, inline.index + inline[0].length - 1), display: false }
  return null
}

/* pictures */

const escapeAlt = (alt) => alt.trim().replace(/\s+/g, " ").replace(/[\\[\]*_`<>$|~&]/g, "\\$&")

export const setAlt = (image, alt) => ({ from: image.altFrom, to: image.altTo, insert: escapeAlt(alt) })

export function setCaption(text, image, caption) {
  const words = caption.trim().replaceAll("*", "\\*")
  if (image.caption) {
    if (words) return { from: image.caption.from, to: image.caption.to, insert: `*${words}*` }
    // with the blank line that was put in front of it
    return { from: image.lineTo, to: image.caption.to, insert: "" }
  }
  return { from: image.lineTo, to: image.lineTo, insert: words ? `\n\n*${words}*` : "" }
}

/* code */

export const setLanguage = (code, lang) => {
  const word = lang.trim().replace(/[\s`{=]+/g, "")
  const rest = word && code.rest && !/^\s/.test(code.rest) ? " " : ""
  return { from: code.langFrom, to: code.langTo, insert: word + rest }
}

/* tables */

const emptyRow = (columns) => `|${"  |".repeat(columns)}`

/** "row", "column", "no-row" or "no-column". nothing when there is nothing to do */
export function tableEdit(text, table, what) {
  const lines = linesOf(text)
  const rows = lines.slice(table.first, table.last + 1)
  const columns = cells(rows[0]).length
  if (what === "row") {
    const under = rows[Math.max(1, table.row)]
    return [{ from: under.to, to: under.to, insert: `\n${emptyRow(columns)}` }]
  }
  if (what === "no-row") {
    if (table.row < 2) return null
    const gone = rows[table.row]
    return [{ from: gone.from - 1, to: gone.to, insert: "" }]
  }
  if (what === "no-column" && columns < 2) return null
  return rows.map((line, n) => {
    const found = cells(line)
    const cell = found[Math.min(table.column, found.length - 1)]
    // a cell goes with the bar after it
    if (what === "no-column") return { from: cell.from, to: Math.min(cell.to + 1, line.to), insert: "" }
    const after = Math.min(cell.to + 1, line.to)
    const open = line.text[after - 1 - line.from] === "|" ? "" : "|"
    return { from: after, to: after, insert: `${open}${n === 1 ? " --- " : "  "}|` }
  })
}

/** tab and shift+tab. nothing when the cursor is not in a table */
export function tableCell(text, pos, back) {
  const table = contextAt(text, pos)
  if (table?.kind !== "table") return null
  const lines = linesOf(text)
  const all = lines.slice(table.first, table.last + 1).flatMap((line, row) => (row === 1 ? [] : cells(line).map((c) => ({ ...c, row }))))
  const here = all.findIndex((c) => pos >= c.from && pos <= c.to)
  const next = all[here + (back ? -1 : 1)]
  if (!next) {
    if (back) return { anchor: pos, head: pos }
    const end = lines[table.last].to
    const insert = `\n${emptyRow(cells(lines[table.first]).length)}`
    return { changes: { from: end, to: end, insert }, anchor: end + 3, head: end + 3 }
  }
  const value = text.slice(next.from, next.to)
  const start = next.from + (value.trim() ? value.indexOf(value.trim()) : Math.min(1, value.length))
  return { anchor: start, head: start + value.trim().length }
}
