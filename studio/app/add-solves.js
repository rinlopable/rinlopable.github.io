// Many solves at once: paste or type, see what each row is, correct it, then save it all or nothing.
import { act, confirmation, count, el, $, go, send } from "./ui.js"
import { competitionPage, load, picker, SOLVE_CATEGORIES } from "./competitions.js"
import { review, savedNotice } from "./save-preview.js"
import { emptyRow, isBlank, parsePaste, rowOf } from "../services/competitions/rows.ts"
import { categoryNamed } from "../../src/lib/categories.ts"
import { readCtfd } from "../../src/lib/ctfd.ts"

const HEADS = { name: "challenge", category: "category", day: "solved date", time: "time", points: "points", difficulty: "difficulty", author: "author", tags: "tags" }
const MORE = ["time", "difficulty", "author", "tags"]
const HINTS = { day: "dd/mm/yyyy", time: "14:05", points: "", name: "challenge name" }
const blank = () => ({ row: emptyRow() })

export async function addSolvesPage(id) {
  const route = id ? `#/competition/${id}/add` : "#/competitions/add"
  let data = await load()
  if (location.hash !== route) return
  if (data.pending || data.lost) return go("#/competitions")
  if (id && !data.events.some((e) => e.id === id)) return go("#/competitions")

  // half a table survives a reload, a lock and a look at another page, in this tab only
  const key = `studio-solves:${id ?? ""}`
  const kept = JSON.parse(sessionStorage.getItem(key) ?? "null")
  let { rows, target, name, from, more } = kept ?? { rows: [blank(), blank(), blank()], target: id ?? data.events[0]?.id ?? "", name: "", from: undefined, more: false }
  if (target && !data.events.some((e) => e.id === target)) target = ""
  const cells = []
  let timer, latest = 0

  const filled = () => rows.map((r, at) => ({ ...r, at })).filter((r) => !isBlank(r.row))
  const remember = () => (filled().length || name ? sessionStorage.setItem(key, JSON.stringify({ rows, target, name, from, more })) : sessionStorage.removeItem(key))
  const op = () => {
    const sent = filled().map(({ row, ref, decision }) => ({ row, ...(ref !== undefined && { ref }), ...(decision && { decision }) }))
    return target ? { type: "add", event: target, rows: sent, from } : { type: "create", fields: { name }, rows: sent, from }
  }

  const summary = el("p", { class: "grow", role: "status" })
  const save = el("button", { class: "btn solid", type: "button", disabled: true, onclick: () => act(save, "", async () => {
    const done = await review(op(), data.base, `save ${count(filled().length, "row")}?`).catch(async (error) => {
      // someone else saved first: read again, your rows stay
      if (error.status === 409) { data = await load(); check() }
      throw error
    })
    if (!done) return
    sessionStorage.removeItem(key)
    history.replaceState(null, "", "/#/competitions")
    location.hash = `#/competition/${done.opened}`
    // the page is drawn by the route; the message follows it
    const wait = setInterval(() => {
      if (!$("#main .records, #main .empty") || $(".solve-table")) return
      clearInterval(wait)
      savedNotice("saved. nice work ^^", done, () => competitionPage(done.opened))
    }, 50)
    setTimeout(() => clearInterval(wait), 5000)
  }) }, "review and save")

  const changed = () => { remember(); clearTimeout(timer); timer = setTimeout(check, 300) }

  /** the server says what every row is; the same rules save it */
  async function check() {
    const mine = ++latest
    const sent = filled()
    const say = (text, ok) => { summary.textContent = text; save.disabled = !ok }
    if (!sent.length) { cells.forEach((c) => c?.({})); return say("nothing in the table yet.") }
    if (!target && !name.trim()) return say("give the new competition a name first.")
    let answer
    try {
      answer = await send("/api/competitions/plan", { op: op(), base: data.base })
    } catch (error) {
      if (error.status === 409) {
        data = await load()
        return mine === latest && check()
      }
      return mine === latest && say(error.message)
    }
    if (mine !== latest || !document.contains(summary)) return
    const { preview } = answer
    const states = new Map(preview.rows.map((r) => [sent[r.index].at, r]))
    cells.forEach((update, at) => update?.(states.get(at) ?? {}))
    const n = (state) => preview.rows.filter((r) => r.state === state).length
    const [before, after] = preview.totals.competitions
    say([n("new") && `${n("new")} new`, n("fill") && `${n("fill")} filled in`, n("skip") && `${n("skip")} skipped`, n("decide") && `${n("decide")} for you to decide`, n("wrong") && `${n("wrong")} to correct`].filter(Boolean).join(" · ") +
      (before === after ? "" : ` · competition solves ${before} → ${after}`), !answer.empty || preview.errors.length > 0)
    save.disabled = answer.empty || preview.errors.length > 0
  }

  const box = el("div", { class: "solve-table" })
  const columns = () => ["name", "category", "day", "points", ...(more || rows.some((r) => MORE.some((c) => r.row[c])) ? MORE : [])]

  /** rows land where you paste them, in place of empty ones */
  function put(at, found) {
    let end = at
    while (end < rows.length && isBlank(rows[end].row)) end++
    rows.splice(at, Math.min(end - at, found.length), ...found)
    if (!isBlank(rows.at(-1).row)) rows.push(blank())
    draw()
    changed()
  }

  function draw() {
    const cols = columns()
    cells.length = 0
    const line = (r, at) => {
      const state = el("td", { class: "row-state", "aria-live": "polite" })
      const inputs = {}
      const control = (c) => {
        const label = `${HEADS[c]}, row ${at + 1}`
        if (c === "category") {
          const known = categoryNamed(r.row.category)
          const text = r.row.category.trim()
          return picker(label, known ?? text, [["", "…"], ...(text && !known ? [[text, `${text}?`]] : []), ...SOLVE_CATEGORIES], (v) => { r.row.category = v; changed() })
        }
        return el("input", { "aria-label": label, value: r.row[c], placeholder: HINTS[c], oninput: (e) => { r.row[c] = e.target.value; delete r.decision; if (at === rows.length - 1 && !isBlank(r.row)) { rows.push(blank()); body.append(line(rows.at(-1), rows.length - 1)) } changed() },
          onpaste: (e) => {
            const text = e.clipboardData.getData("text/plain")
            if (!/[\n\t]/.test(text.trim())) return
            e.preventDefault()
            take(text, at)
          } })
      }
      cells[at] = ({ state: is, problems = {}, why, recorded }) => {
        for (const c of cols) {
          inputs[c].setAttribute("aria-invalid", String(Boolean(problems[c])))
          inputs[c].title = problems[c] ?? ""
        }
        state.dataset.state = is ?? ""
        const answer = ["skip", "decide", "fill"].includes(is) || (is === "new" && r.decision)
        // keep the menu while you are in it
        if (answer && state.querySelector("select") === document.activeElement) return state.querySelector("p")?.replaceChildren(why ?? "")
        state.replaceChildren(...(is === "wrong" ? [el("span", { class: "problem" }, Object.entries(problems).map(([c, text]) => `${HEADS[c]}: ${text}`).join("; "))]
          : answer ? [picker(`what is row ${at + 1}?`, r.decision ?? (is === "skip" ? "skip" : ""), [...(is === "decide" ? [["", "is it the same?"]] : []), ["skip", "same, skip it"], ["fill", "same, fill in what is missing"], ["add", "different, add it"]], (v) => { r.decision = v; changed() }, { class: "small" }), why ? el("p", { class: "hint" }, `${why}: ${recorded}`) : ""]
          : [is === "new" ? el("span", { class: "ok" }, "new") : ""]))
      }
      return el("tr", {}, cols.map((c) => el("td", { class: `c-${c}`, "data-label": HEADS[c] }, (inputs[c] = control(c)))), state,
        el("td", { class: "end" }, el("button", { class: "tiny", type: "button", "aria-label": `remove row ${at + 1}`, title: "remove this row", onclick: () => { rows.splice(at, 1); if (!rows.length) rows.push(blank()); draw(); changed() } }, "×")))
    }
    const body = el("tbody", {}, rows.map(line))
    box.replaceChildren(el("table", { class: "records entry" }, el("thead", {}, el("tr", {}, cols.map((c) => el("th", { scope: "col" }, HEADS[c])), el("th", { scope: "col" }, "what it is"), el("th", {}, el("span", { class: "sr" }, "remove")))), body))
    moreButton.hidden = cols.length > 4
  }

  const told = el("p", { class: "hint", role: "status" })
  const paste = el("textarea", { id: "paste", rows: 4, placeholder: "Paper Boat    crypto    25/10/2026    100\nGlass Key     misc      25/10/2026    200", onpaste: (e) => {
    const text = e.clipboardData.getData("text/plain")
    if (!text.includes("\n") || paste.value.trim()) return
    e.preventDefault()
    take(text)
  } })
  function take(text, at = rows.findIndex((r) => isBlank(r.row)), source = "table") {
    const { rows: found, ignored } = parsePaste(text)
    if (!found.length) return void (told.textContent = "there are no rows in that.")
    from = from && from !== source ? "table" : source
    put(at < 0 ? rows.length : at, found.map((row) => ({ row })))
    paste.value = ""
    told.textContent = `${count(found.length, "row")} read into the table${ignored.length ? `. left out: ${ignored.join(", ")}` : ""}. nothing is saved yet.`
  }

  /* a file is read here in the browser; it is not sent anywhere */
  const people = el("div")
  async function open(file) {
    people.replaceChildren()
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("this file is larger than 5 MB.")
      const text = await file.text()
      if (!/^\s*[{[]/.test(text)) return take(text)
      let json
      try { json = JSON.parse(text) } catch { throw new Error("this file is not complete JSON.") }
      const { people: found, team } = readCtfd(json, data.today)
      if (!found.length) throw new Error("there are no solves in this file.")
      people.replaceChildren(el("div", { class: "solve-pick" },
        el("p", {}, team ? "this file has solves of several people. which ones are yours?" : found[0].name ? "are these your own solves?" : "this file does not say who solved these. are they yours?"),
        el("p", { class: "hint" }, "a team's solves are not all yours, so studio never decides this. whatever you take, you can still remove rows."),
        el("ul", {}, found.map((p) => el("li", {}, el("span", { class: "grow" }, p.name ?? "nobody named", " ", el("span", { class: "faint" }, `· ${count(p.solves.length, "solve")}: ${p.solves.slice(0, 3).map((s) => s.name).join(", ")}${p.solves.length > 3 ? "…" : ""}`)),
          el("button", { class: "btn small lav", type: "button", onclick: () => {
            people.replaceChildren()
            from = "ctfd"
            put(Math.max(0, rows.findIndex((r) => isBlank(r.row))), p.solves.map((s) => ({ row: rowOf(s), ...(s.ref !== undefined && { ref: s.ref }) })))
            told.textContent = `${count(p.solves.length, "solve")} read into the table. nothing is saved yet.`
          } }, "these are mine")))),
        el("button", { class: "back", type: "button", onclick: () => people.replaceChildren() }, "none of them")))
    } catch (error) {
      told.textContent = error.message
    }
  }
  const chooser = el("input", { type: "file", accept: ".json,.csv,.tsv,.txt", hidden: true, onchange: (e) => { const [file] = e.target.files; e.target.value = ""; if (file) open(file) } })

  /* the same for many rows */
  const set = { category: "", day: "", all: false }
  const fill = el("div", { class: "batch" }, el("span", { class: "hint" }, "for every row"),
    picker("category for every row", "", [["", "category…"], ...SOLVE_CATEGORIES], (v) => (set.category = v), { class: "small" }),
    el("input", { class: "small", placeholder: "dd/mm/yyyy", "aria-label": "date for every row", oninput: (e) => (set.day = e.target.value.trim()) }),
    picker("which rows", "", [["", "only where it is empty"], ["all", "replace all"]], (v) => (set.all = v === "all"), { class: "small" }),
    el("button", { class: "btn small", type: "button", onclick: () => {
      for (const { row } of rows) {
        if (isBlank(row)) continue
        for (const c of ["category", "day"]) if (set[c] && (set.all || !row[c].trim())) row[c] = set[c]
      }
      draw()
      changed()
    } }, "fill in"))
  const moreButton = el("button", { class: "back", type: "button", onclick: () => { more = true; draw(); changed() } }, "more columns")

  const nameField = el("div", { class: "field", hidden: Boolean(target) }, el("label", { for: "new-name" }, "its name"), el("input", { id: "new-name", value: name, placeholder: "Schematics CTF 2026", oninput: (e) => { name = e.target.value; changed() } }))
  const event = data.events.find((e) => e.id === id)
  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go(id ? `#/competition/${id}` : "#/competitions") }, event ? `← ${event.name}` : "← competitions"), el("h1", {}, "add solves"),
      el("p", { class: "soft" }, "one or a hundred. nothing is saved before you have seen what changes.")),
    !id && el("div", { class: "two" }, el("div", { class: "field" }, el("label", { for: "target" }, "competition"),
      picker("competition", target, [...data.events.map((e) => [e.id, e.name]), ["", "a new competition…"]], (v) => { target = v; nameField.hidden = Boolean(v); for (const r of rows) delete r.decision; changed() }, { id: "target" })), nameField),
    el("div", { class: "field" }, el("label", { for: "paste" }, "paste from a spreadsheet, a csv, or just the titles"), paste,
      el("div", { class: "mini-actions" }, el("button", { class: "btn small", type: "button", onclick: () => take(paste.value) }, "put in the table"),
        el("button", { class: "btn small", type: "button", onclick: () => chooser.click() }, "open a csv or ctfd file"), chooser, told)),
    people,
    el("div", { class: "stack tight" }, fill, box, el("div", { class: "mini-actions" }, el("button", { class: "btn small", type: "button", onclick: () => { rows.push(blank()); draw(); box.querySelector("tbody tr:last-child input").focus() } }, "add a row"), moreButton,
      el("span", { class: "hint" }, "only a name and a category are needed. an unknown date stays empty."))),
    el("div", { class: "publish-bar" }, summary, el("button", { class: "btn", type: "button", onclick: async () => {
        if (filled().length > 2 && !(await confirmation("clear the table?", `${count(filled().length, "row")} go. nothing of it was saved.`, "clear it"))) return
        rows = [blank(), blank(), blank()]
        from = undefined
        told.textContent = ""
        draw()
        changed()
      } }, "clear the table"), save)))
  draw()
  if (kept && filled().length) told.textContent = "this is the table you left here."
  check()
}
