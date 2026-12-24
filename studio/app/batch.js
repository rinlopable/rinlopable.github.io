// Publishing several write-ups together: choose on the list, read once, send once.
import { askToPublish, building, showJob } from "./autopublish.js"
import { articleFrame, dateInput, prettyDay } from "./parts.js"
import { failurePage, interruptedPublish, LEVELS, NUMBERS } from "./review.js"
import { act, api, confirmation, count, el, $, go, notice, remember, send } from "./ui.js"
import { prefs } from "./prefs.js"

const KEY = "studio-batch"
export const selection = () => new Set(remember.get(KEY, []))
export const keep = (ids) => (ids.size ? remember.set(KEY, [...ids]) : remember.drop(KEY))
/** what a batch can send: a private draft, or a published article with changes kept apart */
export const publishable = (w) => w.status === "draft" || w.working

// kept while studio is open, so going to the editor and back loses nothing
const choices = new Map()
const out = new Set()
const opened = new Set()
const previewed = new Set()
const ticked = new Set()

const here = () => location.hash === "#/batch"
const message = (title, ...nodes) =>
  $("#main").replaceChildren(el("div", { class: "page narrow" }, el("header", {}, el("h1", {}, title)), ...nodes))
const back = () => el("button", { class: "back", type: "button", onclick: () => go("#/writeups") }, "← write-ups")
const fileList = (files) => el("ul", { class: "files" }, files.map((f) => el("li", {}, el("span", { class: "pill" }, f.change === "add" ? "new" : f.change), " ", f.path)))

