// The site page: your website's words, links, projects and charts. A draft is kept
// privately as you type. The website only changes after you read what would change.
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { act, ago, api, confirmation, count, el, $, go, guard, moveTo, notice, rows, section, send, sendFile, when } from "./ui.js"
import { formattingToolbar, sourceEditing } from "./source.js"
import { modal } from "./save-preview.js"
import { thumb } from "./media-tools.js"
import { effectiveTheme } from "./parts.js"
import { PROJECT_STATUS } from "../../src/lib/project-status.ts"
import { fieldName } from "../services/site/names.ts"

const TABS = [["general", "general"], ["home", "homepage"], ["links", "navigation"], ["projects", "projects"], ["charts", "public numbers"], ["sharing", "sharing"], ["preview", "preview"], ["review", "review"]]
const routeOf = (tab) => (tab === "general" ? "#/site" : `#/site/${tab}`)
const here = () => (location.hash.startsWith("#/site/project/") ? "projects" : (TABS.find(([id]) => routeOf(id) === location.hash)?.[0] ?? "general"))

/** the page's copy of the server's answer. `content` is what you are editing */
let state
let content
let timer
let sending = null
let waiting = false
let stopped = false
let chip = el("p")

const get = (path) => path.split(".").reduce((o, k) => o?.[k], content)
const appliedValue = (path) => path.split(".").reduce((o, k) => o?.[k], state.applied)
function set(path, value) {
  const keys = path.split(".")
  const last = keys.pop()
  keys.reduce((o, k) => o[k], content)[last] = value
  touched()
}

/* ---- the private draft ---- */

async function load() {
  clearTimeout(timer)
  state = await api("/api/site")
  content = state.content && structuredClone(state.content)
  stopped = waiting = false
  guard.dirty = () => waiting || project.dirty()
}

function touched() {
  if (stopped) return
  waiting = true
  describe("saving your draft…")
  clearTimeout(timer)
  timer = setTimeout(save, 500)
}

/** one save at a time, so a slow one can never land after a newer one */
async function save() {
  clearTimeout(timer)
  if (sending) await sending
  if (!waiting || stopped) return
  waiting = false
  sending = send("/api/site/draft", { content, rev: state.rev }).then((next) => {
    state = next
    describe()
    hints()
  }, (error) => {
    if (error.status === 409) stopped = true
    else waiting = true
    notice(error.message, true)
    describe("not saved")
  })
  await sending
  sending = null
}

function describe(busy) {
  const n = state.changes.length
  chip.textContent = busy ?? (stopped ? "not saved: reload this page" : n ? `private draft · ${count(n, "change")} not on your website yet` : "no changes. this is what this computer's website says")
  chip.toggleAttribute("data-dirty", n > 0 || Boolean(busy))
}

/** what is wrong with a field, and what is worth knowing, without redrawing what you type in */
function hints() {
  for (const node of document.querySelectorAll("[data-path]")) {
    const path = node.dataset.path
    const problem = state.problems.find((p) => p.path === path || p.path.startsWith(`${path}.`))
    node.querySelector(".field-error").textContent = problem?.message ?? ""
    const reset = node.querySelector(".reset")
    if (reset) reset.hidden = JSON.stringify(get(path)) === JSON.stringify(appliedValue(path))
  }
  const box = $("#site-warnings")
  if (box) box.replaceChildren(...[...state.problems.map((p) => el("li", { class: "bad" }, `${fieldName(p.path)}: ${p.message}`, technical([p.path]))), ...state.warnings.map((w) => el("li", {}, w))])
}

/** the names used in the file, folded away */
const technical = (paths) => el("details", { class: "technical" }, el("summary", {}, "technical detail"), el("code", {}, paths.filter(Boolean).join(", ") || "the whole file"))
const names = (paths) => paths.map(fieldName).join(", ")

/* ---- fields ---- */

let nth = 0
function field(label, path, { area, hint, type, props } = {}) {
  const id = `site-${++nth}`
  const input = area
    ? el("textarea", { id, rows: String(area), value: get(path), oninput: (e) => set(path, e.target.value), ...props })
    : el("input", { id, type: type ?? "text", value: String(get(path)), oninput: (e) => set(path, type === "number" ? Number(e.target.value) : e.target.value), ...props })
  const reset = el("button", { class: "back reset", type: "button", hidden: true, onclick: () => {
    const value = structuredClone(appliedValue(path))
    input.value = String(value)
    set(path, value)
  } }, "reset")
  return el("div", { class: "field", "data-path": path },
    el("div", { class: "label-line" }, el("label", { for: id }, label), reset),
    input, hint && el("p", { class: "hint" }, hint), el("p", { class: "field-error", role: "alert" }))
}
const check = (label, checked, onchange, hint) => el("label", { class: "tick" }, el("input", { type: "checkbox", checked, onchange: (e) => onchange(e.target.checked) }), el("span", {}, label, hint && el("span", { class: "hint" }, hint)))
const group = (title, note, ...children) => el("section", { class: "site-group" }, el("h2", {}, title), note && el("p", { class: "hint" }, note), ...children)

/** arrows rather than dragging: they work with a keyboard, a mouse and a finger alike */
function arrows(list, i, name, redraw) {
  const move = (by, label) => el("button", { class: "tool", type: "button", disabled: i + by < 0 || i + by >= list.length, "aria-label": `move ${name} ${label}`, "data-move": `${name}:${label}`, onclick: () => {
    ;[list[i], list[i + by]] = [list[i + by], list[i]]
    touched()
    redraw()
    // the button you pressed stays under your finger
    const again = document.querySelector(`[data-move="${CSS.escape(`${name}:${label}`)}"]`)
    ;(again?.disabled ? again.parentElement.querySelector(".tool:not(:disabled)") : again)?.focus()
  } }, by < 0 ? "↑" : "↓")
  return [move(-1, "up"), move(1, "down")]
}

