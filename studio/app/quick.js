// Quick import: drop a .md or a .zip on home or write-ups, look once, keep it as a private draft.
// It is the import center's own session, review and create, so every safeguard is the same.
import { act, api, confirmation, count, csrfToken, dialog, el, $, go, notice, send } from "./ui.js"
import { CATEGORIES } from "./writeups.js"
import { dateInput, previewTheme } from "./parts.js"
import { previewNode } from "./save-preview.js"

const IS_MARKDOWN = /\.(md|markdown)$/i
const IS_PICTURE = /\.(png|jpe?g|gif|webp)$/i
const IS_ZIP = /\.zip$/i
// an address studio made up because the title has no a–z
const MADE_UP = /^challenge-\d{8}(-\d+)?$/
const KINDS = [["", "not set"], ["competition", "competition"], ["practice", "practice"], ["archive", "archived ctf"], ["note", "note"]]

/* dropping */

/** every file that was dropped, with its path when a folder was */
async function filesIn(transfer) {
  const entries = [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean)
  if (!entries.length) return [...transfer.files].map((file) => ({ file, path: file.name }))
  const out = []
  async function walk(entry, folder) {
    // nobody's write-up is this big: a whole disk dropped by mistake stops here
    if (out.length > 400) return
    const path = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isFile) out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), path })
    else {
      const reader = entry.createReader()
      for (;;) {
        const some = await new Promise((ok, no) => reader.readEntries(ok, no))
        if (!some.length) break
        for (const one of some) await walk(one, path)
      }
    }
  }
  for (const entry of entries) await walk(entry, "")
  return out
}

export async function quickImport(items) {
  const usable = items.filter(({ path }) => (IS_MARKDOWN.test(path) || IS_PICTURE.test(path) || IS_ZIP.test(path)) && !/(^|\/)\./.test(path))
  if (!usable.some(({ path }) => IS_MARKDOWN.test(path) || IS_ZIP.test(path))) return notice("quick import takes .md files (and their pictures), or a .zip of them. pdf and word go through import.", true)
  const form = new FormData()
  for (const { file, path } of usable) form.append("files", file, path)
  try {
    const { id } = await api("/api/import/markdown", { method: "POST", headers: { "x-studio-csrf": csrfToken() }, body: form })
    go(`#/quick/${id}`)
  } catch (error) {
    notice(error.message, true)
  }
}

const HERE = () => location.hash === "" || location.hash === "#/" || location.hash === "#/writeups"

/** once, from the shell */
export function watchDrops() {
  let depth = 0
  const over = (on) => document.body.classList.toggle("dropping", on)
  const mine = (e) => HERE() && e.dataTransfer?.types.includes("Files") && $("#main .page")
  addEventListener("dragenter", (e) => { if (mine(e)) { depth++; over(true) } })
  addEventListener("dragleave", (e) => { if (mine(e) && --depth <= 0) { depth = 0; over(false) } })
  addEventListener("dragover", (e) => { if (mine(e)) e.preventDefault() })
  addEventListener("drop", (e) => {
    depth = 0
    over(false)
    if (!mine(e)) return
    e.preventDefault()
    filesIn(e.dataTransfer).then(quickImport).catch((error) => notice(error.message, true))
  })
}

/** the same without a mouse */
export function pickMarkdown() {
  const input = el("input", { type: "file", multiple: true, accept: ".md,.markdown,.zip,.png,.jpg,.jpeg,.gif,.webp", hidden: true, id: "quick-files", onchange: (e) => quickImport([...e.target.files].map((file) => ({ file, path: file.name }))) })
  return el("span", {}, el("button", { class: "btn", type: "button", onclick: () => input.click() }, "quick import .md / .zip"), input)
}

/* the one screen */

