// the CTF archive: old events and what you solved from them, afterwards.
// an event's own page is the platform page, so editing, write-ups and undo work the same.
import { count, el, $, go } from "./ui.js"
import { prettyDay } from "./parts.js"
import { picker } from "./competitions.js"
import { banners, change, load, tabs } from "./practice.js"
import { recordRoute } from "./record.js"

const WAITING = { want: "not tried yet", doing: "in progress", stuck: "stuck" }
const filter = { query: "", category: "all", year: "all", state: "all", sort: "solved" }
const SORTS = [["solved", "newest solve"], ["year", "newest event"], ["name", "event name"], ["most", "most solved"]]
const faint = (text) => el("span", { class: "faint" }, text)

/** one list per event: what you solved, then what you still want to */
function eventsOf(data) {
  return data.platforms.filter((p) => p.archive).map((p) => {
    const waiting = data.backlog.filter((t) => t.platform === p.id && t.status !== "solved")
    const challenges = [
      ...p.items.map((i) => ({ ...i, state: "solved" })),
      ...waiting.map((t) => ({ name: t.name, category: t.category ?? "", tags: t.tags, difficulty: t.difficulty, state: t.status, todo: t.uid })),
    ]
    return { p, challenges, latest: p.items.map((i) => i.day ?? "").sort().at(-1) ?? "" }
  })
}

const summary = (events) => {
  const all = events.flatMap((e) => e.challenges)
  const solved = all.filter((c) => c.state === "solved")
  const [published, drafted] = ["published", "draft"].map((status) => solved.filter((c) => c.writeup?.status === status).length)
  return { events: events.length, solved: solved.length, waiting: all.length - solved.length, published, drafted, bare: solved.length - published - drafted }
}

