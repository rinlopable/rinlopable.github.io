// record one solve: a practice lab, an old ctf challenge, or one from a competition,
// and what happens with its write-up. everything is shown before it is saved.
// the same choices, seen from a write-up, are in `linkPanel`.
import { api, count, el, $, go, notice, remember, send } from "./ui.js"
import { modal, review, savedNotice } from "./save-preview.js"
import { load as loadCompetitions, picker } from "./competitions.js"
import { change, moveTo } from "./practice.js"
import { SAME } from "./entry-table.js"
import { CATEGORIES } from "./writeups.js"
import { rowOf } from "../services/practice/rows.ts"

const KINDS = {
  practice: ["a practice platform", "picoCTF, PortSwigger and the like. counts as practice."],
  archive: ["an old ctf challenge", "the event was already over. counts as practice, never as taking part."],
  competition: ["a competition", "you solved it while you were playing the event."],
}
const STATUS = [["solved", "solved"], ["doing", "in progress"], ["stuck", "stuck"], ["want", "not tried yet"]]
const NEW = "new"

export const recordRoute = (kind, more = {}) => {
  const query = new URLSearchParams(Object.entries(more).filter(([, v]) => v)).toString()
  return `#/record/${kind}${query ? `?${query}` : ""}`
}

const day = (iso) => (iso ? iso.split("-").reverse().join("/") : "")
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
/** "BroncoCTF 2026" is the event BroncoCTF of 2026 */
const eventParts = (name) => {
  const found = name.match(/^(.*?)[\s-]*((?:19|20)\d\d)$/)
  return found ? { event: found[1], year: found[2] } : { event: name, year: "" }
}

