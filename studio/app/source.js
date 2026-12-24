// The Markdown source editor and its formatting tools, shared by the write-up editor and the import desk.
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { search, searchKeymap } from "@codemirror/search"
import { drawSelection, EditorView, highlightActiveLine, keymap } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import * as md from "./commands.js"
import { prefs } from "./prefs.js"
import { $, dialog, el } from "./ui.js"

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
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--text)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "PlexMono, monospace", overflow: "auto" },
  ".cm-content": { maxWidth: "76ch", margin: "0 auto", padding: "24px 20px 45vh", caretColor: "var(--lav)" },
  ".cm-cursor": { borderLeftColor: "var(--lav)", borderLeftWidth: "2px" },
  ".cm-activeLine": { backgroundColor: "var(--line-soft)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--select)" },
  ".cm-panels": { backgroundColor: "var(--panel)", color: "var(--text)", borderColor: "var(--line)" },
  ".cm-textfield, .cm-button": { background: "var(--raise)", border: "1px solid var(--line)", color: "var(--text)" },
  ".cm-searchMatch": { backgroundColor: "var(--lav-bg)", outline: "1px solid var(--lav)" },
})

/** looks, history, search and keys. saving and pictures are up to whoever uses it */
export const sourceEditing = () => [
  EditorView.cspNonce.of($('meta[name="csp-nonce"]').content),
  history(),
  drawSelection(),
  highlightActiveLine(),
  prefs.editor.wrap ? EditorView.lineWrapping : EditorView.theme({ ".cm-content": { maxWidth: "none" } }),
  markdown({ base: markdownLanguage }),
  syntaxHighlighting(highlight),
  EditorView.theme({ "&": { fontSize: `${prefs.editor.fontSize}px` }, ".cm-scroller": { lineHeight: String(prefs.editor.lineHeight) } }),
  theme,
  search({ top: true }),
  EditorView.contentAttributes.of({ "aria-label": "markdown source", spellcheck: String(prefs.editor.spellcheck) }),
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
]

export const button = (label, title, onclick, props = {}) => {
  const keys = title.match(/\((ctrl\+[^,)]+)/)?.[1].split("+").map((k) => (k === "ctrl" ? "Control" : k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1))).join("+")
  // the name starts with the words you can see, so you can say them to a voice control
  const name = /^[a-z][a-z ]{2,}$/i.test(label) && !title.toLowerCase().includes(label.toLowerCase()) ? `${label}: ${title}` : title
  return el("button", { class: "tool", type: "button", title, "aria-label": name, "aria-keyshortcuts": keys, onmousedown: (e) => e.preventDefault(), onclick, ...props }, label)
}

async function askCode(view) {
  const language = el("input", { id: "code-lang", placeholder: "python", autofocus: true })
  const file = el("input", { id: "code-file", placeholder: "solve.py" })
  const ok = await dialog("code block", el("div", { class: "form" },
    el("div", { class: "field" }, el("label", { for: "code-lang" }, "language (optional)"), language),
    el("div", { class: "field" }, el("label", { for: "code-file" }, "filename (optional)"), file)), [{ label: "insert", value: true }])
  if (ok) md.codeBlock(view, language.value.trim(), file.value.trim())
}

const KEYS = [["save", "ctrl+s"], ["bold", "ctrl+b"], ["italic", "ctrl+i"], ["strikethrough", "ctrl+shift+x"], ["link", "ctrl+k"], ["inline code", "ctrl+`"], ["heading 1 to 4", "ctrl+alt+1 … 4"], ["math in a line", "ctrl+alt+m"], ["equation", "ctrl+alt+shift+m"], ["spoiler", "ctrl+alt+h"], ["find and replace", "ctrl+f"], ["write, split, preview", "ctrl+alt+w, s, p"], ["focus mode", "ctrl+shift+f, escape to leave"], ["next or previous table cell", "tab, shift+tab"], ["quick capture", "ctrl+alt+c"]]

export const group = (...buttons) => el("span", { class: "tool-group" }, buttons)
/** not in a phone's first row: behind "more" there */
const extra = (node) => (node.classList.add("extra"), node)
/** `view` is asked for on every press, `image` opens a file picker and is optional */
export function formattingToolbar(view, image, equations, code) {
  const run = (command) => () => command(view())
  const more = el("button", { class: "tool more", type: "button", "aria-expanded": "false", onmousedown: (e) => e.preventDefault(), onclick: () => {
    const all = bar.classList.toggle("all")
    more.setAttribute("aria-expanded", String(all))
    more.textContent = all ? "less" : "more"
  } }, "more")
  const bar = el("div", { class: "toolbar", role: "toolbar", "aria-label": "formatting" },
    group(...[1, 2, 3, 4].map((n) => (n === 2 ? (b) => b : extra)(button(`H${n}`, `heading ${n} (ctrl+alt+${n})`, run(md.prefix(() => `${"#".repeat(n)} `)))))),
    group(
      button(el("b", {}, "B"), "bold (ctrl+b)", run(md.wrap("**"))),
      button(el("i", {}, "I"), "italic (ctrl+i)", run(md.wrap("*"))),
      extra(button(el("s", {}, "S"), "strikethrough (ctrl+shift+x)", run(md.wrap("~~")))),
    ),
    group(button("`x`", "inline code (ctrl+`)", run(md.wrap("`", "`", "code"))), button("code", "code block", () => (code ?? (() => askCode(view())))())),
    extra(group(button("math", "math in a line (ctrl+alt+m)", run(md.wrap("$", "$", "x^2"))), button("equation", "equation on its own lines (ctrl+alt+shift+m)", run(md.mathBlock)), equations && button("equations", "recover latex from equation pictures, or write it for one", equations))),
    extra(group(button("spoiler", "inline spoiler (ctrl+alt+h)", run(md.wrap(":spoiler[", "]"))), button("hide block", "spoiler block", run(md.spoilerBlock)))),
    group(button("link", "link (ctrl+k)", run(md.link)), image && button("image", "image", image)),
    extra(group(
      button("quote", "blockquote", run(md.prefix(() => "> "))),
      button("1.", "numbered list", run(md.prefix((i) => `${i + 1}. `))),
      button("•", "bulleted list", run(md.prefix(() => "- "))),
      button("table", "table", run(md.table)),
      button("―", "divider line", run(md.divider)),
    )),
    group(button("↶", "undo (ctrl+z)", run(md.history.undo)), extra(button("↷", "redo (ctrl+y)", run(md.history.redo))), extra(button("keys", "keyboard shortcuts", () => dialog("keyboard shortcuts", el("table", { class: "summary" }, el("tbody", {}, KEYS.map(([what, keys]) => el("tr", {}, el("th", { scope: "row" }, what), el("td", {}, keys))))), [{ label: "close", value: true }])))),
    more,
  )
  return bar
}
