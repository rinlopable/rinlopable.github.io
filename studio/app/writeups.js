// The write-up list and the "new write-up" form.
import { keep, publishable, selection } from "./batch.js"
import { act, ago, api, art, confirmation, count, drawing, el, $, go, menu, moveTo, notice, section, send, when } from "./ui.js"
import { statePill } from "./publishing.js"
import { pickMarkdown } from "./quick.js"
import { slugOf } from "../services/import/sections.ts"
import { prefs } from "./prefs.js"

export const CATEGORIES = { crypto: "crypto", rev: "reverse", web: "web", forensics: "forensics", pwn: "pwn", misc: "misc", notes: "notes" }

export const categoryPicker = (selected, onchange) =>
  el(
    "div",
    { class: "cats", role: "radiogroup", "aria-label": "category" },
    Object.entries(CATEGORIES).map(([key, label]) =>
      el(
        "label",
        { class: "cat-pick" },
        el("input", { type: "radio", name: "category", value: key, checked: key === selected, onchange: () => onchange(key) }),
        drawing("icon", art.icons[key]),
        label,
      ),
    ),
  )

// selecting is off until you ask for it, and stays on while something is selected
let picking = false

// kept while you move around, gone when the tab closes
const filter = { query: "", status: "all", event: "all", category: "all", sort: "edited" }

const select = (label, value, options, onchange) =>
  el(
    "select",
    { "aria-label": label, onchange: (e) => onchange(e.target.value) },
    options.map(([key, text]) => el("option", { value: key, selected: key === value }, text)),
  )

/** the day something happened, for sorting by date; unknown goes last */
const dated = (w) => w.solved ?? w.published ?? w.written ?? ""

const STATUS = [
  ["all", "every status", () => true],
  ["draft", "private drafts", (w) => w.status === "draft"],
  ["published", "published", (w) => w.status === "published"],
  ["changes", "changes not published", (w) => w.working],
  ["waiting", "waiting to push", (w) => w.stands?.state === "waiting" || w.stands?.state === "unpublishing"],
  ["live", "live is different or missing", (w) => ["different", "missing", "online"].includes(w.stands?.live?.state)],
]
const SORTS = [["edited", "last edited"], ["date", "solved or published date"], ["title", "title"]]