export async function recordPage(hash) {
  const [path, search = ""] = hash.split("?")
  const kind = Object.hasOwn(KINDS, path.split("/")[2]) ? path.split("/")[2] : "practice"
  const ask = new URLSearchParams(search)
  const [data, competitions] = await Promise.all([api("/api/practice"), loadCompetitions()])
  if (location.hash !== hash) return
  if (data.pending || competitions.pending) return go(kind === "competition" ? "#/competitions" : "#/practice")

  const from = ask.get("writeup")
  const opened = from ? await api(`/api/writeups/doc?id=${encodeURIComponent(from)}`).catch(() => undefined) : undefined
  const doc = opened
  if (location.hash !== hash) return
  const meta = opened?.meta ?? {}

  const archives = data.platforms.filter((p) => p.archive)
  const platforms = [...data.platforms.filter((p) => !p.archive && p.kind !== "synced"), ...(data.unused ?? []).filter((u) => u.id === "tryhackme" || u.id === "htb")]
  const group = doc && opened?.group?.kind === "competition" ? eventParts(opened.group.name) : undefined
  const matching = group && archives.find((p) => slug(p.archive.event) === slug(group.event) && String(p.archive.year ?? "") === group.year)

  const fields = {
    name: meta.title ?? ask.get("name") ?? "",
    category: meta.category && meta.category !== "notes" ? meta.category : "",
    day: day(meta.solved),
    time: meta.solvedTime ?? "",
    difficulty: meta.difficulty ?? "",
    tags: (meta.tags ?? []).join(", "),
    url: "",
    notes: "",
  }
  const more = { also: "", points: meta.points === undefined ? "" : String(meta.points), author: meta.challengeAuthor ?? "", repo: "" }
  const event = { event: group?.event ?? "", year: group?.year ?? "", url: "", repo: "", public: false }
  let chosen = kind === "archive" ? (ask.get("event") ?? matching?.id ?? (group ? NEW : (archives[0]?.id ?? NEW)))
    : kind === "competition" ? (ask.get("event") ?? competitions.events.find((e) => doc && e.folder === doc.id.split("/")[0])?.id ?? NEW)
      : (ask.get("platform") ?? platforms[0]?.id ?? "picoctf")
  let status = "solved"
  let writing = from ? "link" : "later"
  let linked = from ?? ""

  const text = (target, key, label, props = {}) => el("div", { class: "field" }, el("label", { for: `r-${key}` }, label),
    el("input", { id: `r-${key}`, autocomplete: "off", ...props, value: target[key], oninput: (e) => (target[key] = e.target.value) }))

  /* where it happened */

  const newEvent = el("div", { class: "form", hidden: chosen !== NEW },
    el("div", { class: "two" }, text(event, "event", kind === "archive" ? "event name" : "competition name", { placeholder: "BroncoCTF" }),
      kind === "archive" && text(event, "year", "year", { inputmode: "numeric", placeholder: "2026" })),
    kind === "archive" && el("details", {}, el("summary", {}, "more about the event"),
      el("div", { class: "form" },
        el("div", { class: "two" }, text(event, "url", "event website", { placeholder: "https://" }), text(event, "repo", "archive or repository", { placeholder: "https://" })),
        el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "r-public", onchange: (e) => (event.public = e.target.checked) }), "count its solves on the website"),
        el("p", { class: "hint" }, "off: only you see it. on: numbers and days join one “ctf archive” line. never the event or challenge names."))))
  const options = kind === "archive" ? [...archives.map((p) => [p.id, p.name]), [NEW, "a new event…"]]
    : kind === "competition" ? [...competitions.events.map((e) => [e.id, e.name]), [NEW, "a new competition…"]]
      : platforms.map((p) => [p.id, p.name])
  const whereLabel = kind === "practice" ? "platform" : "event"
  const where = el("div", { class: "field" }, el("label", { for: "r-where" }, whereLabel),
    picker(whereLabel, chosen, options, (v) => { chosen = v; newEvent.hidden = v !== NEW }, { id: "r-where" }))

  /* the challenge */

  const solvedOnly = el("div", { class: "two" }, text(fields, "day", "solved date", { placeholder: "dd/mm/yyyy, or empty", inputmode: "numeric" }), text(fields, "time", "time", { placeholder: "14:05" }))
  const challenge = [
    text(fields, "name", "challenge or lab", { required: true, autofocus: !fields.name }),
    el("div", { class: "two" }, text(fields, "category", "category", { list: "r-categories", placeholder: "crypto" }),
      kind === "archive" && el("div", { class: "field" }, el("label", { for: "r-status" }, "where are you with it"),
        picker("status", status, STATUS, (v) => { status = v; solvedOnly.hidden = writeupBox.hidden = v !== "solved" }, { id: "r-status" }))),
    el("datalist", { id: "r-categories" }, Object.keys(CATEGORIES).filter((k) => k !== "notes").map((k) => el("option", { value: k }))),
    solvedOnly,
    el("details", { class: "more" }, el("summary", {}, "more details, all optional"),
      el("div", { class: "form" },
        el("div", { class: "two" }, text(fields, "difficulty", "difficulty"), text(fields, "tags", "tags", { placeholder: "rsa, sqli" })),
        kind !== "practice" && el("div", { class: "two" }, text(more, "points", "original points", { inputmode: "numeric" }), text(more, "author", "challenge author")),
        kind === "archive" && text(more, "also", "other categories", { placeholder: "forensics, misc" }),
        kind === "archive" ? el("div", { class: "two" }, text(fields, "url", "original challenge link", { placeholder: "https://" }), text(more, "repo", "archive or repository link", { placeholder: "https://" }))
          : kind === "practice" && text(fields, "url", "link", { placeholder: "https://" }),
        el("div", { class: "field" }, el("label", { for: "r-notes" }, "notes, private"), el("textarea", { id: "r-notes", rows: 3, oninput: (e) => (fields.notes = e.target.value) })))),
  ]

  /* its write-up */

  const free = data.writeups
  const pick = el("div", { class: "field", hidden: writing !== "link" }, el("label", { for: "r-link" }, "which one"),
    picker("writeup", linked, [["", "choose a write-up…"], ...free.map((w) => [w.id, `${w.title} · ${w.group} · ${w.status}`])], (v) => (linked = v), { id: "r-link" }))
  const way = (value, label) => el("label", { class: "confirm" }, el("input", { type: "radio", name: "writing", value, checked: writing === value, onchange: () => { writing = value; pick.hidden = value !== "link" } }), label)
  const writeupBox = el("fieldset", { class: "form writing" }, el("legend", {}, "write-up"),
    from
      ? el("p", {}, "it gets linked to ", el("b", {}, doc?.title ?? from), ".")
      : [way("later", "i'll write it later"), way("draft", "write from scratch: a private draft"), way("import", "import a file i already wrote"), way("link", "link an existing draft or published write-up"), pick])

  /* looked at, then saved */

  const row = () => ({ ...rowOf({}), ...fields, ...(status !== "solved" && { day: "", time: "" }) })
  const then = () => (writing === "draft" ? { draft: true } : writing === "link" ? { link: linked } : undefined)
  const after = async (done, target) => {
    if (writing === "import") {
      remember.set("studio-after-record", { name: fields.name, kind })
      await moveTo("#/import")
      return notice("saved. now bring the file in, then use “link or record a solve” on the draft.")
    }
    await moveTo(from ? `#/edit/${from}` : target(done))
  }

  async function saveCompetition() {
    const rows = [{ row: { name: fields.name, category: fields.category || "misc", day: fields.day, time: fields.time, difficulty: fields.difficulty, points: more.points, author: more.author, tags: fields.tags }, ...(fields.notes && { notes: fields.notes }) }]
    const link = writing === "link" ? linked : undefined
    const op = chosen === NEW
      ? { type: "create", fields: { name: event.event.trim() }, rows, ...(link && { link }) }
      : { type: "add", event: chosen, rows, ...(link && { link }) }
    for (;;) {
      const { preview } = await send("/api/competitions/plan", { op, base: competitions.base })
      const open = preview.rows.find((r) => r.state === "decide")
      if (!open) break
      let answer = ""
      const sure = await modal("is it the same one?", el("div", { class: "form" }, el("p", { class: "soft" }, `${open.why}: ${open.recorded}`),
        picker("your answer", "", SAME("decide"), (v) => (answer = v))), { label: "go on", run: () => { if (!answer) throw new Error("choose one first"); return true } })
      if (!sure) return
      rows[0].decision = answer
    }
    const done = await review(op, competitions.base, "record this competition solve?", "save", "competitions")
    if (!done) return
    let draft
    if (writing === "draft") {
      const { events } = await loadCompetitions()
      const solve = events.flatMap((e) => e.solves).find((s) => s.name === fields.name.trim() && !s.writeup)
      if (solve) draft = (await send("/api/competitions/draft", { uid: solve.uid })).id
    }
    await after(done, () => (draft ? `#/edit/${draft}` : done.opened ? `#/competition/${done.opened}` : "#/competitions"))
    if (writing !== "import") savedNotice("solve recorded.", done, async () => moveTo("#/competitions"))
  }

  async function savePractice() {
    const rows = [{ row: row(), ...(fields.notes && { notes: fields.notes }), ...(kind === "archive" && { more }) }]
    const newOne = chosen === NEW && { ...event, public: event.public || undefined }
    let op
    if (kind === "practice") {
      // a platform the website knows may not be in your list yet: adding the row puts it there
      op = { type: "add", platform: chosen, rows, ...(then() && { then: then() }) }
    } else if (status === "solved") {
      op = { type: "archive", ...(newOne ? { event: newOne } : { platform: chosen }), rows, ...(then() && { then: then() }) }
    } else {
      const { name, category, difficulty, tags, url, notes } = fields
      op = { type: "archive", ...(newOne ? { event: newOne } : { platform: chosen }), todo: [{ name, category, difficulty, tags, url, notes, status }] }
    }
    const done = await change(op, data, { title: status === "solved" ? "record this solve?" : "add it to the archive?", label: "save", text: status === "solved" ? "solve recorded." : "added. it counts once you solve it.", again: async (result) => {
      if (result) await after(result, (d) => (d.opened?.includes("/") ? `#/edit/${d.opened}` : `#/platform/${d.opened || chosen}`))
    }, after: async () => moveTo(kind === "archive" ? "#/practice/archive" : "#/practice") })
    return done
  }

  const button = el("button", { class: "btn solid", type: "submit" }, "review")
  const back = kind === "competition" ? "#/competitions" : kind === "archive" ? "#/practice/archive" : "#/practice"
  $("#main").replaceChildren(el("div", { class: "page narrow" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => history.length > 1 ? history.back() : go(back) }, "← back"),
      el("h1", {}, "record a solve"), el("p", { class: "soft" }, "a name is enough. you see what changes before anything is saved.")),
    el("nav", { class: "tabs", "aria-label": "kind of solve" }, Object.entries(KINDS).map(([k, [name]]) =>
      el("a", { href: recordRoute(k, { writeup: from }), "aria-current": k === kind ? "page" : undefined }, name))),
    el("p", { class: "hint" }, KINDS[kind][1]),
    el("form", { class: "form", onsubmit: async (e) => {
      e.preventDefault()
      button.disabled = true
      try {
        if (!fields.name.trim()) throw new Error("it needs a name")
        if (chosen === NEW && !event.event.trim()) throw new Error("the event needs a name")
        if (status === "solved" && writing === "link" && !linked) throw new Error("choose the write-up to link")
        await (kind === "competition" ? saveCompetition() : savePractice())
      } catch (error) {
        if (error.status !== 401) notice(error.message, true)
      } finally {
        button.disabled = false
      }
    } }, where, newEvent, challenge, writeupBox, el("div", {}, button))))
}

