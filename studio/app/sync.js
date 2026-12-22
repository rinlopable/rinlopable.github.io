// Sync: ask a platform, look at what would change, then say yes. Asking saves nothing.
import { act, ago, api, count, drawing, art, el, $, go, mark, notice, rows, section, send, when } from "./ui.js"
import { picker } from "./competitions.js"
import { banners, load as loadPractice, moveTo, tabs } from "./practice.js"
import { previewNode, savedNotice } from "./save-preview.js"

const ROUTE = "#/practice/sync"
const faint = (text) => el("span", { class: "faint" }, text)
const load = () => api("/api/sync")
const asking = (data) => data.platforms.some((p) => p.check?.state === "asking")
const news = ({ added, updated }) => [added && `${added} new`, updated && `${updated} changed`].filter(Boolean).join(", ")

/** asks, and goes to where you see it happen */
export async function checkFor(platforms) {
  await send("/api/sync/check", { platforms })
  if (location.hash === ROUTE) return syncPage()
  await moveTo(ROUTE)
}

const DAY = 24 * 3_600_000
/** one sign and one word per platform. `last` is its newest line in the history, for what is not in memory any more */
function state(p, last) {
  const { check } = p
  if (p.problem) return ["never", "not set up", p.problem]
  if (check?.state === "asking") return ["busy", "checking", check.step]
  if (check?.state === "failed") return ["bad", "failed"]
  if (check?.state === "ready") {
    const rest = [news(check), check.open && `${count(check.open, "question")} for you`, check.partly && "part of it did not answer"].filter(Boolean).join(" · ")
    return check.added && !check.open ? ["fresh", count(check.added, "new solve"), rest === `${check.added} new` ? "" : rest] : ["ask", "review needed", rest]
  }
  if (check?.partly && (check.state === "same" || check.state === "applied")) return ["ask", "partly checked", "part of it did not answer"]
  if (check?.state === "applied") return ["ok", "up to date", check.before === check.after ? "saved" : `saved, ${check.before} → ${check.after}`]
  if (check?.state === "same") return ["ok", "up to date", "nothing new"]
  // from before studio was started, or from the terminal
  if (last && (!p.success || last.at > p.success)) {
    if (last.result === "failed") return ["bad", "failed last time", last.error]
    if (last.result === "found" || last.result === "discarded") return ["ask", "not saved yet", "check again to see it"]
  }
  if (p.success) return ["ok", "up to date", Date.now() - new Date(p.success) > DAY ? `as of ${ago(p.success)}` : ""]
  return ["never", "never checked"]
}

const RESULTS = {
  same: () => "nothing new",
  found: (l) => l.event ? `lists ${count(l.added, "solve")}. not saved` : `${news(l) || "something to decide"}. not saved`,
  applied: (l) => `saved ${news(l) || "your answers"}${l.before !== l.after ? `, ${l.before} → ${l.after}` : ""}`,
  failed: (l) => l.error,
  cancelled: () => "stopped by you",
  discarded: (l) => `${news(l) || "looked at"}. you said not now`,
}

/** what is behind one line of the history. names are read from the private versions, only now */
async function story(l) {
  const list = (title, items) => items.length > 0 && el("div", {}, el("p", { class: "sub" }, `${title} · ${items.length}`), el("ul", { class: "changes" }, items.slice(0, 30).map((t) => el("li", {}, t))), items.length > 30 && el("p", { class: "faint" }, `and ${items.length - 30} more`))
  const told = {
    same: `it listed nothing you do not have.${l.after === undefined ? "" : ` you had ${count(l.after, "solve")} saved.`}`,
    found: "nothing was saved, so only the numbers were kept. check again to see which ones.",
    discarded: "nothing was saved, so only the numbers were kept. check again to see which ones.",
    cancelled: "it was stopped before the answer was complete. nothing changed.",
    failed: `${l.detail ?? ""} your records stayed as they were.`.trim(),
  }[l.result]
  if (told) return [el("p", {}, told)]
  const c = l.more ? await api(`/api/sync/changes?id=${encodeURIComponent(l.id)}`) : { known: false }
  return [
    c.undone && el("p", {}, "it was taken back since: the list is as it was before."),
    !c.known && el("p", {}, `which ones is not known any more, because that version of the list is gone.${l.days ? ` it changed ${count(l.days, "day")} in the calendar.` : ""}`),
    ...(c.known ? [list("new", c.added), list("changed", c.changed.map((x) => `${x.before} → ${x.after}`)), list("removed", c.removed), list("days", c.days.map((d) => `${d.day}: ${d.before} → ${d.after}`))] : []),
    l.also && el("p", { class: "soft" }, `also changed: ${l.also.join(", ")}.`),
    l.applied && el("p", { class: "faint" }, `asked ${when(l.at)}, saved ${when(l.applied)}`),
  ].filter(Boolean)
}