/** a list you can add to, take from and reorder */
function listOf(path, blank, row, addLabel) {
  const box = el("div", { class: "site-list" })
  const draw = () => {
    const list = get(path)
    box.replaceChildren(
      ...list.map((item, i) => el("div", { class: "site-row", "data-path": `${path}.${i}` },
        ...row(item, i, draw),
        el("span", { class: "row-tools" }, arrows(list, i, item.label || item.id || `item ${i + 1}`, draw),
          el("button", { class: "tool", type: "button", "aria-label": `remove ${item.label || "this one"}`, onclick: () => { list.splice(i, 1); touched(); draw() } }, "✕")),
        el("p", { class: "field-error", role: "alert" }))),
      list.length ? "" : el("p", { class: "empty" }, "nothing here yet"),
      el("button", { class: "btn", type: "button", onclick: () => { list.push(blank()); touched(); draw(); box.querySelector(".site-row:last-of-type input")?.focus() } }, addLabel),
    )
  }
  draw()
  return box
}
const small = (label, value, oninput, props) => el("input", { type: "text", "aria-label": label, placeholder: label, value, oninput: (e) => oninput(e.target.value), ...props })

function links(path) {
  return listOf(path, () => ({ label: "new link", href: "/", show: true }), (link) => {
    const address = small(`where ${link.label} goes`, link.href ?? "", (v) => { link.href = v; touched() })
    address.hidden = link.href === undefined
    const to = el("select", { "aria-label": `${link.label} goes to`, onchange: (e) => {
      if (e.target.value) {
        delete link.href
        link.profile = e.target.value
      } else {
        delete link.profile
        link.href = address.value || "/"
        address.value = link.href
      }
      address.hidden = Boolean(e.target.value)
      touched()
    } }, el("option", { value: "" }, "an address"), content.profiles.map((p) => el("option", { value: p.id, selected: link.profile === p.id }, `your ${p.label}`)))
    return [small("label", link.label, (v) => { link.label = v; touched() }), to, address, check("shown", link.show, (v) => { link.show = v; touched() })]
  }, "add a link")
}

/* ---- tabs ---- */

const CARD_NAMES = { me: "about you", school: "school", ctf: "capture the flag", math: "the logo" }

/** the box keeps the {words}. under it, the sentence as a visitor reads it, and a way to put one back */
function bioField() {
  const box = field("who you are", "home.bio", { area: 4 })
  const reads = el("p", { class: "reads" })
  const missing = el("p", { class: "put-back" })
  const input = box.querySelector("textarea")
  const draw = () => {
    const text = input.value
    reads.replaceChildren(el("span", { class: "faint" }, "reads as: "), ...text.split(/(\{(?:me|school|ctf|math)\})/).map((part) => {
      const id = part.match(/^\{(me|school|ctf|math)\}$/)?.[1]
      return id ? el("span", { class: "token", title: `opens the ${CARD_NAMES[id]} card. written as {${id}}` }, content.home.cards[id].word) : part
    }))
    const unused = Object.keys(CARD_NAMES).filter((id) => !text.includes(`{${id}}`))
    missing.replaceChildren(...(unused.length ? [el("span", { class: "faint" }, "add a card word: "), ...unused.map((id) => el("button", { class: "btn", type: "button", onclick: () => {
      input.setRangeText(`{${id}}`, input.selectionStart, input.selectionEnd, "end")
      input.dispatchEvent(new Event("input"))
      input.focus()
    } }, CARD_NAMES[id]))] : []))
  }
  input.addEventListener("input", draw)
  box.querySelector(".reset").addEventListener("click", draw)
  draw()
  return [box, reads, missing]
}

const PAGE_NAMES = [["writeups", "write-ups page"], ["projects", "projects page"], ["tags", "tags page"]]

