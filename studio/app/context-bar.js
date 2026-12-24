// A small strip at the foot of the text, only when the cursor is in something
// that has settings of its own. It lies over the text, so nothing jumps.
import { contextAt, setAlt, setCaption, setLanguage, tableEdit } from "./context.js"
import { mathNode } from "./equations.js"
import { el, remember } from "./ui.js"

const LANGUAGES = ["python", "bash", "js", "ts", "c", "cpp", "java", "php", "html", "css", "sql", "json", "yaml", "powershell", "asm", "rust", "go", "sage", "text"]
const LAST = "studio-code-language"
export const lastLanguage = () => remember.get(LAST, "")

/** `crop` opens a picture where it can be cropped or covered */
export function contextBar(view, { crop }) {
  const node = el("div", { class: "context-bar", role: "group", "aria-label": "settings for what the cursor is in", hidden: true,
    onkeydown: (e) => { if (e.key === "Escape" || (e.key === "Enter" && e.target.tagName === "INPUT")) { e.preventDefault(); e.stopPropagation(); view.focus() } } })
  let shown = ""

  // read again at every change: the text has moved on since the strip was drawn
  const now = () => contextAt(view.state.doc.toString(), view.state.selection.main.head)
  const change = (kind, make) => {
    const found = now()
    if (found?.kind !== kind) return
    const changes = make(found, view.state.doc.toString())
    if (changes) view.dispatch({ changes, userEvent: "input" })
  }
  const input = (label, value, oninput, props = {}) => el("label", { class: "context-field" }, el("span", {}, label), el("input", { autocomplete: "off", value, oninput: (e) => oninput(e.target.value), ...props }))
  const act = (words, run, name = words) => el("button", { class: "tool", type: "button", "aria-label": name, onmousedown: (e) => e.preventDefault(), onclick: run }, words)

  const draw = {
    image: (found) => [
      input("alt text", found.alt, (value) => change("image", (i) => setAlt(i, value)), { placeholder: "what the picture shows" }),
      input("caption", found.caption?.text ?? "", (value) => change("image", (i, text) => setCaption(text, i, value)), { placeholder: "optional" }),
      found.ref.startsWith("./assets/") && act("crop or cover", () => crop(found.ref)),
    ],
    code: (found) => [
      input("language", found.lang, (value) => {
        remember.set(LAST, value.trim())
        change("code", (c) => setLanguage(c, value))
      }, { list: "context-languages", placeholder: "python" }),
      el("datalist", { id: "context-languages" }, LANGUAGES.map((l) => el("option", { value: l }))),
    ],
    table: () => [
      el("span", { class: "faint" }, "table · tab moves between cells"),
      ...[["+ row", "row"], ["+ column", "column"], ["− row", "no-row"], ["− column", "no-column"]].map(([words, what]) =>
        act(words, () => change("table", (t, text) => tableEdit(text, t, what)), `${words.startsWith("+") ? "add" : "remove"} ${what.replace("no-", "")}`)),
    ],
    math: (found) => [el("div", { class: "context-math" }, mathNode(found.tex, found.display))],
  }

  function update() {
    const found = now()
    // while you type in the strip itself, it stays as it is
    if (node.contains(document.activeElement)) return
    const key = found ? `${found.kind}:${view.state.doc.lineAt(view.state.selection.main.head).number}:${found.tex ?? found.ref ?? found.lang ?? ""}:${found.alt ?? ""}:${found.caption?.text ?? ""}` : ""
    if (key === shown) return
    shown = key
    node.hidden = !found
    node.replaceChildren(...(found ? draw[found.kind](found).filter(Boolean) : []))
  }
  node.addEventListener("focusout", () => setTimeout(update))
  return { node, update }
}
