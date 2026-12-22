// What you still want to try. Private, and it counts nowhere until it is solved.
import { act, count, el, $, notice } from "./ui.js"
import { zoneLabel } from "../../src/lib/time.ts"
import { prettyDay } from "./parts.js"
import { picker } from "./competitions.js"
import { modal } from "./save-preview.js"
import { banners, change, load, quick, tabs } from "./practice.js"

const STATUS = { want: "want to try", doing: "in progress", stuck: "stuck", solved: "solved" }
const PRIORITY = [["", "normal"], ["high", "high"], ["low", "low"]]
const ORDER = { status: ["doing", "stuck", "want", "solved"], priority: ["high", undefined, "low"] }
const SOLVED = { counted: "counted", waiting: "counts after the next sync", gone: "its solve was removed" }
const filter = { query: "", status: "open", platform: "all" }

export async function backlogPage() {
  const route = "#/practice/backlog"
  const data = await load()
  if (location.hash !== route) return
  const again = () => (location.hash === route ? backlogPage() : undefined)
  const nameOf = (id) => data.platforms.find((p) => p.id === id)?.name ?? data.unused.find((p) => p.id === id)?.name ?? id
  const platforms = [["", "no platform"], ...data.platforms.map((p) => [p.id, p.name]), ...data.unused.map((p) => [p.id, p.name])]
  const now = (op, text) => quick(op, data, { title: "save this?", text, again })
  const attempt = (e, task) => act(e.currentTarget ?? e.target, "", task)

  async function solve(t) {
    let platform = t.platform ?? ""
    const fields = { day: "", time: "", category: t.category ?? "", difficulty: t.difficulty ?? "" }
    const input = (key, label, props) => el("div", { class: "field" }, el("label", { for: `d-${key}` }, label), el("input", { id: `d-${key}`, ...props, value: fields[key], oninput: (e) => (fields[key] = e.target.value) }))
    const details = el("div", { class: "form" })
    const drawDetails = () => {
      const p = data.platforms.find((x) => x.id === platform)
      details.replaceChildren(...(p?.kind === "synced"
        ? [el("p", { class: "soft" }, `${p.name} is synced. if the solve is there already it is linked to this, otherwise it counts once the sync brings it. nothing is added twice.`)]
        : [el("div", { class: "two" }, input("day", "solved date, if you know it", { placeholder: "dd/mm/yyyy", inputmode: "numeric" }), input("time", `time, ${zoneLabel()}`, { placeholder: "14:05" }), input("category", "category"),
            p?.levels ? el("div", { class: "field" }, el("label", { for: "d-difficulty" }, "difficulty"), picker("difficulty", p.levels.find((l) => l.toLowerCase() === fields.difficulty.toLowerCase()) ?? "", [["", "unknown"], ...p.levels.map((l) => [l, l.toLowerCase()])], (v) => (fields.difficulty = v), { id: "d-difficulty" })) : input("difficulty", "difficulty")),
          el("p", { class: "hint" }, "without a date it still counts, it is only not on the calendar. notes, tags and the link come along.")]))
      if (p?.levels && !p.levels.some((l) => l.toLowerCase() === fields.difficulty.toLowerCase())) fields.difficulty = ""
    }
    drawDetails()
    const sure = await modal(`you solved “${t.name}”`, el("div", { class: "form" },
      el("div", { class: "field" }, el("label", { for: "d-platform" }, "platform"), picker("platform", platform, platforms, (v) => { platform = v; drawDetails() }, { id: "d-platform" })), details),
      { label: "review", wide: true, run: () => { if (!platform) throw new Error("choose the platform, so it can be counted there"); return true } })
    if (!sure) return void (await again())
    await change({ type: "todo-solve", uid: t.uid, platform, ...fields }, data, { title: "mark it solved?", label: "solved it", text: "solved. nice ^^", again })
  }

  async function edit(t) {
    const fields = {}
    const input = (key, label, props = {}) => el("div", { class: "field" }, el("label", { for: `b-${key}` }, label), el("input", { id: `b-${key}`, value: key === "tags" ? (t.tags ?? []).join(", ") : (t[key] ?? ""), ...props, oninput: (e) => (fields[key] = e.target.value) }))
    const sure = await modal(t.name, el("div", { class: "form" },
      input("name", "name", { required: true, autofocus: true }),
      el("div", { class: "two" },
        el("div", { class: "field" }, el("label", { for: "b-platform" }, "platform"), picker("platform", t.platform ?? "", platforms, (v) => (fields.platform = v), { id: "b-platform", disabled: t.status === "solved" })),
        el("div", { class: "field" }, el("label", { for: "b-priority" }, "priority"), picker("priority", t.priority ?? "", PRIORITY, (v) => (fields.priority = v), { id: "b-priority" })),
        input("category", "category"), input("difficulty", "difficulty")),
      el("div", { class: "two" }, input("url", "link", { placeholder: "https://" }), input("tags", "tags", { placeholder: "heap, rop" })),
      el("div", { class: "field" }, el("label", { for: "b-notes" }, "notes, private"), el("textarea", { id: "b-notes", rows: 4, value: t.notes ?? "", oninput: (e) => (fields.notes = e.target.value) })),
      el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: t.revisit, onchange: (e) => (fields.revisit = e.target.checked) }), "worth another look later")), { label: "save", wide: true, run: () => true })
    if (sure && Object.keys(fields).length) await now({ type: "todo-edit", uid: t.uid, fields }, "saved.")
  }

  const list = el("div")
  const row = (t) => el("tr", {},
    el("th", { scope: "row" }, el("button", { class: "section-name", type: "button", disabled: data.pending, onclick: (e) => attempt(e, () => edit(t)) }, t.name),
      t.priority && el("span", { class: "pill" }, `${t.priority} priority`), t.revisit && el("span", { class: "pill" }, "revisit"),
      t.notes && el("span", { class: "faint", title: t.notes }, " · has notes"), t.tags?.length > 0 && el("span", { class: "faint" }, ` · ${t.tags.join(", ")}`)),
    el("td", { "data-label": "platform" }, t.platform ? nameOf(t.platform) : el("span", { class: "faint" }, "none")),
    el("td", { "data-label": "status" }, t.status === "solved" && t.state !== "gone"
      ? el("span", {}, "solved ", el("span", { class: "faint" }, `· ${SOLVED[t.state]}`))
      : picker(`status of ${t.name}`, t.status, Object.entries(STATUS).map(([k, label]) => [k, k === "solved" && t.state === "gone" ? `solved, but ${SOLVED.gone}` : label]), (v) => (v === "solved" ? solve(t) : now({ type: "todo-edit", uid: t.uid, fields: { status: v } }, `“${t.name}” is ${STATUS[v]}.`)).catch((e) => notice(e.message, true)), { class: "small", disabled: data.pending })),
    el("td", { "data-label": "added" }, prettyDay(t.created)),
    el("td", { class: "end" }, t.url && el("a", { href: t.url, target: "_blank", rel: "noreferrer", "aria-label": `open ${t.name} on its website` }, "open ↗"), " ",
      t.status !== "solved" && el("button", { class: "btn small lav", type: "button", disabled: data.pending, onclick: (e) => attempt(e, () => solve(t)) }, "solved it"), " ",
      el("button", { class: "back", type: "button", disabled: data.pending, "aria-label": `remove ${t.name}`, onclick: (e) => attempt(e, () => now({ type: "todo-remove", uids: [t.uid] }, "removed from the backlog.")) }, "remove")))
  function draw() {
    const q = filter.query.trim().toLowerCase()
    const place = (key, t) => ORDER[key].indexOf(t[key])
    const shown = data.backlog
      .filter((t) => (filter.status === "all" ? true : filter.status === "open" ? t.status !== "solved" : filter.status === "revisit" ? t.revisit : t.status === filter.status))
      .filter((t) => filter.platform === "all" || (t.platform ?? "") === filter.platform)
      .filter((t) => !q || `${t.name} ${(t.tags ?? []).join(" ")} ${t.category ?? ""} ${t.notes ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => place("priority", a) - place("priority", b) || place("status", a) - place("status", b) || b.created.localeCompare(a.created) || a.name.localeCompare(b.name))
    list.replaceChildren(shown.length ? el("table", { class: "records" },
      el("thead", {}, el("tr", {}, ["challenge", "platform", "status", "added", ""].map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, shown.map(row)))
      : el("p", { class: "empty" }, data.backlog.length ? (filter.status === "open" && !q && filter.platform === "all" ? "everything in here is solved ^^" : "nothing matches that.") : "nothing saved for later. saw something fun? put it here ^^"))
  }
  draw()

  const adding = { platform: filter.platform === "all" ? "" : filter.platform, priority: "" }
  const names = el("textarea", { id: "todo-names", rows: 2, placeholder: "one per line" })
  const add = el("button", { class: "btn solid", type: "submit", disabled: data.pending }, "add to backlog")
  const used = [...new Set(data.backlog.map((t) => t.platform ?? ""))]
  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", {}, el("h1", {}, "practice"),
      el("p", { class: "soft" }, `${count(data.backlog.filter((t) => t.status !== "solved").length, "thing")} to try. nothing here is public or counted, until you solve it.`)),
    banners(data, again), tabs(data, route),
    el("form", { class: "todo-add", onsubmit: (e) => {
      e.preventDefault()
      const rows = names.value.split("\n").map((n) => n.trim()).filter(Boolean).map((name) => ({ name, ...adding }))
      if (rows.length) act(add, "", () => now({ type: "todo-add", rows }, `${count(rows.length, "thing")} to try.`))
    } },
      el("div", { class: "field grow" }, el("label", { for: "todo-names" }, "want to try"), names),
      el("div", { class: "field" }, el("label", { for: "todo-platform" }, "platform"), picker("platform for the new ones", adding.platform, platforms, (v) => (adding.platform = v), { id: "todo-platform" })),
      el("div", { class: "field" }, el("label", { for: "todo-priority" }, "priority"), picker("priority for the new ones", "", PRIORITY, (v) => (adding.priority = v), { id: "todo-priority" })), add),
    data.backlog.length > 0 && el("div", { class: "filters flat" },
      el("input", { type: "search", placeholder: "search name, tag or note", "aria-label": "search the backlog", value: filter.query, oninput: (e) => { filter.query = e.target.value; draw() } }),
      picker("show", filter.status, [["open", "not solved yet"], ...Object.entries(STATUS), ["revisit", "to revisit"], ["all", "everything"]], (v) => { filter.status = v; draw() }),
      picker("platform", filter.platform, [["all", "every platform"], ...used.map((p) => [p, p ? nameOf(p) : "no platform"])], (v) => { filter.platform = v; draw() })),
    list))
}
