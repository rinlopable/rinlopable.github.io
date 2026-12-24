// Home: what you were doing, what is unfinished, and what is ahead. It has no
// row of actions of its own: + create and ctrl+k are already on every page.
import { ago, art, count, drawing, el, go, when } from "./ui.js"
import { weekStart } from "./prefs.js"
import { welcomeCard } from "./welcome.js"

const LEVELS = [1, 2, 3, 5]
/** how many weeks of squares a phone has room for */
const PHONE_WEEKS = 18
const SHOWN = 4

const day = (iso, options) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(`${iso}T00:00:00Z`)).toLowerCase()
const block = (title, more, ...children) => el("section", {}, el("h2", {}, title, more && el("span", { class: "more" }, more)), ...children)
const onward = (label, href) => el("a", { href }, `${label} →`)

/* where you left off */

function resume(writing) {
  const latest = writing.find((w) => w.draft || w.working) ?? writing[0]
  if (!latest) {
    return { node: el("section", { class: "resume first" },
      el("h2", {}, "nothing written yet"), el("p", { class: "soft" }, "start with a blank page, or bring in something you already wrote."),
      el("div", { class: "actions" }, el("button", { class: "btn solid", type: "button", onclick: () => go("#/new") }, "write your first one"), el("button", { class: "btn", type: "button", onclick: () => go("#/import") }, "import a file"))) }
  }
  const state = latest.draft ? "draft" : latest.working ? "published, with changes not published" : "published here"
  return { id: latest.id, node: el("a", { class: "resume", href: `#/edit/${latest.id}` },
    el("span", { class: "grow" },
      el("small", {}, latest.draft || latest.working ? "keep writing" : "your last write-up"),
      el("b", {}, latest.title),
      el("small", { title: when(latest.edited) }, `${latest.event} · ${latest.category} · edited ${ago(latest.edited)} · ${state}`)),
    el("span", { class: "arrow", "aria-hidden": "true" }, "→")) }
}

/* what is unfinished */

const item = (a) => el("li", {}, el("div", { class: "grow" }, el("b", {}, a.title), el("small", {}, a.why)), el("a", { class: "btn small", href: a.to }, a.action))

function needs(list) {
  if (!list.length) return el("p", { class: "all-good" }, "nothing needs you ^^")
  return block(`needs attention`, el("small", {}, String(list.length)),
    el("ul", { class: "needs" }, list.slice(0, SHOWN).map(item)),
    list.length > SHOWN && el("details", { class: "rest" }, el("summary", {}, `${list.length - SHOWN} more`), el("ul", { class: "needs" }, list.slice(SHOWN).map(item))))
}

/* what you have been doing */

function heat(data) {
  const years = [...new Set([...Object.keys(data.days).map((d) => d.slice(0, 4)), data.today.slice(0, 4)])].sort().reverse()
  const grid = el("div", { class: "heat", role: "img" })
  const caption = el("p", { class: "faint" })
  const buttons = years.map((year) => el("button", { type: "button", onclick: () => draw(year) }, year))

  function draw(year) {
    const first = Date.parse(`${year}-01-01T00:00:00Z`)
    const lead = (new Date(first).getUTCDay() + 7 - weekStart()) % 7
    const end = year === data.today.slice(0, 4) ? data.today : `${year}-12-31`
    const last = Math.floor((lead + (Date.parse(`${end}T00:00:00Z`) - first) / 86400000) / 7)
    const cells = Array.from({ length: lead }, () => el("i", { class: "blank" }))
    let active = 0
    let onlyHere = 0
    for (let t = first; new Date(t).getUTCFullYear() === Number(year); t += 86400000) {
      const date = new Date(t).toISOString().slice(0, 10)
      const { n = 0, here = false } = data.days[date] ?? {}
      if (n) active++
      if (n && here) onlyHere++
      const level = LEVELS.filter((min) => n >= min).length
      cells.push(el("i", { class: level ? `l${level}` : undefined, title: n ? `${date}: ${n} ${n === 1 ? "activity" : "activities"}${here ? ", only here" : ""}` : date }))
    }
    cells.forEach((cell, n) => {
      const week = Math.floor(n / 7)
      // a phone shows the latest weeks, not a year squeezed to dust
      if (week <= last - PHONE_WEEKS || week > last) cell.classList.add("far")
    })
    grid.replaceChildren(...cells)
    const text = `${count(active, "active day")} in ${year}${onlyHere ? ` · ${onlyHere} only here, not on your website` : ""}`
    grid.setAttribute("aria-label", text)
    caption.replaceChildren(el("span", { class: "phone-only" }, year === data.today.slice(0, 4) ? `squares: the last ${PHONE_WEEKS} weeks. ` : `squares: the last ${PHONE_WEEKS} weeks of ${year}. `), text)
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === year)))
  }

  draw(data.today.slice(0, 4))
  return { years: el("span", { class: "years" }, buttons), node: el("div", { class: "heat-box" }, grid, caption) }
}