const tabs = {
  general: () => [
    group("your website", null,
      field("site title", "site.title", { hint: "in the browser tab, the footer of search results and the social card" }),
      field("display name", "site.author", { hint: "named as the author to search engines and the feed" }),
      field("description", "site.description", { area: 2, hint: "what search results and shared links say about the home page" })),
    group("top of the home page", null,
      field("heading", "home.heading"),
      field("the word you can open", "home.definition.word"),
      field("what it opens", "home.definition.meaning")),
    group("footer", null, field("the name after ©", "footer.credit")),
    group("page descriptions and empty pages", "the empty line shows while a page has nothing on it",
      PAGE_NAMES.map(([id, name]) => el("fieldset", {}, el("legend", {}, name), field("description", `pages.${id}.description`), field("when it is empty", `pages.${id}.empty`))),
      el("fieldset", {}, el("legend", {}, "page not found"), field("description", "pages.missing.description"), field("the line under the cat", "pages.missing.line"))),
  ],

  home: () => {
    const order = el("div", { class: "site-list" })
    const names = { links: "links under the intro", activity: "activity calendar", writeups: "recent write-ups", stats: "public numbers (charts)" }
    const draw = () => order.replaceChildren(...content.home.sections.map((s, i) => el("div", { class: "site-row section-row" },
      el("span", { class: "grow" }, names[s.id]),
      check("shown", s.show, (v) => { s.show = v; touched() }),
      el("span", { class: "row-tools" }, arrows(content.home.sections, i, names[s.id], draw)))))
    draw()
    const card = (id, title, ...fields) => el("details", { class: "card-fields" }, el("summary", {}, title), ...fields)
    return [
      group("introduction", "the coloured words open a card. in the box they are written as {me}, {school}, {ctf} and {math}. a new line in here is only a space on the page.",
        ...bioField(), field("the line after it", "home.aside", { area: 2 })),
      group("hover cards", null,
        card("me", "about you", field("word in the text", "home.cards.me.word"), field("name", "home.cards.me.name"), field("small note", "home.cards.me.note"), field("name for screen readers", "home.cards.me.label")),
        card("school", "school", field("word in the text", "home.cards.school.word"), field("title", "home.cards.school.title"), field("line", "home.cards.school.text"), field("link text", "home.cards.school.link.label"), field("link address", "home.cards.school.link.href"), field("name for screen readers", "home.cards.school.label")),
        card("ctf", "capture the flag", field("word in the text", "home.cards.ctf.word"), field("title", "home.cards.ctf.title"), field("line", "home.cards.ctf.text"), field("link text", "home.cards.ctf.link.label"), field("link address", "home.cards.ctf.link.href"), field("name for screen readers", "home.cards.ctf.label")),
        card("math", "the logo", field("word in the text", "home.cards.math.word"), field("title", "home.cards.math.title"), field("line", "home.cards.math.text"),
          el("div", { class: "field", "data-path": "home.cards.math.examples" }, el("div", { class: "label-line" }, el("label", { for: "site-examples" }, "examples, one per line")),
            el("textarea", { id: "site-examples", rows: "4", value: content.home.cards.math.examples.join("\n"), oninput: (e) => set("home.cards.math.examples", e.target.value.split("\n").map((l) => l.trim()).filter(Boolean)) }),
            el("p", { class: "field-error", role: "alert" })),
          field("button", "home.cards.math.button"), field("name for screen readers", "home.cards.math.label"))),
      group("sections, in order", "the picture and the introduction stay at the top", order),
      group("headings", null,
        field("recent write-ups", "home.recent.heading"), field("link to all of them", "home.recent.more"), field("when there are none", "home.recent.empty"),
        field("how many to show", "home.recent.count", { type: "number", props: { min: "1", max: "20" } }),
        field("public numbers", "home.stats.heading")),
    ]
  },

  links: () => [
    group("profiles", "your accounts elsewhere. write an address once and use it in any list below. search engines are told these are you.",
      listOf("profiles", () => ({ id: `link-${Date.now().toString(36)}`, label: "new profile", href: "https://" }), (p) => [
        small("name", p.label, (v) => { p.label = v; touched() }), small("address", p.href, (v) => { p.href = v; touched() }, { class: "wide" }),
      ], "add a profile")),
    group("header", "the links at the top of every page", links("header")),
    group("footer", null, links("footer.links")),
    group("under the home introduction", null, links("home.links")),
  ],

  charts: () => {
    const choices = [
      ["total", "total solve counts", "on /solved: the number at the top and beside each group. it was already there."],
      ["radar", "five-point radar", "how public solves spread over crypto, reverse, pwn, forensics and misc"],
      ["categories", "category list", "public solves by category"],
      ["platforms", "platform list", "public solves by platform"],
      ["competitions", "competition list", "public solves by competition"],
    ]
    return [
      group("what visitors can see", "made only from what /solved already shows: private platforms, drafts and names you keep private are never in the calculation, not just hidden. new charts start switched off.",
        choices.map(([key, label, hint]) => check(label, content.stats[key], (v) => { content.stats[key] = v; touched() }, hint))),
      group("where they appear", "on the home page, in the section “public numbers”.",
        check("show that section", content.home.sections.find((s) => s.id === "stats").show, (v) => { content.home.sections.find((s) => s.id === "stats").show = v; touched() }),
        field("its heading", "home.stats.heading")),
      group("always there", "the contribution calendar is one of the home page sections: switch it on the homepage tab. these numbers count solves. they are not a rating of skill.",
        el("p", {}, el("a", { href: "#/site/preview" }, "see them in the preview →"))),
    ]
  },

  sharing: () => {
    const serp = el("div", { class: "serp" })
    const shared = el("div", { class: "og" })
    const picture = el("div", { class: "card-pick" })
    let turn = 0
    const draw = async () => {
      const mine = ++turn
      const title = content.social.title || content.site.title
      const description = content.social.description || content.site.description
      serp.replaceChildren(el("span", { class: "serp-url" }, state.site), el("b", {}, content.site.title), el("span", {}, description))
      let src
      try {
        if (content.social.image) {
          const found = await api(`/api/site/picture?path=${encodeURIComponent(content.social.image)}`)
          src = `data:${found.mime};base64,${found.data}`
        } else src = `data:image/png;base64,${(await send("/api/site/card", { content })).png}`
      } catch (error) {
        if (mine === turn) shared.replaceChildren(el("p", { class: "field-error" }, error.message))
        return
      }
      if (mine !== turn) return
      shared.replaceChildren(el("img", { class: "og-full", src, width: 1200, height: 630, alt: "the social card of the home page" }),
        el("div", { class: "og-small" }, el("img", { src, alt: "" }), el("span", {}, el("b", {}, title), el("br"), el("span", { class: "faint" }, description))))
    }
    const choose = () => {
      const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, onchange: async (e) => {
        try {
          const { path } = await sendFile("/api/site/card-picture", e.target.files[0])
          set("social.image", path)
          await save()
          picks()
          draw()
        } catch (error) {
          notice(error.message, true)
        }
      } })
      picture.replaceChildren(
        el("button", { class: "btn", type: "button", onclick: () => file.click() }, content.social.image ? "choose another picture" : "use your own picture"),
        content.social.image ? el("button", { class: "btn", type: "button", onclick: () => { set("social.image", ""); choose(); draw() } }, "use the drawn card") : "",
        file, el("p", { class: "hint" }, "1200 × 630 works best. it is cropped to that, and camera notes are removed."))
    }
    const picks = choose
    choose()
    let again
    const redraw = () => { clearTimeout(again); again = setTimeout(draw, 700) }
    draw()
    return [
      el("div", { oninput: redraw },
        group("when the home page is shared", "other pages keep their own titles and descriptions",
          field("title", "social.title", { hint: "empty: the site title" }),
          field("description", "social.description", { area: 2, hint: "empty: the site description" }),
          field("line on the drawn card", "social.tagline")),
        group("picture", null, picture)),
      group("how it may look", "approximate: every search engine and app draws these their own way.", serp, shared),
      group("not changed from here", `the address of your website (${state.site}), the canonical links and deployment stay as they are in the code.`),
    ]
  },

  projects: () => [projectList()],
  preview: () => [previewTab()],
  review: () => [reviewTab()],
}