/* a published article that is really from the archive */

export async function reclassifyForm(id) {
  const [data, doc] = await Promise.all([api("/api/practice"), api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)])
  const events = data.platforms.filter((p) => p.archive)
  const same = events.find((p) => slug(p.archive.event) === slug(doc.group.name))
  let platform = same?.id ?? ""
  let name = doc.group.name
  let year = ""
  let show = false
  const fresh = el("div", { class: "two" },
    el("div", { class: "field" }, el("label", { for: "rc-name" }, "event"), el("input", { id: "rc-name", value: name, oninput: (e) => (name = e.target.value) })),
    el("div", { class: "field" }, el("label", { for: "rc-year" }, "year (optional)"), el("input", { id: "rc-year", inputmode: "numeric", placeholder: "2026", oninput: (e) => (year = e.target.value) })))
  fresh.hidden = Boolean(platform)
  const answer = await modal("make it archived practice", el("div", { class: "form" },
    el("p", { class: "soft" }, el("b", {}, doc.title), " stays at the same address, with the same text. it then counts as practice, never as taking part in the event."),
    el("div", { class: "field" }, el("label", { for: "rc-event" }, "archived event"),
      picker("archived event", platform, [...events.map((p) => [p.id, p.name]), ["", "a new one"]], (v) => { platform = v; fresh.hidden = Boolean(v) }, { id: "rc-event" })),
    fresh,
    el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "rc-show", onchange: (e) => (show = e.target.checked) }), "count this event on the website (numbers and days only, no names)"),
    el("p", { class: "hint" }, "next you see every file that changes. nothing goes online until you commit and push.")),
    { label: "show me the changes", run: () => { if (!platform && !name.trim()) throw new Error("the event needs a name"); return true } })
  if (!answer) return false
  const done = await review({ type: "reclassify", writeup: id, ...(platform ? { platform } : { event: { event: name.trim(), ...(year.trim() && { year: year.trim() }) } }), ...(show && { show }) }, data.base, "make these changes?", "save these files", "practice")
  if (done) savedNotice("saved. it is archived practice now.", done, async () => go("#/practice/archive"))
  return done
}