function lately(recent) {
  if (!recent.length) return el("p", { class: "empty" }, "nothing dated yet. a solve with a date, or a published write-up, shows up here.")
  return el("div", { class: "days" }, [...Map.groupBy(recent, (r) => r.day)].map(([date, items]) =>
    el("section", {}, el("time", { datetime: date }, day(date, { day: "numeric", month: "short" })),
      el("ul", {}, items.map((r) => el("li", {}, el("a", { href: r.to }, r.text), el("small", {}, ` ${r.about}${r.here ? " · only here" : ""}`)))))))
}

const uncounted = () => el("p", { class: "empty" }, "can't count right now. see needs attention.")

function activity(data) {
  if (!data.numbers) return block("activity", onward("open", "#/calendar"), uncounted())
  const squares = heat(data)
  return block("activity", [squares.years, onward("open", "#/calendar")], squares.node,
    el("details", { class: "lately", open: !matchMedia("(max-width: 700px)").matches }, el("summary", {}, "recent activity"), lately(data.recent)))
}

/* drafts and published */

const writeupItem = (w) => el("li", {},
  el("a", { class: "grow", href: `#/edit/${w.id}` }, w.title, el("small", {}, ` ${w.event}`)),
  w.working && el("span", { class: "pill draft" }, "changes not published"),
  el("span", { class: "meta", title: when(w.edited) }, ago(w.edited)))

function writing(data, shown) {
  const drafts = data.writing.filter((w) => w.draft)
  const published = data.writing.filter((w) => !w.draft)
  if (!data.writing.length) return null
  const list = (items, empty) => (items.length ? el("ul", { class: "mine-list" }, items.map(writeupItem)) : el("p", { class: "empty" }, empty))
  return block("write-ups", onward("all", "#/writeups"),
    el("h3", {}, `drafts · ${drafts.length}`), list(drafts.filter((w) => w.id !== shown).slice(0, SHOWN), drafts.length ? "only the one above." : "no drafts. a clean desk ^^"),
    el("h3", { title: "published in your files. studio cannot see what you have pushed" }, `published here · ${published.length}`), list(published.filter((w) => w.id !== shown).slice(0, 3), published.length ? "only the one above." : "nothing published yet."))
}

/* so far */

function soFar(data) {
  const n = data.numbers
  if (!n) return block("so far", onward("statistics", "#/statistics"), uncounted())
  const only = n.total - n.website
  const row = (label, value, cls, icon) => el("li", { class: cls }, icon && drawing("icon", art.icons[icon]), el("span", { class: "grow" }, label), el("b", {}, String(value)))
  const listed = [...data.practice.map((p) => row(p.label, p.total, undefined, p.icon)), ...data.competitions.map((c) => row(c.name, c.total, undefined, "trophy"))]
  return block("so far", onward("statistics", "#/statistics"),
    el("p", { class: "total" }, el("strong", {}, String(n.total)), el("span", { class: "soft" }, n.total === 1 ? "solve" : "solves")),
    el("ul", { class: "sums" },
      row("practice", n.practice),
      n.archive > 0 && row("of those, ctf archive", n.archive, "of-which"),
      row("competition solves", n.competition),
      row("competitions played", n.played, "apart")),
    only > 0 && el("p", { class: "hint" }, `${only} private archive solve${only === 1 ? " is" : "s are"} only here. your website shows ${n.website}.`),
    n.elsewhere > 0 && el("p", { class: "hint" }, `statistics also has ${count(n.elsewhere, "solve")} you keep private, not in this number.`),
    listed.length > 0 && el("details", { class: "rest" }, el("summary", {}, "by platform and competition"), el("ul", { class: "sums" }, listed)))
}

/** quiet while all is well: what needs doing is said under needs attention */
function safety(data, backUp) {
  const { last, changed } = data.backup
  return el("section", { class: "safety" },
    drawing("icon", art.icons.misc),
    el("p", { class: "grow" }, el("a", { href: "#/backups" }, last ? `backed up ${ago(last)}` : "no backup yet"), el("small", {}, changed ? `${count(changed, "file")} ${last ? "changed since" : "to copy"}` : last ? "everything has a copy ^^" : "there is nothing to copy yet.")),
    changed > 0 && backUp)
}

export function homePage(data, { cat, banners, ahead, backUp }) {
  const left = resume(data.writing)
  return el("div", { class: "page home-page" },
    el("header", { class: "hero home" },
      el("div", {}, el("h1", {}, "where were we?"), el("p", { class: "soft" }, day(data.today, { weekday: "long", day: "numeric", month: "long" }))),
      el("a", { class: "btn lav capture-go", href: "#/capture", title: "ctrl+alt+c" }, "quick capture"),
      cat),
    banners,
    welcomeCard(data),
    el("div", { class: "columns" },
      el("div", { class: "stack" }, left.node, needs(data.attention), activity(data), writing(data, left.id)),
      el("div", { class: "stack" }, soFar(data), ahead, safety(data, backUp),
        el("p", {}, el("a", { class: "faint", href: "https://rinlopable.github.io/", target: "_blank", rel: "noreferrer" }, "live site ↗")))))
}