export async function syncPage() {
  const [data, practice] = await Promise.all([load(), loadPractice()])
  if (location.hash !== ROUTE) return
  let latest = data
  const list = el("div")
  const said = el("p", { class: "sr", role: "status" })
  /** what you opened stays open while the rest is still being asked */
  const opened = new Set()
  const fold = (key, props, summary, ...body) => el("details", { ...props, open: opened.has(key), ontoggle: (e) => opened[e.target.open ? "add" : "delete"](key) }, el("summary", {}, summary), ...body)
  let drawn = ""
  const past = el("div")
  const all = el("button", { class: "btn solid", type: "button", onclick: () => act(all, "", async () => { await send("/api/sync/check", { platforms: data.platforms.filter((p) => !p.problem).map((p) => p.id) }); await watch() }) }, "check all")

  const again = async (path, body) => { draw(await send(`/api/sync/${path}`, body)); await watch() }
  const button = (p) => {
    const { check } = p
    const b = (label, run, look = "btn small") => el("button", { class: look, type: "button", "aria-label": `${label}: ${p.name}`, onclick: (e) => act(e.target, "", run) }, label)
    if (p.problem) return ""
    if (check?.state === "asking") return b("stop", () => again("cancel", { platform: p.id }))
    if (check?.state === "ready") return b("review", () => go(`${ROUTE}/${p.id}`), "btn small lav")
    return b(check?.state === "failed" ? "try again" : "check", () => again("check", { platforms: [p.id] }))
  }
  function draw(now) {
    latest = now
    if (drawn === JSON.stringify(now)) return
    drawn = JSON.stringify(now)
    const states = now.platforms.map((p) => [p, state(p, now.history.find((l) => l.platform === p.id && l.result !== "cancelled"))])
    const words = states.map(([p, [, word]]) => `${p.name}: ${word}`).join(". ")
    if (said.textContent !== words) said.textContent = words
    all.disabled = practice.pending || asking(now) || now.platforms.every((p) => p.problem)
    list.replaceChildren(el("table", { class: "records sync" },
      el("thead", {}, el("tr", {}, ["platform", "saved here", "last sync", "status", ""].map((h) => el("th", { scope: "col", class: h === "saved here" ? "num" : undefined }, h)))),
      el("tbody", {}, states.map(([p, [kind, word, more]]) => el("tr", { "data-platform": p.id, "data-state": p.check?.state ?? "" },
        el("th", { scope: "row" }, el("a", { href: `#/platform/${p.id}` }, p.name)),
        el("td", { class: "num", "data-label": "saved here" }, String(p.saved)),
        el("td", { "data-label": "last sync", title: "when you were last up to date with it" }, p.success ? el("span", { title: when(p.success) }, ago(p.success)) : faint("never")),
        el("td", { "data-label": "status" }, el("div", { class: "how" }, el("span", {}, mark(kind, word), more && faint(` ${more}`)),
          p.check?.state === "failed" && fold(`why ${p.id}`, { class: "why" }, `${p.name} ${p.check.error}`, el("p", {}, p.check.detail, " your records stay as they are.")))),
        el("td", { class: "end" }, button(p)))))))
    past.replaceChildren(section("what happened before", now.history.length || undefined, rows(now.history.slice(0, 12).map(line), "nothing yet. it only keeps counts and dates, on this computer.")),
      now.history.length > 12 ? el("details", {}, el("summary", {}, `older · ${now.history.length - 12}`), el("ul", {}, now.history.slice(12).map(line))) : "")
  }
  const line = (l) => {
    const body = el("div", { class: "story" })
    const tell = async () => {
      if (body.childNodes.length) return
      body.replaceChildren(el("p", { class: "faint" }, "looking…"))
      body.replaceChildren(...await story(l).catch((error) => [el("p", { class: "field-error" }, error.message)]))
    }
    const node = fold(l.id, {}, el("span", { class: "entry-line" }, el("span", { class: "grow" }, el("b", {}, l.event ?? data.facts.find((f) => f.id === l.platform)?.name ?? l.platform), l.event && faint(" on its ctfd"), " ", el("span", { class: "soft" }, RESULTS[l.result](l)), l.partly && faint(" · part of it did not answer")),
      el("span", { class: "meta" }, `${when(l.at)}${l.by === "startup" ? " · when studio opened" : ""}`)), body)
    node.addEventListener("toggle", () => node.open && tell())
    return el("li", { class: "past", "data-result": l.result }, node)
  }

  /** while something is being asked, and only while you look at it */
  let watching = false
  async function watch() {
    if (watching) return
    watching = true
    try {
      do {
        draw(await load())
        if (asking(latest)) await new Promise((done) => setTimeout(done, 500))
      } while (asking(latest) && location.hash === ROUTE && document.contains(list))
    } finally {
      watching = false
    }
  }

  const ready = data.platforms.some((p) => !p.problem)
  const others = data.facts.filter((f) => f.way !== "sync")
  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "sync"), el("p", { class: "soft" }, "ask a platform what you solved, look at what would change, then save it. asking alone changes nothing.")),
      el("div", { class: "mini-actions" }, all)),
    banners(practice, syncPage), tabs(practice, ROUTE),
    said, list,
    ready && el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "startup", checked: data.startup, onchange: (e) => act(e.target, "", async () => { await send("/api/sync/startup", { on: e.target.checked }) }) }),
      el("span", {}, "look for updates when i open studio ", faint("at most every six hours, and it only tells you"))),
    past,
    el("details", { id: "facts" }, el("summary", {}, "what every platform allows"),
      el("div", { class: "facts" }, [...data.facts.filter((f) => f.way === "sync"), ...others].map((f) => el("div", {},
        el("h3", {}, f.name, " ", el("span", { class: "pill" }, { sync: "sync", session: "with a token", manual: "by hand" }[f.way])),
        el("dl", {}, [["how", f.how], ["login", f.login], ["gives", f.gives], ["dates", f.dates], ["good to know", f.limits]].map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]).flat()),
        f.source && el("a", { href: f.source, target: "_blank", rel: "noreferrer" }, "where this comes from ↗")))))))
  draw(data)
  if (asking(data)) watch()
}