/* the same, seen from a write-up */

/** what can be done for one write-up: link a solve you have, record one, or leave it */
export async function linkPanel(id) {
  const [data, competitions, doc] = await Promise.all([api("/api/practice"), loadCompetitions(), api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)])
  const taken = (s) => s.writeup
  const solves = [
    ...data.platforms.filter((p) => p.id !== "pwncollege").flatMap((p) => p.items.filter((i) => !taken(i)).map((i) => ({ value: `p|${p.id}|${i.ref}`, name: i.name, label: `${i.name} · ${p.archive ? `${p.name}, ctf archive` : p.name}` }))),
    ...competitions.events.flatMap((e) => e.solves.filter((s) => !taken(s)).map((s) => ({ value: `c|${s.uid}`, name: s.name, label: `${s.name} · ${e.name}, competition` }))),
  ].sort((a, b) => Number(slug(b.name) === slug(doc.title)) - Number(slug(a.name) === slug(doc.title)) || a.label.localeCompare(b.label))
  const likely = solves.filter((s) => slug(s.name) === slug(doc.title))
  let value = ""
  const option = (kind, title, about) => el("li", {}, el("button", { class: "btn", type: "button", "data-record": kind, onclick: (e) => { e.target.closest("dialog").leave(null); go(recordRoute(kind, { writeup: id })) } }, el("b", {}, title), el("small", {}, about)))
  const chosen = await modal("link or record a solve", el("div", { class: "form link-panel" },
    el("p", { class: "soft" }, "for ", el("b", {}, doc.title), ". the write-up itself is not published by this."),
    likely.length > 0 && el("p", { class: "notice" }, `${count(likely.length, "solve")} with this name ${likely.length === 1 ? "is" : "are"} recorded. link instead of recording it again.`),
    solves.length > 0 && el("div", { class: "field" }, el("label", { for: "l-solve" }, "link a solve you have"),
      picker("solve", value, [["", "choose a solve…"], ...solves.map((s) => [s.value, s.label])], (v) => (value = v), { id: "l-solve" })),
    el("p", {}, "or record it now:"),
    el("ul", { class: "record-choices" }, option("practice", "platform practice", "a lab or challenge on a practice site"), option("archive", "archived ctf", "you solved it after the event"), option("competition", "competition", "you solved it while playing")),
    el("p", { class: "hint" }, "or just close this: a write-up is fine on its own and adds no solve.")),
    { label: solves.length ? "link it" : undefined, run: () => { if (!value) throw new Error("choose a solve first"); return value } })
  if (!chosen) return false
  const [type, a, b] = chosen.split("|")
  if (type === "p") return change({ type: "link", platform: a, ref: b, writeup: id }, data, { title: "link them?", label: "link", text: "linked.", again: async () => {} })
  const done = await review({ type: "link", uid: a, writeup: id }, competitions.base, "link them?", "link", "competitions")
  if (done) savedNotice("linked.", done, async () => {})
  return done
}