export async function archivePage() {
  const data = await load()
  if (location.hash !== "#/practice/archive") return
  const events = eventsOf(data)
  const all = events.flatMap((e) => e.challenges)
  const totals = summary(events)
  const counted = events.filter((e) => e.p.public).reduce((n, e) => n + e.p.items.length, 0)
  const categories = [...new Set(all.map((c) => c.category.toLowerCase()).filter(Boolean))].sort()
  const years = [...new Set(events.map((e) => e.p.archive.year).filter(Boolean))].sort((a, b) => b - a)
  const byCategory = [...Map.groupBy(all.filter((c) => c.state === "solved"), (c) => c.category.toLowerCase())].sort((a, b) => b[1].length - a[1].length)
  const list = el("div", { class: "events" })

  const matches = (p, c) => {
    const q = filter.query.trim().toLowerCase()
    return (!q || `${p.name} ${c.name} ${c.category} ${(c.tags ?? []).join(" ")}`.toLowerCase().includes(q))
      && (filter.category === "all" || c.category.toLowerCase() === filter.category)
      && (filter.state === "all" || (filter.state === "unsolved" ? c.state !== "solved" : filter.state === "unwritten" ? c.state === "solved" && !c.writeup : filter.state === "drafted" || filter.state === "published" ? c.writeup?.status === (filter.state === "drafted" ? "draft" : "published") : c.state === filter.state))
  }
  const line = (p, c) => el("tr", {},
    el("th", { scope: "row" }, c.name, c.tags?.length > 0 && faint(` · ${c.tags.join(", ")}`)),
    el("td", { "data-label": "category" }, c.category ? c.category.toLowerCase() : faint("unknown")),
    el("td", { "data-label": "state" }, c.state === "solved" ? (c.day ? `solved ${prettyDay(c.day)}` : "solved, date unknown") : el("span", { class: "pill" }, WAITING[c.state])),
    el("td", { "data-label": "writeup" }, c.writeup
      ? el("a", { href: `#/edit/${c.writeup.id}`, title: c.writeup.title }, c.writeup.status === "draft" ? "draft linked" : "published")
      : faint(c.state === "solved" ? "no write-up" : "–")),
    el("td", { class: "end" }, c.state === "solved"
      ? el("a", { class: "back", href: `#/platform/${p.id}`, "aria-label": `open ${c.name}` }, "open")
      : el("a", { class: "back", href: "#/practice/backlog", "aria-label": `${c.name} in the backlog` }, "backlog")))

  function draw() {
    const shown = events
      .filter((e) => filter.year === "all" || String(e.p.archive.year ?? "") === filter.year)
      .map((e) => ({ ...e, found: e.challenges.filter((c) => matches(e.p, c)) }))
      .filter((e) => e.found.length || (!e.challenges.length && !filter.query.trim() && filter.category === "all" && filter.state === "all"))
      .sort((a, b) => ({
        solved: b.latest.localeCompare(a.latest),
        year: (b.p.archive.year ?? 0) - (a.p.archive.year ?? 0),
        name: a.p.archive.event.localeCompare(b.p.archive.event),
        most: b.p.items.length - a.p.items.length,
      })[filter.sort] || a.p.name.localeCompare(b.p.name))
    list.replaceChildren(shown.length
      ? el("div", {}, shown.map(({ p, found }) => {
          const own = summary([{ p, challenges: events.find((e) => e.p.id === p.id).challenges }])
          return el("section", { class: "event", "data-event": p.id },
            el("header", {},
              el("div", {}, el("h2", {}, el("a", { href: `#/platform/${p.id}` }, p.name), " ", el("span", { class: "pill" }, p.public ? "counted on the website" : "private")),
                el("p", { class: "soft" }, [`${own.solved} solved`, own.waiting && `${own.waiting} to go`, own.published && `${own.published} published`, own.drafted && `${own.drafted} draft linked`, own.bare && `${own.bare} with no write-up`].filter(Boolean).join(" · "))),
              el("div", { class: "mini-actions" },
                el("button", { class: "btn small", type: "button", "data-visibility": p.id, disabled: Boolean(data.pending), "aria-label": p.public ? `make ${p.name} private` : `count ${p.name} on the website`, onclick: () => change({ type: "platform-edit", platform: p.id, fields: { public: !p.public } }, data, { title: p.public ? "take it off the website?" : "count it on the website?", label: "save", text: p.public ? "private now." : "counted on the website after you commit and push.", again: archivePage }) }, p.public ? "make private" : "count on the website"),
                el("a", { class: "btn small", href: recordRoute("archive", { event: p.id }), "aria-label": `add a challenge to ${p.name}` }, "+ challenge"))),
            found.length > 0 && el("table", { class: "records" },
              el("thead", { class: "sr" }, el("tr", {}, ["challenge", "category", "state", "writeup", ""].map((h) => el("th", { scope: "col" }, h)))),
              el("tbody", {}, found.map((c) => line(p, c)))))
        }))
      : el("div", { class: "empty" }, el("p", {}, events.length ? "nothing matches that." : "no old challenges yet."),
          !events.length && el("a", { class: "btn solid", href: recordRoute("archive") }, "add the first one")))
  }
  draw()

  const set = (key) => (value) => { filter[key] = value; draw() }
  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "ctf archive"),
        el("p", { class: "counts" }, [[totals.solved, "solved"], [totals.waiting, "not solved yet"], [totals.events, totals.events === 1 ? "event" : "events"], [totals.published, "published write-ups"], [totals.drafted, "with a draft"], [totals.bare, "with no write-up"], [counted, "counted on the website"]].map(([n, label]) => el("span", {}, el("b", {}, String(n)), ` ${label}`))),
        el("p", { class: "hint" }, "challenges you solved after their event ended. they count as practice, never as playing it. names and notes stay on this computer. each event is private until you choose “count on the website”, which shares numbers and days only.")),
      el("div", { class: "mini-actions" }, el("button", { class: "btn solid", type: "button", disabled: Boolean(data.pending), onclick: () => go(recordRoute("archive")) }, "add a solve"))),
    banners(data, archivePage, { folded: true }), tabs(data, "#/practice/archive"),
    byCategory.length > 0 && el("p", { class: "cat-counts", "aria-label": "solved by category" }, byCategory.map(([name, items]) =>
      el("button", { class: "pill", type: "button", title: `show ${count(items.length, "challenge")}`, onclick: () => { filter.category = filter.category === name ? "all" : name; archivePage() } }, `${name || "unknown"} ${items.length}`))),
    events.length > 0 && el("div", { class: "filters flat archive-filters" },
      el("input", { type: "search", placeholder: "search event, challenge or tag", "aria-label": "search the archive", value: filter.query, oninput: (e) => set("query")(e.target.value) }),
      picker("category", filter.category, [["all", "every category"], ...categories.map((c) => [c, c])], set("category")),
      picker("year", filter.year, [["all", "every year"], ...years.map((y) => [String(y), String(y)])], set("year")),
      picker("state", filter.state, [["all", "everything"], ["solved", "solved"], ["unsolved", "not solved yet"], ["doing", "in progress"], ["stuck", "stuck"], ["unwritten", "solved, no write-up"], ["drafted", "draft linked"], ["published", "published write-up"]], set("state")),
      picker("sort by", filter.sort, SORTS, set("sort"))),
    list))
}
