// Practice solves, one or many: paste or type, see what each row is, then save it all or nothing.
import { act, confirmation, count, el, $, go, send } from "./ui.js"
import { picker } from "./competitions.js"
import { entryTable, SAME } from "./entry-table.js"
import { review, savedNotice } from "./save-preview.js"
import { COVERED, load, moveTo, platformPage } from "./practice.js"
import { emptyRow, isBlank, parsePractice } from "../services/practice/rows.ts"

const HEADS = { name: "challenge", category: "category", difficulty: "difficulty", day: "solved date", time: "time", url: "link", tags: "tags", notes: "private notes" }
const MORE = ["time", "url", "tags", "notes"]
const HINTS = { name: "challenge or lab", category: "", difficulty: "", day: "dd/mm/yyyy", time: "14:05", url: "https://", tags: "", notes: "" }
const blank = () => ({ row: emptyRow() })

export async function addPracticePage(id) {
  const route = id ? `#/platform/${id}/add` : "#/practice/add"
  let data = await load()
  if (location.hash !== route) return
  const choices = () => data.platforms.filter((p) => p.kind !== "synced" && !p.lost)
  if (data.pending || (id && !choices().some((p) => p.id === id))) return go("#/practice")

  // half a table survives a reload, a lock and a look at another page, in this tab only
  const key = `studio-practice:${id ?? ""}`
  const kept = JSON.parse(sessionStorage.getItem(key) ?? "null")
  const { rows } = kept ?? { rows: [blank(), blank(), blank()] }
  let { target, from, more, covered } = kept ?? { target: id ?? choices()[0]?.id ?? "", from: undefined, more: false, covered: "" }
  if (!choices().some((p) => p.id === target)) target = id ?? choices()[0]?.id ?? ""
  let timer, latest = 0
  const platform = () => data.platforms.find((p) => p.id === target)

  const remember = () => (filled().length ? sessionStorage.setItem(key, JSON.stringify({ rows, target, from, more, covered })) : sessionStorage.removeItem(key))
  const op = () => ({ type: "add", platform: target, from, ...(covered && { covered }), rows: filled().map(({ row, decision, covered }) => ({ row, ...(decision && { decision }), ...(covered && { covered }) })) })

  const summary = el("p", { class: "grow", role: "status" })
  const save = el("button", { class: "btn solid", type: "button", disabled: true, onclick: () => act(save, "", async () => {
    const done = await review(op(), data.base, `save ${count(filled().length, "row")}?`, "save", "practice").catch(async (error) => {
      // someone else saved first: read again, your rows stay
      if (error.status === 409) { data = await load(); check() }
      throw error
    })
    if (!done) return
    sessionStorage.removeItem(key)
    await moveTo(`#/platform/${done.opened}`)
    savedNotice("saved. nice work ^^", done, () => platformPage(done.opened))
  }) }, "review and save")
  const changed = () => { remember(); clearTimeout(timer); timer = setTimeout(check, 300) }

  /** the server says what every row is; the same rules save it */
  async function check() {
    const mine = ++latest
    const sent = filled()
    const say = (text, ok) => { summary.textContent = text; save.disabled = !ok }
    if (!sent.length) { table.show(new Map()); return say("nothing in the table yet.") }
    if (!target) return say("add a platform first.")
    let answer
    try {
      answer = await send("/api/practice/plan", { op: op(), base: data.base })
    } catch (error) {
      if (error.status === 409) {
        data = await load()
        return mine === latest && check()
      }
      return mine === latest && say(error.message)
    }
    if (mine !== latest || !document.contains(summary)) return
    const { preview } = answer
    table.show(new Map(preview.rows.map((r) => [sent[r.index].at, r])))
    const n = (state) => preview.rows.filter((r) => r.state === state).length
    const [moved] = preview.platforms
    say([n("new") && `${n("new")} new`, n("fill") && `${n("fill")} filled in`, n("skip") && `${n("skip")} skipped`, n("decide") && `${n("decide")} for you to decide`, n("wrong") && `${n("wrong")} to correct`].filter(Boolean).join(" · ") +
      (moved ? ` · ${moved.name} ${moved.before} → ${moved.after}` : n("new") ? ` · ${platform().name} stays at ${platform().total}` : ""), !answer.empty && !preview.errors.length)
  }

  const table = entryTable({
    rows, blank, isBlank, heads: HEADS, hints: HINTS, changed,
    columns: () => ["name", "category", "difficulty", "day", ...(more || rows.some((r) => MORE.some((c) => r.row[c])) ? MORE : [])],
    control: (c, r, label) => {
      const { levels } = platform() ?? {}
      if (c !== "difficulty" || !levels) return
      const text = r.row.difficulty.trim()
      const known = levels.find((l) => l.toLowerCase() === text.toLowerCase())
      return picker(label, known ?? text, [["", "unknown"], ...(text && !known ? [[text, `${text}?`]] : []), ...levels.map((l) => [l, l.toLowerCase()])], (v) => { r.row.difficulty = v; changed() })
    },
    take: (text, at) => take(text, at),
    answer: (r, { state, ask }, at) => {
      if (ask === "covered" || (state === "new" && r.covered)) return picker(`is row ${at + 1} in the total?`, r.covered ?? "", COVERED, (v) => { r.covered = v; changed() }, { class: "small" })
      return (state !== "new" || r.decision) && picker(`what is row ${at + 1}?`, r.decision ?? (state === "skip" ? "skip" : ""), SAME(state), (v) => { r.decision = v; changed() }, { class: "small" })
    },
    drawn: (cols) => (moreButton.hidden = cols.length > 4),
  })
  const { filled } = table

  const told = el("p", { class: "hint", role: "status" })
  const paste = el("textarea", { id: "paste", rows: 4, placeholder: "Blind SQLi    SQL injection    practitioner    25/10/2026\nReflected XSS    XSS    apprentice", onpaste: (e) => {
    const text = e.clipboardData.getData("text/plain")
    if (!text.includes("\n") || paste.value.trim()) return
    e.preventDefault()
    take(text)
  } })
  function take(text, at = table.firstBlank()) {
    const { rows: found, ignored } = parsePractice(text)
    if (!found.length) return void (told.textContent = "there are no rows in that.")
    from = "table"
    table.put(at, found.map((row) => ({ row })))
    paste.value = ""
    told.textContent = `${count(found.length, "row")} read into the table${ignored.length ? `. left out: ${ignored.join(", ")}` : ""}. nothing is saved yet.`
  }
  const chooser = el("input", { type: "file", accept: ".csv,.tsv,.txt", hidden: true, onchange: async (e) => {
    const [file] = e.target.files
    e.target.value = ""
    if (!file) return
    if (file.size > 5 * 1024 * 1024) return void (told.textContent = "this file is larger than 5 MB.")
    take(await file.text())
  } })

  /* the same for many rows */
  const set = { category: "", difficulty: "", day: "", all: false }
  const fill = el("div", { class: "batch" })
  const known = el("datalist", { id: "known-categories" })
  const total = el("div", { class: "field" })
  /** what depends on the platform */
  function drawPlatform() {
    const p = platform()
    known.replaceChildren(...[...new Set((p?.items ?? []).map((i) => i.category))].sort().map((c) => el("option", { value: c })))
    set.difficulty = ""
    fill.replaceChildren(el("span", { class: "hint" }, "for every row"),
      el("input", { class: "small", list: "known-categories", placeholder: "category", "aria-label": "category for every row", value: set.category, oninput: (e) => (set.category = e.target.value.trim()) }),
      p?.levels ? picker("difficulty for every row", "", [["", "difficulty…"], ...p.levels.map((l) => [l, l.toLowerCase()])], (v) => (set.difficulty = v), { class: "small" })
        : el("input", { class: "small", placeholder: "difficulty", "aria-label": "difficulty for every row", oninput: (e) => (set.difficulty = e.target.value.trim()) }),
      el("input", { class: "small", placeholder: "dd/mm/yyyy", "aria-label": "date for every row", value: set.day, oninput: (e) => (set.day = e.target.value.trim()) }),
      picker("which rows", set.all ? "all" : "", [["", "only where it is empty"], ["all", "replace all"]], (v) => (set.all = v === "all"), { class: "small" }),
      el("button", { class: "btn small", type: "button", onclick: () => {
        for (const { row } of rows) {
          if (isBlank(row)) continue
          for (const c of ["category", "difficulty", "day"]) if (set[c] && (set.all || !row[c].trim())) row[c] = set[c]
        }
        table.draw()
        changed()
      } }, "fill in"))
    const open = p?.own === undefined ? 0 : p.total - p.listed
    if (open <= 0) covered = ""
    total.hidden = open <= 0
    total.replaceChildren(...(open > 0 ? [el("label", { for: "covered" }, `${p.name} has a total of ${p.total}, and ${open} of those ${open === 1 ? "is" : "are"} not listed`),
      picker("are these part of the total?", covered, [["", "decide per row whether it is one of them"], ["in", "all of these are in that total already"], ["new", "all of these are new, add them to it"]], (v) => { covered = v; changed() }, { id: "covered" })] : []))
  }
  const moreButton = el("button", { class: "back", type: "button", onclick: () => { more = true; table.draw(); changed() } }, "more columns")
  const here = data.platforms.find((p) => p.id === id)

  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go(id ? `#/platform/${id}` : "#/practice") }, here ? `← ${here.name}` : "← practice"), el("h1", {}, "add practice solves"),
      el("p", { class: "soft" }, "one or a hundred. nothing is saved before you have seen what changes, and the names stay private.")),
    !id && el("div", { class: "field" }, el("label", { for: "target" }, "platform"),
      choices().length ? picker("platform", target, choices().map((p) => [p.id, p.name]), (v) => { target = v; for (const r of rows) { delete r.decision; delete r.covered } drawPlatform(); table.draw(); changed() }, { id: "target" }) : el("p", { class: "empty" }, "no platform you can add to yet."),
      el("p", { class: "hint" }, "synced platforms are not in this list: their solves arrive with the sync. ", el("a", { href: "#/practice/new" }, "add another platform"))),
    el("div", { class: "field" }, el("label", { for: "paste" }, "paste from a spreadsheet, a csv, or just the names"), paste,
      el("div", { class: "mini-actions" }, el("button", { class: "btn small", type: "button", onclick: () => take(paste.value) }, "put in the table"),
        el("button", { class: "btn small", type: "button", onclick: () => chooser.click() }, "open a csv or tsv file"), chooser, told)),
    total, known,
    el("div", { class: "stack tight" }, fill, table.node, el("div", { class: "mini-actions" }, el("button", { class: "btn small", type: "button", onclick: table.more }, "add a row"), moreButton,
      el("span", { class: "hint" }, "only a name is needed. an unknown date stays empty, and then it is not on the calendar."))),
    el("div", { class: "publish-bar" }, summary, el("button", { class: "btn", type: "button", onclick: async () => {
        if (filled().length > 2 && !(await confirmation("clear the table?", `${count(filled().length, "row")} go. nothing of it was saved.`, "clear it"))) return
        from = undefined
        told.textContent = ""
        table.clear()
      } }, "clear the table"), save)))
  drawPlatform()
  table.draw()
  if (kept && filled().length) told.textContent = "this is the table you left here."
  check()
}