export async function batchPage() {
  const broken = await interruptedPublish(batchPage)
  if (broken) return message("publishing", broken)
  const [{ writeups }, auto] = await Promise.all([api("/api/writeups"), api("/api/auto")])
  const byId = new Map(writeups.map((w) => [w.id, w]))
  const direct = auto.config && auto.tested
  let turn = 0

  /** every chosen one that still exists and still has something to send */
  const chosen = () => {
    const ids = [...selection()].filter((id) => byId.has(id) && publishable(byId.get(id))).sort()
    keep(new Set(ids))
    for (const id of out) if (!ids.includes(id)) out.delete(id)
    return ids
  }
  const ask = (id) => ({ id, action: byId.get(id).status === "draft" ? "publish" : "update", ...choices.get(id) })
  const change = (id, part) => {
    choices.set(id, { ...choices.get(id), ...part })
    load()
  }

  async function load() {
    const mine = ++turn
    const ids = chosen()
    if (!ids.length) {
      return here() && message("publish together", back(), el("p", { class: "empty" }, "nothing is selected. press “select several” on the write-up list."))
    }
    const items = ids.filter((id) => !out.has(id)).map(ask)
    // a big batch takes a few seconds: say so, and let nothing old be sent meanwhile
    const checking = `checking ${count(items.length, "write-up")}…`
    const said = $(".together > header > p")
    if (!said) message("publish together", back(), el("p", { class: "soft", role: "status" }, checking))
    else {
      said.textContent = checking
      for (const button of document.querySelectorAll(".together .publish-bar .btn")) button.disabled = true
    }
    let result = null
    try {
      if (items.length) result = await send("/api/publish/batch/plan", { items })
    } catch (error) {
      if (mine === turn && here()) message("publish together", back(), el("p", { class: "banner" }, error.message))
      return
    }
    if (mine === turn && here()) draw(ids, items, result)
  }

  function article(item) {
    const { id } = item
    const errors = item.checks.filter((c) => c.level === "error")
    const warnings = item.checks.filter((c) => c.level === "warning")
    const state = errors.length ? "needs a fix" : warnings.length ? count(warnings.length, "warning") : "ready"
    const toEditor = (line) => {
      if (line) remember.set("studio-jump", { id, line })
      go(`#/edit/${id}`)
    }
    const checks = LEVELS.map(([level, label]) => {
      const list = item.checks.filter((c) => c.level === level)
      return list.length > 0 && el("section", { class: `checks ${level}` }, el("h3", {}, label), el("ul", {}, list.map((c) => el("li", {},
        c.line && el("button", { class: "line", type: "button", onclick: () => toEditor(c.line) }, `line ${c.line}`), el("span", { class: "grow" }, c.message)))))
    })
    const solves = item.choices.length > 0 && el("fieldset", { class: "solve-pick" },
      el("legend", {}, "which recorded solve is this about?"),
      [...item.choices.map((s) => [s.uid, `${s.name} · ${s.category}`, s.day ? `solved ${prettyDay(s.day)}` : ""]), ["none", "none of these", "not recorded yet"]]
        .map(([value, label, hint]) => el("label", {},
          el("input", { type: "radio", name: `solve-${id}`, value, checked: item.chosen === value, onchange: () => change(id, { solve: value }) }),
          el("span", {}, label, el("small", {}, hint)))))
    const date = item.date && dateInput(item.date, (iso) => change(id, { date: iso || undefined }), { id: `b-date-${id}` })

    const preview = el("div", { class: "batch-preview" })
    const show = () => {
      previewed.add(id)
      preview.replaceChildren(articleFrame(id, item.article, item.group, false))
    }
    const peek = el("button", { class: "btn", type: "button", onclick: () => (show(), peek.remove()) }, "preview the article")
    // previews are made only when asked for: twenty at once would crawl
    if (previewed.has(id)) show()

    const details = el("details", { open: opened.has(id) || errors.length > 0, ontoggle: (e) => opened[e.target.open ? "add" : "delete"](id) },
      el("summary", {}, "checks, date and preview"),
      checks,
      solves,
      date && el("div", { class: "field" }, el("label", { for: `b-date-${id}` }, "publication date"), date.input, date.note),
      item.action === "update" && el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: choices.get(id)?.markUpdated, onchange: (e) => change(id, { markUpdated: e.target.checked }) }), "show an “updated” date"),
      el("div", { class: "actions" }, !previewed.has(id) && item.article.body !== "" && peek, el("button", { class: "btn", type: "button", onclick: () => toEditor() }, "open in the editor")),
      preview)

    return el("li", { class: "batch-item", "data-id": id, "data-state": errors.length ? "blocked" : warnings.length ? "warned" : "ready" },
      el("div", { class: "batch-head" },
        el("div", { class: "grow" }, el("strong", {}, item.title), el("small", {}, [item.group, item.category, item.date && prettyDay(item.date)].filter(Boolean).join(" · "))),
        el("span", { class: "pill" }, item.action === "update" ? "update" : "new"),
        el("span", { class: `pill ${errors.length || warnings.length ? "state-warn" : "state-ok"}` }, state),
        el("button", { class: "btn", type: "button", "aria-label": `leave out ${item.title}`, onclick: () => { out.add(id); load() } }, "leave out")),
      details)
  }

  function draw(ids, items, result) {
    const review = result?.review
    const all = review?.items ?? []
    const blocked = all.filter((i) => review.blocked.includes(i.id))
    const warnings = all.reduce((n, i) => n + i.checks.filter((c) => c.level === "warning").length, 0)
    const fresh = items.filter((i) => i.action === "publish").length
    const open = review?.files.filter((f) => f.public) ?? []
    const closed = review?.files.filter((f) => !f.public) ?? []

    const line = (name, value) => el("tr", {}, el("th", { scope: "row" }, name), el("td", {}, value))
    const moved = (review?.effects ?? []).filter((e) => e.from !== e.to)
    const outcome = review && el("table", { class: "summary outcome-lines" }, el("tbody", {},
      line("in this batch", [fresh && count(fresh, "new article"), items.length - fresh && count(items.length - fresh, "update")].filter(Boolean).join(" · ")),
      line("your numbers", !review.effects ? "studio could not count them just now." : moved.length ? moved.map((e) => `${NUMBERS[e.key]} ${e.from} → ${e.to}`).join(" · ") : "unchanged"),
      line("files", `${count(open.length, "public file")} · ${closed.length} private`),
      line("then", direct ? "one build, one commit, one push for all of them, after showing what goes out." : "one build for all of them, then you commit and push once.")))

    const left = out.size > 0 && el("section", {},
      el("h2", {}, "left out", el("small", {}, String(out.size))),
      el("p", { class: "soft" }, "these stay as they are. nothing of them is published."),
      el("ul", {}, [...out].map((id) => el("li", { "data-left": id }, el("span", { class: "grow" }, byId.get(id).title),
        el("button", { class: "btn", type: "button", onclick: () => { out.delete(id); load() } }, "put back")))))

    const mine = prefs.privacy.checklist
    const points = mine.map((text) => el("input", { type: "checkbox", checked: ticked.has(text), onchange: (e) => { ticked[e.target.checked ? "add" : "delete"](text); gate() } }))
    const agree = el("input", { type: "checkbox", disabled: !review?.ready, onchange: () => gate() })
    const unticked = () => !review?.ready || points.some((p) => !p.checked)
    const local = el("button", { class: direct ? "btn" : "btn solid", type: "button", id: "batch-local", onclick: (e) => act(e.target, "", () => prepare(items, result)) }, direct ? "only prepare the files" : `publish ${count(items.length, "article")}`)
    const remote = direct && el("button", { class: "btn solid", type: "button", id: "batch-website", onclick: (e) => act(e.target, "checking…", () => publishOut(items)) }, `publish ${items.length} to the website`)
    const gate = () => {
      local.disabled = unticked() || !agree.checked
      if (remote) remote.disabled = unticked()
    }
    gate()

    $("#main").replaceChildren(el("div", { class: "page together" },
      el("header", {}, back(), el("h1", {}, "publish together"), el("p", { class: "soft", role: "status" }, "nothing has changed yet.")),
      outcome,
      blocked.length > 0 && el("div", { class: "banner", role: "alert" },
        el("span", { class: "grow" }, `${count(blocked.length, "article")} ${blocked.length === 1 ? "needs" : "need"} a fix first. nothing is published until you fix or leave out each one.`),
        el("button", { class: "btn", type: "button", onclick: () => { for (const item of blocked) out.add(item.id); load() } }, `leave ${blocked.length === 1 ? "it" : "them"} out`)),
      el("section", {}, el("h2", {}, "articles", el("small", {}, String(all.length))),
        all.length ? el("ul", { class: "batch-list" }, all.map(article)) : el("p", { class: "empty" }, "every article is left out.")),
      left,
      open.length > 0 && el("section", { id: "batch-public" }, el("h2", {}, "becomes public, or changes publicly", el("small", {}, String(open.length))), fileList(open)),
      closed.length > 0 && el("details", {}, el("summary", {}, `stays private (${closed.length})`), fileList(closed)),
      el("div", { class: "publish-bar" },
        mine.length > 0 && el("div", { class: "checklist", role: "group", "aria-label": "your checklist" }, mine.map((text, i) => el("label", { class: "confirm" }, points[i], text))),
        el("label", { class: "confirm" }, agree, blocked.length ? "fix or leave out first" : warnings ? `i read the ${count(warnings, "warning")} and want to go on` : "i checked this"),
        el("span", { class: "grow" }),
        local,
        remote)))
  }

  const retry = (result) => failurePage(result,
    el("button", { class: "btn lav", type: "button", onclick: () => batchPage() }, "review again"))

  async function prepare(items, { review, token }) {
    const sure = await confirmation(`publish ${count(items.length, "write-up")}?`, "a backup is made first, then the site is built once with all of them. if it does not build, everything is put back.", "publish them")
    if (!sure) return
    notice("building the site. you can leave this page and keep writing other drafts.")
    const result = await building(`publishing ${items.length}: building`, send("/api/publish/batch/run", { items, token, confirm: true }))
    if (!result.ok) return here() ? retry(result) : notice("the batch did not build, so nothing was kept. open it again to see why.", true)
    done(review)
    if (!here()) return notice(`${count(review.items.length, "write-up")} ready. commit and push from the publishing page.`)
    message("ready to deploy! ^^",
      el("p", { class: "soft" }, "your files are ready and the site builds. nothing is live yet: commit and push once, from the publishing page."),
      el("section", {}, el("h2", {}, "articles"), el("ul", {}, review.items.map((i) => el("li", {}, el("span", { class: "grow" }, i.title), el("a", { href: `#/edit/${i.next}` }, "open"))))),
      el("section", {}, el("h2", {}, "files changed"), fileList(review.files)),
      el("div", { class: "actions" },
        el("button", { class: "btn solid", type: "button", id: "to-publishing", onclick: () => go("#/publishing") }, "commit and push…"),
        el("button", { class: "btn", type: "button", onclick: () => go("#/writeups") }, "all write-ups")))
  }

  async function publishOut(items) {
    const plan = await send("/api/auto/plan", { items })
    if (!(await askToPublish(plan, `publish ${count(items.length, "write-up")}?`))) return
    notice("building the site. you can leave this page and keep writing other drafts.")
    const result = await building(`publishing ${items.length}: building`, send("/api/auto/start", { items, token: plan.token, confirm: true }))
    if (!result.ok) return here() ? retry(result) : notice("the batch did not build, so nothing was sent. open it again to see why.", true)
    done({ items })
    if (here()) await showJob("on its way")
  }

  /** what went out is no longer selected. what you left out still is */
  function done({ items }) {
    const ids = selection()
    for (const { id } of items) {
      ids.delete(id)
      choices.delete(id)
      opened.delete(id)
      previewed.delete(id)
      remember.drop(`studio-unsaved:${id}`)
    }
    keep(ids)
    out.clear()
  }

  await load()
}