/* ---- projects ---- */

const project = { dirty: () => false }
const STATE = { draft: "private draft", published: "on your website", changed: "on your website · newer private changes" }
const slugify = (name) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)

function projectList() {
  const box = el("section", { class: "site-group" })
  const order = () => content.projects.order
  const draw = () => {
    const at = (slug) => (order().includes(slug) ? order().indexOf(slug) : order().length)
    const list = [...state.projects].sort((a, b) => at(a.slug) - at(b.slug) || Number(b.featured) - Number(a.featured) || b.startDate.localeCompare(a.startDate))
    const move = (i, by) => {
      const slugs = list.map((p) => p.slug)
      ;[slugs[i], slugs[i + by]] = [slugs[i + by], slugs[i]]
      content.projects.order = slugs
      touched()
      draw()
    }
    box.replaceChildren(
      el("div", { class: "actions" }, el("button", { class: "btn solid", type: "button", onclick: newProject }, "new project")),
      list.length === 0
        ? el("div", { class: "empty-projects" }, el("p", {}, "no projects yet."), el("p", { class: "hint" }, "when you have one you want to show, start it here. it stays private until you publish it, and the website keeps saying its empty line until then."))
        : el("ul", {}, list.map((p, i) => el("li", {},
          el("span", { class: "grow" }, el("a", { href: `#/site/project/${p.slug}` }, p.name), " ", el("span", { class: "faint" }, `· ${STATE[p.state]}`), p.featured ? el("span", { class: "pill" }, "featured") : "", p.broken ? el("span", { class: "pill draft" }, "cannot be read") : ""),
          el("button", { class: "tool", type: "button", disabled: i === 0, "aria-label": `move ${p.name} up`, onclick: () => move(i, -1) }, "↑"),
          el("button", { class: "tool", type: "button", disabled: i === list.length - 1, "aria-label": `move ${p.name} down`, onclick: () => move(i, 1) }, "↓")))),
      list.length > 1 ? el("p", { class: "hint" }, "the order is part of your site draft: apply it on the review tab.") : "",
    )
  }
  draw()
  return box
}

export async function newProject() {
  const address = el("p", { class: "hint", role: "status" })
  const show = () => (address.textContent = slug.value ? `once you publish it, its address is /projects/${slug.value}.` : "")
  const name = el("input", { id: "project-name", autofocus: true, required: true, oninput: () => { slug.value = slugify(name.value); show() } })
  const slug = el("input", { id: "project-slug", required: true, pattern: "[a-z0-9][a-z0-9\\-]*", oninput: show })
  const made = await modal("new project", el("div", { class: "form" },
    el("div", { class: "field" }, el("label", { for: "project-name" }, "name"), name),
    el("div", { class: "field" }, el("label", { for: "project-slug" }, "slug, its address"), slug),
    address,
    el("p", { class: "hint" }, "a private project page. it adds no solves and changes no numbers, and is public only after you publish it.")),
  { label: "start a private draft", run: () => send("/api/site/project/create", { name: name.value, slug: slug.value }) })
  if (!made) return
  await moveTo(`#/site/project/${made.slug}`)
  notice("private project page made. next: a short description, a picture, then publish when you are happy.")
}

const LISTS = [["stack", "tech stack"], ["categories", "categories"], ["tags", "tags"]]