/** what one check found: questions first, then the numbers, then your yes */
export async function syncReviewPage(id) {
  const route = `${ROUTE}/${id}`
  const data = await load()
  if (location.hash !== route) return
  const p = data.platforms.find((x) => x.id === id)
  if (p?.check?.state !== "ready") return go(ROUTE)
  const { check } = p
  const choices = {}
  let planned, latest = 0

  const questions = el("div")
  const numbers = el("div", { "aria-live": "polite" })
  const summary = el("p", { class: "grow", role: "status" })
  const save = el("button", { class: "btn solid", type: "button", id: "sync-save", disabled: true, onclick: () => act(save, "", async () => {
    let done
    try {
      done = await send("/api/sync/apply", { platform: id, id: check.id, choices, token: planned.token, confirm: true })
    } catch (error) {
      if (error.status === 409) await plan().catch(() => {})
      throw error
    }
    await moveTo(ROUTE)
    savedNotice(`saved. ${p.name} is up to date ^^`, { ...done, where: "practice" }, syncPage)
  }).then(() => ready()) }, "save")
  const ready = () => { save.disabled = !planned || planned.empty || planned.preview.errors.length > 0 }

  const question = (q) => el("li", { "data-kind": q.kind },
    el("div", { class: "grow" }, el("p", {}, q.text, q.must && !q.answer && el("span", { class: "pill draft" }, "needs an answer")), q.hint && el("p", { class: "hint" }, q.hint)),
    picker(q.text, q.answer, q.options, (v) => { (choices[q.kind] ??= {})[q.id] = v; plan().catch((e) => notice(e.message, true)) }))

  async function plan() {
    const mine = ++latest
    save.disabled = true
    const answer = await send("/api/sync/plan", { platform: id, id: check.id, choices })
    if (mine !== latest || location.hash !== route) return
    planned = answer
    const { preview } = planned
    const { before, after, remote } = preview.counts
    // the menu you are in keeps the focus
    const at = [...questions.querySelectorAll("select")].indexOf(document.activeElement)
    const [open, rest] = [preview.questions.filter((q) => q.must), preview.questions.filter((q) => !q.must)]
    questions.replaceChildren(...(preview.questions.length ? [section("only you can know", preview.questions.length, el("ul", { class: "questions" }, open.concat(rest.slice(0, 20)).map(question)),
      rest.length > 20 && el("details", {}, el("summary", {}, `${rest.length - 20} more, kept as they are`), el("ul", { class: "questions" }, rest.slice(20).map(question))))] : []))
    questions.querySelectorAll("select")[at]?.focus()
    const news = [preview.added.length && `${count(preview.added.length, "solve")} you do not have yet`, preview.changed.length && `${count(preview.changed.length, "saved one")} with something new about ${preview.changed.length === 1 ? "it" : "them"}`].filter(Boolean)
    numbers.replaceChildren(section("what changes", undefined,
      remote >= before && el("p", { class: "soft" }, `${p.name} lists ${remote} now, and you have ${before} saved${news.length ? `: ${news.join(", and ")}` : ". there is nothing new in it"}.`),
      previewNode({ ...preview, only: { name: p.name, before, after } })))
    summary.textContent = preview.errors.length ? "answer what is open first." : planned.empty ? "nothing to save." : before === after ? `${p.name} stays at ${after}` : `${p.name} ${before} → ${after}`
    save.textContent = preview.added.length ? `save ${count(preview.added.length, "new solve")}` : "save"
    ready()
  }

  $("#main").replaceChildren(el("div", { class: "page narrow" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go(ROUTE) }, "← sync"), el("h1", { class: "with-icon" }, drawing("icon", art.icons[id === "cryptohack" ? "crypto" : "pwn"]), p.name),
      el("p", { class: "soft" }, `asked ${ago(check.at)}. nothing is saved yet. your notes, tags and drafts stay as they are.`)),
    questions, numbers,
    el("div", { class: "publish-bar" }, summary, el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => { await send("/api/sync/discard", { platform: id, id: check.id }); await moveTo(ROUTE); notice("nothing was saved. the next check finds it again.") }) }, "not now"), save)))
  await plan()
}

/** after signing in, and only if you turned it on: one quiet line when there is something */
export async function lookForUpdates() {
  const { checking } = await send("/api/sync/opened", {})
  if (!checking.length) return
  let data
  do {
    await new Promise((done) => setTimeout(done, 1500))
    data = await load()
  } while (asking(data))
  const found = data.platforms.filter((p) => checking.includes(p.id) && p.check?.state === "ready" && news(p.check))
  if (!found.length || location.hash.startsWith(ROUTE) || !$("#main .page")) return
  notice(`${found.map((p) => `${p.name}: ${news(p.check)}`).join(". ")}. nothing is saved yet.`)
  $("#main .notice").append(" ", el("button", { class: "back", type: "button", onclick: () => go(ROUTE) }, "have a look"))
}