export async function writeupsPage() {
  const [data, where] = await Promise.all([api("/api/writeups"), api("/api/publishing").catch(() => null)])
  const stands = new Map(where?.articles.map((a) => [a.id, a]) ?? [])
  for (const w of data.writeups) w.stands = stands.get(w.id)
  const events = [...new Map(data.writeups.map((w) => [w.group.slug, w.group.name]))].sort((a, b) => a[1].localeCompare(b[1]))
  if (filter.event !== "all" && !events.some(([slug]) => slug === filter.event)) filter.event = "all"
  const list = el("div")
  const picked = selection()
  for (const id of picked) if (!data.writeups.some((w) => w.id === id && publishable(w))) picked.delete(id)
  keep(picked)
  if (picked.size) picking = true
  let visible = []

  const bar = el("div", { class: "publish-bar pick-bar", role: "region", "aria-label": "selection" })
  function tallyPicked() {
    bar.hidden = !picking
    if (!picking) return
    const can = visible.filter(publishable)
    const hidden = [...picked].filter((id) => !visible.some((w) => w.id === id)).length
    const button = (label, onclick, props = {}) => el("button", { class: "btn", type: "button", onclick, ...props }, label)
    bar.replaceChildren(
      el("span", { role: "status", id: "picked-count" }, `${picked.size} selected${hidden ? ` · ${hidden} not shown by these filters` : ""}`),
      button(`select all shown (${can.length})`, () => choose(can, true), { id: "pick-all", disabled: !can.length || can.every((w) => picked.has(w.id)) }),
      button("clear", () => choose(data.writeups, false), { id: "pick-clear", disabled: !picked.size }),
      el("span", { class: "grow" }),
      button("done", () => { picking = false; choose(data.writeups, false) }),
      el("button", { class: "btn solid", type: "button", id: "pick-review", disabled: !picked.size, onclick: () => go("#/batch") }, `review ${picked.size || ""}`.trim()),
    )
  }
  function choose(writeups, on) {
    for (const w of writeups) picked[on ? "add" : "delete"](w.id)
    keep(picked)
    draw()
  }

  function draw() {
    const q = filter.query.trim().toLowerCase()
    const wanted = STATUS.find(([key]) => key === filter.status)[2]
    const shown = data.writeups
      .filter((w) => wanted(w) && (filter.event === "all" || w.group.slug === filter.event) && (filter.category === "all" || w.category === filter.category))
      .filter((w) => !q || `${w.title} ${w.group.name} ${w.stands?.solve ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => (filter.sort === "date" ? dated(b).localeCompare(dated(a)) : filter.sort === "edited" ? b.edited.localeCompare(a.edited) : 0) || a.title.localeCompare(b.title))
    visible = shown
    list.replaceChildren(section("write-ups", shown.length, shown.length ? el("ul", { class: picking ? "shelf picking" : "shelf" }, shown.map(row))
      : el("p", { class: "empty" }, data.writeups.length ? "nothing matches that." : "nothing written yet. let's start ^^")))
    tallyPicked()
  }

  // on a phone the four choices are one button, which says how many are set
  const summary = el("summary", { class: "btn" })
  const tally = () => {
    const set = [filter.status !== "all", filter.event !== "all", filter.category !== "all", filter.sort !== "edited"].filter(Boolean).length
    summary.textContent = set ? `filters · ${set} set` : "filters and sorting"
  }
  const narrow = (...choices) => {
    tally()
    return el("details", { class: "more-filters", open: !matchMedia("(max-width: 700px)").matches }, summary, el("div", { class: "choices-row" }, choices))
  }

  const action = (label, onclick) => el("button", { type: "button", onclick }, label)

  const row = (w) => {
    const deletable = (w.draft && w.path.startsWith("drafts/")) || w.working
    const state = w.stands ? statePill(w.stands) : el("span", { class: w.draft ? "pill draft" : "pill" }, w.status)
    const facts = [w.group.name, w.category, w.stands?.solve && `solve: ${w.stands.solve}`, w.published && `published ${w.published}`, !w.published && w.solved && `solved ${w.solved}`].filter(Boolean)
    const pick = picking && el("input", { type: "checkbox", class: "pick", "aria-label": `select ${w.title}`, checked: picked.has(w.id), disabled: !publishable(w),
      title: publishable(w) ? undefined : "already published, with no changes to send",
      onchange: (e) => { picked[e.target.checked ? "add" : "delete"](w.id); keep(picked); tallyPicked() } })
    return el(
      "li",
      {},
      pick,
      drawing("icon", art.icons[w.category]),
      el("div", { class: "grow" },
        el("a", { class: "title", href: `#/edit/${w.id}` }, w.title),
        el("small", {}, facts.join(" · "))),
      el("span", { class: "states" }, state, w.working && el("span", { class: "pill state-warn", title: "kept apart from the published file" }, "changes not published")),
      el("span", { class: "meta", title: when(w.edited) }, `edited ${ago(w.edited)}`),
      menu(w.title, [
        action("edit", () => go(`#/edit/${w.id}`)),
        action(w.draft ? "review & publish" : "review changes", () => go(`#/review/${w.id}`)),
        action("history", () => go(`#/history/${w.id}`)),
        action("duplicate", (e) => act(e.target, "copying…", async () => go(`#/edit/${(await send("/api/writeups/duplicate", { id: w.id })).id}`))),
        !w.draft && !w.working && action("unpublish…", () => go(`#/unpublish/${w.id}`)),
        deletable && action(w.working ? "discard changes…" : "delete draft…", (e) => act(e.target, "", () => remove(w))),
      ].filter(Boolean), "⋯"),
    )
  }

  async function remove(w) {
    const sure = await confirmation(
      w.working ? "discard the working copy?" : `delete “${w.title}”?`,
      w.working ? "the published article stays as it is. your changes go to the trash, and a backup is made first." : "it goes to the trash, where you can bring it back. a backup is made first. nothing on the website changes.",
      w.working ? "discard" : "delete",
    )
    if (!sure) return
    await send("/api/writeups/delete", { id: w.id, confirm: true })
    await writeupsPage()
    notice("moved to the trash.")
  }

  const trash = data.trash.length > 0 &&
    el("details", {}, el("summary", {}, `trash · ${count(data.trash.length, "item")}`),
      el("ul", {}, data.trash.map((t) =>
        el("li", {},
          el("span", { class: "grow" }, t.title, " ", el("span", { class: "faint" }, `· deleted ${ago(t.at)}`)),
          el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "restoring…", async () => {
            await send("/api/writeups/trash/restore", { trash: t.id })
            await writeupsPage()
            notice("back where it was.")
          }) }, "restore"),
        ))))

  draw()
  if (location.hash !== "#/writeups") return
  $("#main").replaceChildren(
    el(
      "div",
      { class: "page" },
      el("header", { class: "bar" }, el("h1", {}, "write-ups"),
        el("span", { class: "actions" }, el("button", { class: "btn", type: "button", id: "pick-mode", "aria-pressed": String(picking), onclick: () => {
          picking = !picking
          if (!picking) picked.clear()
          keep(picked)
          $("#pick-mode").setAttribute("aria-pressed", String(picking))
          draw()
        } }, "select several"), pickMarkdown(), el("a", { class: "btn", href: "#/import" }, "import a file"), el("button", { class: "btn solid", type: "button", onclick: () => go("#/new") }, "new write-up"))),
      el(
        "div",
        { class: "filters" },
        el("input", { type: "search", placeholder: "search title, event or solve", "aria-label": "search title, event or solve", value: filter.query, oninput: (e) => { filter.query = e.target.value; draw() } }),
        narrow(
          select("status", filter.status, STATUS, (v) => { filter.status = v; draw(); tally() }),
          select("event", filter.event, [["all", "every event"], ...events], (v) => { filter.event = v; draw(); tally() }),
          select("category", filter.category, [["all", "every category"], ...Object.entries(CATEGORIES)], (v) => { filter.category = v; draw(); tally() }),
          select("sort by", filter.sort, SORTS, (v) => { filter.sort = v; draw(); tally() }),
        ),
      ),
      list,
      trash,
      bar,
    ),
  )
}