async function projectEditor(slug) {
  let doc = await api(`/api/site/project?slug=${encodeURIComponent(slug)}`)
  const meta = structuredClone(doc.meta)
  const pictures = new Map()
  let dirty = false
  const change = () => { dirty = true; status.textContent = "not saved yet" }
  project.dirty = () => dirty

  const status = el("p", { class: "state-text", role: "status" }, STATE[doc.state])
  const input = (key, label, props = {}, hint) => {
    const id = `project-${key}`
    const node = props.area
      ? el("textarea", { id, rows: "3", value: meta[key], oninput: (e) => { meta[key] = e.target.value; change() } })
      : el("input", { id, type: props.type ?? "text", value: meta[key], placeholder: props.placeholder, oninput: (e) => { meta[key] = e.target.value; change() } })
    return el("div", { class: "field" }, el("label", { for: id }, label), node, hint && el("p", { class: "hint" }, hint))
  }
  const listInput = ([key, label]) => el("div", { class: "field" }, el("label", { for: `project-${key}` }, label),
    el("input", { id: `project-${key}`, value: meta[key].join(", "), oninput: (e) => { meta[key] = e.target.value.split(",").map((v) => v.trim()).filter(Boolean); change() } }),
    el("p", { class: "hint" }, "separate with commas"))

  const view = new EditorView({ state: EditorState.create({ doc: doc.body, extensions: [sourceEditing(), EditorView.updateListener.of((u) => u.docChanged && change())] }) })
  const toolbar = formattingToolbar(() => view, () => upload.click())

  async function source(name) {
    if (!pictures.has(name)) {
      const found = await api(`/api/site/project/picture?slug=${encodeURIComponent(slug)}&name=${encodeURIComponent(name)}`)
      pictures.set(name, `data:${found.mime};base64,${found.data}`)
    }
    return pictures.get(name)
  }

  const gallery = el("div", { class: "shots" })
  const cover = el("select", { id: "project-image", onchange: (e) => { meta.image = e.target.value; change() } })
  const drawPictures = () => {
    cover.replaceChildren(el("option", { value: "" }, "no cover"), ...doc.pictures.map((n) => el("option", { value: n, selected: meta.image === n }, n)))
    gallery.replaceChildren(...doc.pictures.map((name) => {
      const img = el("img", { alt: name })
      source(name).then((src) => (img.src = src), () => {})
      return el("figure", {}, img, el("figcaption", {}, name),
        check("in the gallery", meta.gallery.includes(name), (v) => { meta.gallery = v ? [...meta.gallery, name] : meta.gallery.filter((n) => n !== name); change() }))
    }))
  }
  const added = async (made) => {
    doc.pictures = [...doc.pictures, made.name]
    // the draft copy may have just been made: take its version, keep what you typed
    doc = { ...(await api(`/api/site/project?slug=${encodeURIComponent(slug)}`)) }
    drawPictures()
    notice(`added ${made.name}. show it in the text with ![what it shows](./${made.name})`)
  }
  const upload = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: true, onchange: async (e) => {
    const file = e.target.files[0]
    e.target.value = ""
    if (!file) return
    try {
      await added(await sendFile(`/api/site/project/picture?slug=${encodeURIComponent(slug)}`, file))
    } catch (error) {
      notice(error.message, true)
    }
  } })
  async function fromLibrary() {
    const { files } = await api("/api/media")
    const list = el("div", { class: "shots pick" })
    let chosen
    list.append(...files.filter((f) => f.editable).slice(0, 200).map((f) => el("button", { type: "button", "aria-pressed": "false", onclick: (e) => {
      chosen = f.path
      for (const other of list.children) other.setAttribute("aria-pressed", String(other === e.currentTarget))
    } }, thumb(f), el("span", { class: "faint" }, f.path.split("/").at(-1)))))
    const made = await modal("from your media library", list.children.length ? list : el("p", { class: "empty" }, "the library has no pictures yet"), {
      label: "copy it into this project", wide: true,
      run: () => (chosen ? send("/api/site/project/picture-from", { slug, path: chosen }) : Promise.reject(new Error("choose a picture first"))),
    })
    if (made) await added(made)
  }

  async function saveProject() {
    doc = await send("/api/site/project/save", { slug, meta, body: view.state.doc.toString(), hash: doc.hash })
    Object.assign(meta, structuredClone(doc.meta))
    dirty = false
    status.textContent = `saved · ${STATE[doc.state]}`
    drawButtons()
  }

  async function publish(action) {
    await saveProject()
    const { review, token } = await send("/api/site/project/plan", { slug, action })
    const done = await modal(`${action} ${review.name}`, el("div", { class: "save-preview" },
      review.errors.length > 0 && el("ul", { class: "says error" }, review.errors.map((m) => el("li", {}, m))),
      review.warnings.length > 0 && el("ul", { class: "says warning" }, review.warnings.map((m) => el("li", {}, m))),
      el("p", {}, action === "publish" ? "these files are written to your website folder:" : "the project leaves your website folder and stays here as a private draft:"),
      el("ul", { class: "changes" }, review.files.map((f) => el("li", {}, f))),
      el("p", { class: "hint" }, "the website is then built to check it. nothing is committed or pushed.")),
    { label: review.errors.length ? undefined : `${action} on this computer`, run: () => send("/api/site/project/run", { slug, action, token, confirm: true }) })
    if (!done) return
    dirty = false
    if (!done.ok) return notice(`nothing changed, the build failed: ${done.cause ?? done.problem ?? "see the terminal"}`, true)
    await projectEditor(slug)
    notice(action === "publish" ? "published on this computer. it goes online after you commit and push." : "unpublished. commit and push to take it off the live website.")
  }

  const buttons = el("div", { class: "actions" })
  const drawButtons = () => buttons.replaceChildren(
    el("button", { class: "btn solid", type: "button", onclick: (e) => act(e.target, "saving…", saveProject) }, "save privately"),
    el("button", { class: "btn lav", type: "button", disabled: doc.state === "published", onclick: (e) => act(e.target, "checking…", () => publish("publish")) }, "publish…"),
    el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "drawing…", showPreview) }, "preview text"),
    el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "saving…", async () => {
      await saveProject()
      // the preview opens on this project's own page, with private drafts in it
      Object.assign(pick, { drafts: doc.state !== "published", page: `/projects/${slug}`, side: "proposed" })
      go("#/site/preview")
    }) }, "see the page"),
    doc.state !== "draft" ? el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "checking…", () => publish("unpublish")) }, "unpublish…") : "",
    el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
      await saveProject()
      const made = await send("/api/site/project/duplicate", { slug })
      go(`#/site/project/${made.slug}`)
    }) }, "duplicate"),
    doc.state !== "published" ? el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
      if (!(await confirmation("remove the private draft?", doc.state === "draft" ? "it goes to studio's trash folder (.studio/trash), not deleted outright." : "your newer private changes are dropped. what is on your website stays.", "remove"))) return
      await send("/api/site/project/remove", { slug, confirm: true })
      dirty = false
      go("#/site/projects")
    }) }, "remove") : "")

  const preview = el("div", { class: "project-preview" })
  async function showPreview() {
    const body = view.state.doc.toString()
    const result = await send("/api/render", { body, meta: { title: meta.name }, group: "projects", draft: true })
    const images = {}
    for (const ref of result.assets) {
      const name = ref.replace(/^\.\//, "")
      if (doc.pictures.includes(name)) images[ref] = await source(name)
    }
    const frame = el("iframe", { class: "article-frame", sandbox: "allow-scripts", allow: "clipboard-write", src: "/preview.html", title: "description preview" })
    const ready = (event) => {
      if (!frame.isConnected) return removeEventListener("message", ready)
      if (event.source !== frame.contentWindow || event.data?.type !== "ready") return
      frame.contentWindow.postMessage({ type: "show", html: result.html, images, theme: effectiveTheme(), still: document.documentElement.dataset.motion === "reduce" }, "*")
    }
    addEventListener("message", ready)
    preview.replaceChildren(el("p", { class: "hint" }, "how the story reads. for the whole page, with cover and gallery, use “see the page”."), frame)
  }

  drawPictures()
  drawButtons()
  $("#main").replaceChildren(el("div", { class: "page site" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/site/projects") }, "← projects"), el("h1", {}, doc.meta.name || slug), status),
    buttons,
    el("div", { class: "columns" },
      el("div", { class: "stack" },
        group("the card", "what the projects page shows. it leads to the project's own page.", input("name", "title"), input("description", "short description", { area: true }),
          input("demo", "live demo address", { placeholder: "https://" }), input("github", "github repository", { placeholder: "https://" }, "shown on the card and on the page. leave both empty when there is nothing to link"),
          listInput(["tags", "tags"]),
          el("div", { class: "field" }, el("label", { for: "project-image" }, "cover picture"), cover)),
        group("the story", "the long description on the project's own page.", el("div", { class: "project-editor" }, toolbar, view.dom), preview)),
      el("div", { class: "stack" },
        group("details", null,
          el("div", { class: "field" }, el("label", { for: "project-status" }, "status"),
            el("select", { id: "project-status", onchange: (e) => { meta.status = e.target.value; change() } }, el("option", { value: "" }, "not said"), PROJECT_STATUS.map((s) => el("option", { value: s, selected: meta.status === s }, s)))),
          input("startDate", "started", { type: "date" }), input("endDate", "finished", { type: "date" }, "empty: still going"),
          check("a team project", meta.team, (v) => { meta.team = v; change() }),
          input("role", "my role"), input("contributions", "what i did", { area: true }),
          check("featured", meta.featured, (v) => { meta.featured = v; change() }, "featured projects come first"),
          LISTS.slice(0, 2).map(listInput)),
        group("pictures", null, gallery, upload,
          el("div", { class: "actions" }, el("button", { class: "btn", type: "button", onclick: () => upload.click() }, "add a file"), el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", fromLibrary) }, "from media library")))))))
}

/* ---- preview ---- */

const pick = { theme: "", device: "desktop", side: "proposed", page: "/", drafts: false, together: false }

let following
function previewTab() {
  const stage = el("div", { class: "stage" })
  const status = el("p", { class: "state-text", role: "status" })
  const pages = el("select", { id: "preview-page", onchange: (e) => { pick.page = e.target.value; show() } })
  let found
  let shownKey = ""
  let polling

  const segments = (key, label, options, after) => el("div", { class: "segments", role: "group", "aria-label": label },
    options.map(([value, name]) => el("button", { type: "button", "aria-pressed": String(pick[key] === value), onclick: async (e) => {
      pick[key] = value
      for (const other of e.target.parentElement.children) other.setAttribute("aria-pressed", String(other === e.target))
      await after?.()
      show(true)
    } }, name)))

  function frame(which) {
    const info = found[which]
    const title = which === "current" ? "now" : "with your changes"
    if (!info.url) return el("figure", {}, el("figcaption", {}, title), el("p", { class: "empty" }, info.state === "building" ? "building the website, a few seconds…" : info.state === "failed" ? "the build failed" : (info.problem ?? "not built yet")), info.log ? el("pre", {}, info.log) : "")
    const url = `${info.url}${info.pages.includes(pick.page) && pick.page !== "/" ? `${pick.page}/` : "/"}`
    const width = pick.device === "mobile" ? 390 : 1180
    const node = el("iframe", { title: `preview, ${title}`, sandbox: "allow-scripts allow-same-origin", src: url })
    const holder = el("div", { class: `viewport ${pick.device}` }, node)
    node.style.width = `${width}px`
    node.addEventListener("load", () => {
      if (document.documentElement.dataset.motion === "reduce") node.contentWindow.postMessage({ rinStill: true }, new URL(info.url).origin)
    })
    // a desktop page is shown smaller rather than cut off
    new ResizeObserver(() => {
      const scale = Math.min(1, holder.clientWidth / width)
      node.style.transform = `scale(${scale})`
      node.style.height = `${640 / scale}px`
    }).observe(holder)
    return el("figure", { "data-which": which }, el("figcaption", {}, title, which === "proposed" && info.private ? el("span", { class: "pill draft private-note" }, `includes ${count(info.private, "private project draft")}`) : ""), holder)
  }

  /** one preview says how far down it is, the other is told to go there */
  const follow = (event) => {
    if (!stage.isConnected) return
    const frames = [...stage.querySelectorAll("iframe")]
    const from = frames.find((f) => f.contentWindow === event.source)
    const to = event.data?.rinScroll
    if (!from || typeof to !== "number" || !pick.together || event.origin !== new URL(from.src).origin) return
    for (const other of frames) if (other !== from) other.contentWindow.postMessage({ rinScrollTo: to }, new URL(other.src).origin)
  }
  removeEventListener("message", following)
  following = follow
  addEventListener("message", following)

  function show(force) {
    if (!found) return
    const { current, proposed } = found
    const building = current.state === "building" || proposed.state === "building"
    const all = [...new Set([...current.pages, ...proposed.pages])].sort()
    pages.replaceChildren(...(all.length ? all : ["/"]).map((p) => el("option", { value: p, selected: p === pick.page }, p)))
    status.textContent = building ? "building…" : proposed.problem ? proposed.problem : proposed.state === "none" ? "nothing built yet" : proposed.stale ? "out of date: you changed something since this was built. build again." : "up to date with your draft"
    status.toggleAttribute("data-dirty", proposed.stale && !building)
    const key = JSON.stringify([current.state, current.url, proposed.state, proposed.url, pick])
    if (key === shownKey && !force) return
    shownKey = key
    stage.classList.toggle("both", pick.side === "both")
    stage.replaceChildren(...(pick.side === "both" ? ["current", "proposed"] : [pick.side]).map(frame))
  }

  async function poll() {
    clearTimeout(polling)
    if (!stage.isConnected && found) return
    found = await api(`/api/site/preview?drafts=${pick.drafts ? 1 : 0}`)
    show()
    if (found.current.state === "building" || found.proposed.state === "building") polling = setTimeout(() => poll().catch(() => {}), 1000)
  }

  const build = (button) => act(button, "building…", async () => {
    await save()
    found = await send("/api/site/preview/build", { drafts: pick.drafts })
    show(true)
    await poll()
  })

  const theme = async () => send("/api/site/preview/theme", { theme: pick.theme })
  pick.theme ||= effectiveTheme()
  theme().then(poll).catch((error) => notice(error.message, true))

  const together = check("scroll both together", pick.together, (v) => (pick.together = v))
  const onlyBoth = () => (together.hidden = pick.side !== "both")
  onlyBoth()

  return el("section", { class: "site-group preview-tab" },
    el("p", { class: "hint" }, "a real build of your website in a temporary folder, shown only on this computer. your website folder is not touched."),
    el("div", { class: "preview-tools" },
      el("button", { class: "btn solid", type: "button", onclick: (e) => build(e.target) }, "build preview"),
      segments("side", "which version", [["current", "now"], ["proposed", "proposed"], ["both", "side by side"]], () => onlyBoth()),
      segments("device", "screen size", [["desktop", "desktop"], ["mobile", "mobile"]]),
      segments("theme", "theme", [["light", "light"], ["dark", "dark"]], theme),
      el("label", { for: "preview-page" }, "page ", pages),
      check("include private project drafts", pick.drafts, (v) => { pick.drafts = v; poll() }),
      together),
    status, stage)
}

/* ---- review ---- */

const AREAS = { words: "words", navigation: "links and navigation", sections: "home sections", statistics: "public numbers", projects: "project order", sharing: "sharing" }

/** for a list, only the lines that came or went */
function difference({ field, before, after }) {
  const [was, is] = [before.split("\n"), after.split("\n")]
  const removed = was.filter((l) => !is.includes(l))
  const added = is.filter((l) => !was.includes(l))
  return el("li", { class: "diff" }, el("b", { class: "diff-name" }, fieldName(field)),
    ...(!removed.length && !added.length
      ? [el("span", { class: "hint" }, `new order: ${is.join(" · ")}`)]
      : [...removed.map((l) => el("del", {}, l || "(empty)")), ...added.map((l) => el("ins", {}, l || "(empty)"))]),
    technical([field]))
}

function reviewTab() {
  const box = el("section", { class: "site-group" }, el("p", { class: "hint" }, "reading what would change…"))
  const draw = async () => {
    await save()
    const { review, token } = await send("/api/site/plan", {})
    const yes = el("input", { type: "checkbox", onchange: (e) => (apply.disabled = !e.target.checked) })
    const apply = el("button", { class: "btn solid", type: "button", disabled: true, onclick: (e) => act(e.target, "writing and building…", async () => {
      const result = await send("/api/site/apply", { token, confirm: true })
      await redraw()
      notice(result.ok ? "applied on this computer. it goes online after you commit and push." : `nothing changed, the build failed: ${result.cause ?? "see the terminal"}. your draft is kept.`, !result.ok)
    }) }, "apply to this computer")
    const nothing = review.files.length === 0
    const versions = state.versions.slice(0, 8)
    box.replaceChildren(...[
      state.outside.length ? el("p", { class: "notice" }, `changed outside studio since your draft began: ${names(state.outside)}. what you did not touch is kept.`) : "",
      review.both.length ? el("p", { class: "notice problem" }, `changed here and outside: ${names(review.both)}. applying uses yours.`) : "",
      review.errors.length ? el("div", {}, el("ul", { class: "says error" }, review.errors.map((m) => el("li", {}, m))), technical(review.technical ?? [])) : "",
      review.warnings.length ? el("ul", { class: "says warning" }, review.warnings.map((m) => el("li", {}, m))) : "",
      nothing ? el("p", { class: "empty" }, "nothing to apply.") : "",
      ...Object.entries(AREAS).map(([area, title]) => {
        const list = review.fields.filter((f) => f.area === area)
        return list.length ? el("div", {}, el("h2", {}, title, el("small", {}, String(list.length))), el("ul", { class: "diffs" }, list.map(difference))) : ""
      }),
      nothing ? "" : el("div", {}, el("h2", {}, "files"), el("ul", { class: "changes" }, review.files.map((f) => el("li", {}, f))),
        el("p", { class: "hint" }, "project publishing is reviewed on each project's own page.")),
      nothing || review.errors.length ? "" : el("div", { class: "apply" }, el("label", { class: "confirm" }, yes, "i read what changes"), apply,
        el("p", { class: "hint" }, "studio backs up, writes, and builds the website to check it. a failed build puts everything back. it never commits or pushes.")),
      el("div", {}, el("h2", {}, "earlier applied versions"),
        rows(versions.map((name) => el("li", {}, el("span", { class: "grow" }, when(`${name.slice(0, 13)}:${name.slice(13, 15)}:${name.slice(15, 17)}Z`)),
          el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
            state = await send("/api/site/version", { name, rev: state.rev })
            content = structuredClone(state.content)
            describe()
            await draw()
            notice("that version is in your draft now. look at the changes, then apply.")
          }) }, "put in draft"))), "none yet: one is kept each time you apply")),
    ].filter(Boolean))
  }
  draw().catch((error) => box.replaceChildren(el("p", { class: "field-error" }, error.message)))
  return box
}

/* ---- the page ---- */

async function redraw() {
  await load()
  await sitePage()
}

export async function sitePage() {
  // moving between tabs keeps what is not yet on disk
  if (waiting) await save()
  await load()
  project.dirty = () => false
  if (location.hash.startsWith("#/site/project/") && content) return projectEditor(decodeURIComponent(location.hash.slice(15)))

  const tab = here()
  chip = el("p", { class: "state-text", role: "status" })
  const live = el("span", { class: "state-text", role: "status" }, "online: not checked")
  const nav = el("nav", { class: "tabs", "aria-label": "site sections" }, TABS.map(([id, label]) => el("a", { href: routeOf(id), "aria-current": id === tab ? "page" : undefined }, label)))
  const banners = []
  if (state.pending) {
    const fix = (direction) => (e) => act(e.target, "working…", async () => {
      await send("/api/site/recover", { direction })
      await redraw()
    })
    banners.push(el("div", { class: "banner", role: "alert" }, el("span", { class: "grow" }, `a change was interrupted: ${state.pending.title}.`),
      el("button", { class: "btn", type: "button", onclick: fix("finish") }, "finish it"), el("button", { class: "btn", type: "button", onclick: fix("undo") }, "undo it")))
  }
  if (state.broken) {
    banners.push(el("div", { class: "banner", role: "alert" }, el("span", { class: "grow" }, `data/site-content.json is not right, so the website cannot be built: ${state.broken.problems.slice(0, 3).map((p) => `${fieldName(p.path)} ${p.message}`).join("; ")}`),
      state.broken.recover ? el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
        await send("/api/site/version", { name: state.broken.recover, rev: state.rev })
        go("#/site/review")
        await redraw()
      }) }, "use the last good version") : "Fix the file in your editor."))
  }

  $("#main").replaceChildren(el("div", { class: tab === "projects" ? "page site tab-projects-page" : "page site" },
    el("header", {}, el("h1", {}, tab === "projects" ? "projects" : "site editor"), el("p", { class: "soft" }, tab === "projects" ? "things you built. each stays private until you publish it." : "your website's words, links and projects, without opening the code.")),
    ...banners,
    el("div", { class: "draft-bar" }, chip, el("span", { class: "grow" }), live,
      el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "looking…", async () => {
        const found = await send("/api/site/online", {})
        live.textContent = { same: "online: matches this computer", different: "online: older or different words than this computer", unknown: "online: the live site does not say yet (push once first)", unreachable: "online: could not reach it" }[found.state]
      }) }, "check the live website"),
      el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
        if (!state.changes.length && !waiting) return
        if (!(await confirmation("discard the draft?", "every change you have not applied goes. your website stays as it is.", "discard"))) return
        clearTimeout(timer)
        waiting = false
        await send("/api/site/discard", { rev: state.rev })
        await redraw()
      }) }, "discard draft"),
      tab === "review" ? "" : el("a", { class: "btn lav", href: "#/site/review" }, "review changes")),
    tab === "projects" ? "" : nav,
    content ? el("div", { class: `tab-${tab} site-body` }, tabs[tab]()) : el("p", { class: "empty" }, "there is nothing studio can read yet."),
    tab === "preview" || tab === "review" || !content ? "" : el("ul", { class: "says warning", id: "site-warnings", "aria-live": "polite" })))
  describe()
  if (content) hints()
}
