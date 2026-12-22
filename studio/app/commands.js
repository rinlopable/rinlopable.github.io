// Markdown editing commands, in the syntax the website renders.
import { redo, undo } from "@codemirror/commands"
import { EditorSelection } from "@codemirror/state"

/** wraps the selection, or unwraps it if it already is */
export const wrap = (before, after = before, placeholder = "text") => (view) => {
  view.dispatch(
    view.state.changeByRange((range) => {
      const doc = view.state.doc
      const outside =
        doc.sliceString(range.from - before.length, range.from) === before && doc.sliceString(range.to, range.to + after.length) === after
      if (outside) {
        return {
          changes: [{ from: range.from - before.length, to: range.from }, { from: range.to, to: range.to + after.length }],
          range: EditorSelection.range(range.from - before.length, range.to - before.length),
        }
      }
      const text = doc.sliceString(range.from, range.to) || placeholder
      return {
        changes: { from: range.from, to: range.to, insert: before + text + after },
        range: EditorSelection.range(range.from + before.length, range.from + before.length + text.length),
      }
    }),
  )
  view.focus()
  return true
}

const selectedLines = (state) => {
  const { from, to } = state.selection.main
  const lines = []
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) lines.push(state.doc.line(n))
  return lines
}

const MARKER = /^(#{1,6}\s+|>\s?|\d+\.\s+|[-*+]\s+)/

/** headings, quotes and lists: replaces another marker, or removes the same one */
export const prefix = (make) => (view) => {
  const lines = selectedLines(view.state)
  const same = lines.every((line, i) => line.text.startsWith(make(i)))
  const changes = view.state.changes(
    lines.map((line, i) => ({ from: line.from, to: line.from + (line.text.match(MARKER)?.[0].length ?? 0), insert: same ? "" : make(i) })),
  )
  // a cursor on an empty line ends up after the marker, ready to type
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1) })
  view.focus()
  return true
}

/** puts a block on its own lines, with a blank line around it, and selects part of it */
export function block(view, text, select) {
  const { from, to } = view.state.selection.main
  const doc = view.state.doc
  const before = doc.sliceString(Math.max(0, from - 2), from)
  const after = doc.sliceString(to, to + 2)
  const lead = from === 0 || before === "\n\n" ? "" : before.endsWith("\n") ? "\n" : "\n\n"
  const tail = after === "\n\n" ? "" : after.startsWith("\n") || to === doc.length ? "\n" : "\n\n"
  const start = from + lead.length
  const at = select ? text.indexOf(select) : -1
  view.dispatch({
    changes: { from, to, insert: lead + text + tail },
    selection: at < 0 ? { anchor: start + text.length } : { anchor: start + at, head: start + at + select.length },
    scrollIntoView: true,
  })
  view.focus()
  return true
}

const chosen = (view, fallback) => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) || fallback

export const codeBlock = (view, language = "", filename = "") => {
  const code = chosen(view, "code")
  const fence = code.includes("```") ? "````" : "```"
  return block(view, `${fence}${language}${filename ? ` title="${filename.replaceAll('"', "'")}"` : ""}\n${code}\n${fence}`, code)
}
export const mathBlock = (view) => {
  const body = chosen(view, "E = mc^2")
  return block(view, `$$\n${body}\n$$`, body)
}
export const spoilerBlock = (view) => {
  const body = chosen(view, "hidden until revealed")
  return block(view, `:::spoiler\n${body}\n:::`, body)
}
export const table = (view) => block(view, "| column | column |\n| --- | --- |\n| value | value |", "column")
export const divider = (view) => block(view, "---")

export const link = (view) => {
  const text = chosen(view, "text")
  const { from, to } = view.state.selection.main
  view.dispatch({ changes: { from, to, insert: `[${text}](https://)` }, selection: { anchor: from + text.length + 3, head: from + text.length + 11 } })
  view.focus()
  return true
}

export const history = { undo, redo }

/** the same few words for a block of markdown and for what it looks like once rendered */
export const fingerprint = (text) =>
  text
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/:{1,3}(spoiler)\b/g, "")
    .replace(/\[\^[^\]]*\]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .slice(0, 24)

/** top-level blocks: their first line, and the words to find them by */
export function blocks(doc) {
  const found = []
  let fence = null
  let open = null
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text
    const mark = text.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (!fence && !text.trim()) {
      open = null
      continue
    }
    if (!open) found.push((open = { line: n, words: "" }))
    if (mark && !fence) fence = mark
    else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null
    else if (open.words.length < 80 && !text.startsWith("$$")) open.words += ` ${text}`
  }
  return found.map(({ line, words }) => ({ line, key: fingerprint(words) }))
}