export { slugOf }

export async function newWriteup() {
  const { events, solves } = await api("/api/writeups")
  const form = { title: "", slug: "", event: events[0]?.slug ?? "", eventName: "", category: prefs.editor.category, solve: "" }
  let typedSlug = false
  let about = ""

  const slug = el("input", { id: "f-slug", placeholder: "from the title", oninput: (e) => { typedSlug = e.target.value !== ""; form.slug = e.target.value } })
  const newEvent = el("input", { id: "f-event-name", placeholder: "Schematics CTF 2026, picoCTF, my notes…", oninput: (e) => { form.eventName = e.target.value } })
  const newEventRow = el("div", { class: "field", hidden: form.event !== "" }, el("label", { for: "f-event-name" }, "new event name"), newEvent)
  const solveSelect = el("select", { id: "f-solve", onchange: (e) => (form.solve = e.target.value) })
  const solveRow = el("div", { class: "field" }, el("label", { for: "f-solve" }, "competition solve (optional)"), solveSelect)

  function drawSolves() {
    const here = solves.filter((s) => s.eventSlug === form.event && !s.writeup)
    form.solve = ""
    solveRow.hidden = here.length === 0
    solveSelect.replaceChildren(el("option", { value: "" }, "not linked"), ...here.map((s) => el("option", { value: s.uid }, `${s.name} · ${s.category}`)))
  }
  drawSolves()

  const submit = el("button", { class: "btn solid", type: "submit" }, "create draft")
  const makes = el("p", { class: "hint", id: "new-summary", role: "status" })
  const summary = () => (makes.textContent = `makes one private file, drafts/${form.event || slugOf(form.eventName) || "…"}/${form.slug || "…"}/index.md. no number, calendar day or public page changes${form.solve ? ", and it is linked to the solve you picked" : ""}.`)
  summary()
  $("#main").replaceChildren(
    el(
      "div",
      { class: "page narrow" },
      el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/writeups") }, "← write-ups"), el("h1", {}, "new write-up"),
        el("p", { class: "soft" }, "only a title, event and category. dates stay empty until you know them. it is a private draft until you publish it.")),
      el(
        "form",
        {
          class: "form",
          oninput: summary,
          onchange: summary,
          onsubmit: (e) => {
            e.preventDefault()
            act(submit, "creating…", async () => {
              const { id } = await send("/api/writeups", { title: form.title, slug: form.slug, category: form.category, event: form.event || undefined, eventName: form.event ? events.find((e) => e.slug === form.event)?.name : form.eventName })
              if (form.solve) {
                const doc = await api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)
                await send("/api/writeups/save", { id, hash: doc.hash, solve: form.solve })
              }
              // a solve picked above is linked already
              if (form.solve || !about) {
                await moveTo(`#/edit/${id}`)
                return notice("private draft made. next: write it, then “review changes” when you want it public.")
              }
              const record = await import("./record.js")
              if (about !== "link") return go(record.recordRoute(about, { writeup: id }))
              go(`#/edit/${id}`)
              await record.linkPanel(id)
            })
          },
        },
        el("div", { class: "field" }, el("label", { for: "f-title" }, "title"),
          el("input", { id: "f-title", required: true, autofocus: true, oninput: (e) => { form.title = e.target.value; if (!typedSlug) { slug.value = slugOf(form.title); form.slug = slug.value } } })),
        el("div", { class: "field" }, el("label", { for: "f-event" }, "event"),
          select("event", form.event, [...events.map((ev) => [ev.slug, ev.name]), ["", "new event…"]], (v) => { form.event = v; newEventRow.hidden = v !== ""; drawSolves() })),
        newEventRow,
        el("div", { class: "field" }, el("span", { class: "label-text" }, "category"), categoryPicker(form.category, (v) => (form.category = v))),
        el("div", { class: "field" }, el("label", { for: "f-slug" }, "slug"), slug),
        solveRow,
        el("div", { class: "field" }, el("label", { for: "f-about" }, "which solve is it about?"),
          el("select", { id: "f-about", onchange: (e) => (about = e.target.value) },
            [["", "none: save only the write-up"], ["link", "link a solve i already recorded"], ["practice", "record a practice solve"], ["archive", "record an archived ctf solve"], ["competition", "record a competition solve"]].map(([v, l]) => el("option", { value: v }, l))),
          el("p", { class: "hint" }, "the draft is private and counts nothing. a solve is shown to you before it is saved.")),
        el("div", {}, submit),
      ),
    ),
  )
  $("#f-title").focus()
}