export async function quickPage(id) {
  const here = `#/quick/${id}`
  const [opened, practice] = await Promise.all([api(`/api/import/open?id=${id}`), api("/api/practice")])
  if (location.hash !== here) return
  const { document: doc, work, events, hints = {} } = opened
  if (!doc || doc.kind !== "markdown") return go(`#/import/${id}`)
  let rev = opened.session.rev
  let at = 0
  let latest
  const section = () => work.sections[at]
  const about = () => doc.pieces[at].about ?? {}
  /** what would be written for one file. none when you leave that file out */
  const draftOf = (i) => latest?.review.drafts.find((d) => d.section === work.sections[i].id)
  const chosen = () => work.sections.filter((s) => s.chosen)
  /** an event's name never says you played it, so that is asked */
  function unasked(i) {
    const s = work.sections[i]
    const draft = draftOf(i)
    if (!draft || s.solve || s.solveKind || draft.meta.category === "notes" || !draft.event.name || work.defaults.archive) return false
    return (events.find((e) => e.slug === draft.event.slug)?.kind ?? "competition") === "competition"
  }
  const plain = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "")

  const archives = practice.platforms.filter((p) => p.archive)
  const platforms = [...practice.platforms.filter((p) => !p.archive && p.kind !== "synced"), ...practice.unused]
  const platformNamed = (name) => platforms.find((p) => plain(p.id) === plain(name) || plain(p.name) === plain(name))?.id

  /* preview */

  const frame = el("iframe", { class: "quick-frame", sandbox: "allow-scripts", allow: "clipboard-write", src: "/preview.html", title: "how it will look" })
  const images = new Map()
  let framed = false
  async function preview() {
    if (!framed || !latest) return
    const draft = draftOf(at)
    if (!draft) return
    const { cover, ...meta } = draft.meta
    const mine = at
    const result = await send("/api/render", { body: section().text, meta: { ...meta, ...(cover && { cover }), title: draft.title }, group: draft.event.name || "no event yet", draft: true })
    await Promise.all(result.assets.filter((ref) => !images.has(ref)).map(async (ref) => {
      const p = await api(`/api/import/picture?id=${id}&name=${encodeURIComponent(ref.slice(9))}`).catch(() => null)
      if (p) images.set(ref, `data:${p.mime};base64,${p.data}`)
    }))
    if (mine !== at || !frame.isConnected) return
    frame.contentWindow.postMessage({ type: "show", html: result.html, images: Object.fromEntries(images), theme: previewTheme(), still: document.documentElement.dataset.motion === "reduce" }, "*")
  }
  const onMessage = (event) => {
    if (!frame.isConnected) return removeEventListener("message", onMessage)
    if (event.source === frame.contentWindow && event.data?.type === "ready") {
      framed = true
      preview()
    }
  }
  addEventListener("message", onMessage)

  /* saving: one after the other, so two changes never cross */

  let chain = Promise.resolve()
  async function look() {
    latest = await api(`/api/import/review?id=${id}`)
    if (location.hash === here) sync()
  }
  const queue = (task) => (chain = chain.then(task).catch((error) => notice(error.message, true)))
  const store = () => queue(async () => {
    rev = (await send("/api/import/save", { id, rev, work })).rev
    await look()
    await preview()
  })
  const patch = (change) => {
    work.sections[at] = { ...section(), ...change }
    store()
  }
  const detail = (key, value) => patch({ meta: { ...section().meta, [key]: value === "" ? null : value } })

  /* the fields. built once per file, so typing and focus are never pulled away */

  const input = (name, onchange, props = {}) => el("input", { id: `q-${name}`, ...props, onchange: (e) => onchange(e.target.value.trim()) })
  const field = (label, control, ...more) => el("div", { class: "field" }, el("label", { for: control.id }, label), control, ...more)

  // another title or event may be another solve, so a link is not carried over
  const title = input("title", (v) => patch({ title: v, solve: "", ...(MADE_UP.test(section().slug) && /[a-z]{2}/i.test(v) && { slug: "" }) }))
  const event = input("event", (v) => patch({ eventName: v, event: "", solve: "" }), { list: "q-events", autocomplete: "off" })
  const slug = input("slug", (v) => patch({ slug: v }), { placeholder: "lowercase-with-dashes", spellcheck: "false" })
  const category = el("select", { id: "q-category", onchange: (e) => detail("category", e.target.value) },
    el("option", { value: "" }, "choose…"), Object.entries(CATEGORIES).map(([key, label]) => el("option", { value: key }, label)))
  const platform = el("select", { id: "q-platform", onchange: (e) => patch({ to: e.target.value }) })
  const platformField = field("where", platform)
  const kinds = el("fieldset", { class: "quick-kinds" }, el("legend", { class: "label-text" }, "how was it solved?"),
    KINDS.map(([value, label]) => el("label", {}, el("input", { type: "radio", name: "q-kind", value, onchange: () => {
      work.sections[at] = { ...section(), solveKind: value || undefined, to: undefined }
      drawPlatforms()
      store()
    } }), label)))
  const solved = el("div", { class: "field" })
  const written = el("div", { class: "field" })
  const difficulty = input("difficulty", (v) => detail("difficulty", v))
  const points = input("points", (v) => detail("points", v === "" ? "" : Number(v)), { type: "number", min: "0" })
  const author = input("author", (v) => detail("challengeAuthor", v))
  const tags = input("tags", (v) => detail("tags", v.split(",").map((t) => t.trim()).filter(Boolean)), { placeholder: "comma, separated" })
  const description = input("description", (v) => detail("description", v))
  const address = el("p", { class: "hint" })
  const more = el("details", {}, el("summary", {}, "more details"),
    el("div", { class: "quick-fields" }, field("written", written), field("difficulty", difficulty), field("points", points), field("challenge author", author), field("tags", tags), field("public summary", description), field("address (the end of the link)", slug, address)))
  written.id = "q-written"
  solved.id = "q-solved"

  function drawPlatforms() {
    const kind = section().solveKind
    platformField.hidden = kind !== "practice" && kind !== "archive"
    if (kind === "practice" && !section().to) section().to = platformNamed(about().platform ?? "")
    const list = kind === "archive" ? [{ id: "", name: "this event" }, ...archives] : [{ id: "", name: "choose…" }, ...platforms]
    platform.replaceChildren(...list.map((p) => el("option", { value: p.id, selected: p.id === (section().to ?? "") }, p.name)))
  }

  /* what needs you, and what will happen */

  const issues = el("div", { class: "quick-issues", role: "status" })
  const effects = el("ul", { class: "quick-effects" })
  const save = el("button", { class: "btn solid", type: "button", id: "q-save", onclick: (e) => act(e.currentTarget, "saving…", () => create()) })
  const record = el("button", { class: "btn lav", type: "button", id: "q-record", onclick: (e) => act(e.currentTarget, "checking…", withSolve) }, "save draft + record solve")
  const publish = el("button", { class: "btn", type: "button", id: "q-publish", onclick: (e) => act(e.currentTarget, "saving…", () => create("review")) }, "save, then review to publish")

  async function create(then) {
    await chain
    const { review, token } = latest
    const stuck = work.sections.findIndex((s, i) => s.chosen && (unasked(i) || draftOf(i)?.errors.length || draftOf(i)?.duplicates.some((d) => d.blocking)))
    if (stuck >= 0 && stuck !== at) choose(stuck)
    if (stuck >= 0 || !review.ready) return notice("a few things above still need you.", true)
    const made = await send("/api/import/create", { id, token, confirm: true })
    const one = made.drafts.length === 1 ? made.drafts[0].id : ""
    go(then === "review" && one ? `#/review/${encodeURIComponent(one)}` : one ? `#/edit/${one}` : "#/writeups")
  }

  /** what changes in your solves is shown first, and saved only when you say so */
  async function withSolve() {
    await chain
    const stuck = work.sections.findIndex((s, i) => s.chosen && unasked(i))
    if (stuck >= 0) {
      choose(stuck)
      return notice("say how it was solved first.", true)
    }
    const before = work.sections.map((s) => ({ ...s }))
    work.sections = work.sections.map((s) => {
      const record = { competition: "new", practice: "practice", archive: "archive" }[s.solveKind]
      return record ? { ...s, record } : s
    })
    await store()
    const problems = latest.review.drafts.flatMap((d) => (d.record?.problem ? [`${d.title}: ${d.record.problem}`] : []))
    const ok = latest.review.ready && !problems.length
    const content = el("div", {}, problems.length > 0 && el("ul", { class: "says error" }, problems.map((p) => el("li", {}, p))), previewNode(latest.review.solves))
    const yes = await dialog(ok ? "save the draft and record the solve?" : "the solve cannot be recorded like this", content, ok ? [{ label: "save both", value: true }] : [{ label: "back to the details", value: false }])
    if (yes === true) return create()
    work.sections = before
    await store()
  }

  function says(draft) {
    const kind = section().solveKind
    const lines = [`a private draft: ${draft.event.slug && draft.id.split("/")[1] ? draft.path : "needs an event and an address first"}`]
    if (draft.event.isNew && draft.event.name) lines.push(`a new ${kind === "practice" || kind === "note" ? "platform or folder" : "event"}: “${draft.event.name}”`)
    if (draft.pictures.length) lines.push(`${count(draft.pictures.length, "picture")} copied beside it`)
    if (kind === "practice" || kind === "archive") lines.push("marked as solved outside a competition: it never counts as taking part")
    else if (kind === "competition") lines.push("a competition write-up: publishing it counts this event as one you played")
    else if (kind !== "note" && !draft.solve) lines.push("not marked: if you did not play live, choose practice or archived ctf before publishing")
    if (draft.solve) lines.push(`it belongs to your solve “${draft.solve.name}”, so nothing is counted twice`)
    lines.push("nothing is published, and no solve is recorded unless you choose it")
    return lines
  }

  const row = (text, label, onclick, bad) => el("li", { class: bad ? "bad" : "" }, el("span", {}, text), el("button", { class: "btn small", type: "button", onclick }, label))
  /** what folders and your own records suggest. nothing here is used until you press it */
  function offers(draft) {
    const hint = hints[section().id] ?? {}
    const list = []
    const link = (uid) => patch({ solve: uid })
    if (draft.solve) list.push(row(`linked to your solve “${draft.solve.name}”`, "don’t link", () => patch({ solve: "" })))
    else {
      const match = draft.record?.match ?? hint.solve
      if (match) list.push(row(`is this your solve “${match.name}”${match.event ? ` from ${match.event}` : ""}?`, "yes, link it", () => link(match.uid)))
    }
    if (hint.category && !draft.meta.category) list.push(row(`it is in a folder called ${hint.category}`, "use as category", () => detail("category", hint.category)))
    if (hint.event && !draft.event.name) list.push(row(`it is in a folder of ${hint.event}`, "use as event", () => patch({ eventName: hint.event, event: "" })))
    // answer once for a whole zip
    const others = work.sections.filter((s, i) => i !== at && s.chosen)
    const all = (test, change) => {
      work.sections = work.sections.map((s, i) => (i !== at && s.chosen && test(i) ? { ...s, ...change } : s))
      store()
    }
    if (draft.event.name && others.some((s) => !draftOf(work.sections.indexOf(s))?.event.name)) list.push(row(`other files have no event`, `use “${draft.event.name}” for them`, () => all((i) => !draftOf(i)?.event.name, { eventName: draft.event.name, event: "" })))
    if (section().solveKind && work.sections.some((s, i) => i !== at && s.chosen && unasked(i))) list.push(row(`other files do not say how they were solved`, `same answer for them`, () => all(unasked, { solveKind: section().solveKind, to: section().to })))
    return list
  }

  function problemsOf(draft) {
    const list = draft.errors.map((text) => el("li", { class: "bad" }, text))
    if (unasked(at)) list.push(el("li", { class: "bad" }, "how was it solved? pick one above. studio does not guess that from the event name"))
    for (const d of draft.duplicates) {
      list.push(el("li", { class: d.blocking ? "bad" : "" }, el("span", {}, `${d.why}: “${d.title}”`),
        d.key && el("button", { class: "btn small", type: "button", onclick: () => { work.distinct = [...work.distinct, d.key]; store() } }, "it is something else")))
    }
    for (const w of draft.warnings) {
      list.push(el("li", {}, el("span", {}, w.message), el("button", { class: "btn small", type: "button", onclick: () => { work.checked = [...work.checked, w.key]; store() } }, "seen")))
    }
    return list
  }

  function marks() {
    for (const [i, button] of [...files.querySelectorAll("button")].entries()) {
      const draft = draftOf(i)
      const needs = draft && (unasked(i) || draft.errors.length || draft.duplicates.some((d) => d.blocking))
      button.textContent = `${work.sections[i].title}${needs ? " · needs you" : draft ? "" : " · left out"}`
    }
  }

  function sync() {
    const draft = draftOf(at)
    const many = work.sections.length > 1
    keep.hidden = !many
    keep.querySelector("input").checked = section().chosen
    form.hidden = !draft
    marks()
    save.textContent = many ? `save ${count(chosen().length, "private draft")}` : "save private draft"
    save.disabled = !chosen().length
    record.hidden = !chosen().some((s) => s.solveKind && s.solveKind !== "note")
    publish.hidden = many
    if (!draft) {
      issues.replaceChildren()
      effects.replaceChildren(el("li", {}, "nothing for this file. it is left out"))
      return
    }
    const put = (node, value) => {
      if (document.activeElement !== node) node.value = value ?? ""
    }
    put(title, draft.title)
    put(event, draft.event.name)
    put(category, draft.meta.category)
    put(slug, section().slug || draft.id.split("/")[1])
    put(difficulty, draft.meta.difficulty)
    put(points, draft.meta.points)
    put(author, draft.meta.challengeAuthor)
    put(tags, draft.meta.tags?.join(", "))
    put(description, draft.meta.description)
    for (const [node, key] of [[solved, "solved"], [written, "written"]]) {
      if (node.contains(document.activeElement)) continue
      const date = dateInput(draft.meta[key] ?? "", (v) => detail(key, v), { "aria-label": key })
      node.replaceChildren(...[key === "solved" && el("label", {}, "solved"), date.input, date.note].filter(Boolean))
    }
    for (const radio of kinds.querySelectorAll("input")) radio.checked = radio.value === (section().solveKind ?? "")
    const list = [...problemsOf(draft), ...offers(draft)]
    issues.replaceChildren(...(list.length ? [el("h2", {}, "needs a look"), el("ul", {}, list)] : []))
    const made = MADE_UP.test(section().slug)
    address.textContent = made ? "made up, because this title cannot be written in a–z. change it if you like" : ""
    if (made || !slug.value || draft.duplicates.some((d) => d.blocking)) more.open = true
    effects.replaceChildren(...says(draft).map((line) => el("li", {}, line)))
  }

  const files = el("div", { class: "quick-files", role: "group", "aria-label": "files" })
  const keep = el("label", { class: "quick-keep" }, el("input", { type: "checkbox", id: "q-keep", onchange: (e) => patch({ chosen: e.target.checked }) }), "save this one")
  const form = el("div", { class: "stack-small" })
  function choose(index) {
    at = index
    images.clear()
    drawPlatforms()
    if (latest) sync()
    files.replaceChildren(...(work.sections.length > 1 ? work.sections.map((s, i) => el("button", { class: "btn small", type: "button", "aria-pressed": String(i === at), onclick: () => choose(i) }, s.title)) : []))
    marks()
    preview()
  }

  const discard = el("button", { class: "btn", type: "button", onclick: (e) => act(e.currentTarget, "", async () => {
    if (!(await confirmation("discard this import?", "studio's copy of it is deleted. the file you dropped stays where it was.", "discard"))) return
    await send("/api/import/discard", { id, confirm: true })
    go("#/writeups")
  }) }, "discard")

  $("#main").replaceChildren(el("div", { class: "page quick" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/writeups") }, "← write-ups"), el("h1", {}, "quick import"),
      el("p", { class: "soft" }, opened.session.name)),
    files,
    el("div", { class: "quick-columns" },
      el("div", { class: "stack-small" },
        keep, form, issues,
        el("h2", {}, "saving makes"), effects,
        el("div", { class: "actions" }, save, record, publish),
        el("p", { class: "quick-links" }, el("a", { href: `#/import/${id}` }, "open the full import desk"), discard)),
      frame)))
  form.append(el("div", { class: "quick-fields" }, field("title", title), field("event or place", event), el("datalist", { id: "q-events" }, events.map((e) => el("option", { value: e.name }))), field("category", category), solved),
    kinds, platformField, more)
  drawPlatforms()
  await look()
  choose(0)
}
