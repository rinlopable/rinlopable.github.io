/*
  The media library: every image next to your write-ups, who uses it, and what can
  safely be done with it. Looking changes nothing; every change is shown first.
*/
import { interrupted } from "./competitions.js"
import {
  altText, editPicture, fullPicture, heldPicture, holdFile, importPictures, lastWriteup, markdownFor, mediaNotice, outcome, pictureFiles, picturePicker, reviewMedia, saveMedia, thumb, undoMedia, zoomable,
} from "./media-tools.js"
import { modal } from "./save-preview.js"
import { act, ago, api, count, dialog, el, $, go, menu, notice, remember, send, sendFile, size, when } from "./ui.js"

const KINDS = {
  all: ["all", () => true],
  published: ["published", (f) => f.public],
  draft: ["draft", (f) => !f.public],
  unused: ["unused", (f) => !f.uses.length],
  missing: ["missing", () => false],
  duplicate: ["duplicates", (f) => f.copies.length > 0],
  shared: ["shared", (f) => f.shared],
  metadata: ["metadata", (f) => f.telling],
}
const SIZES = { any: ["any size", () => true], small: ["under 100 KB", (n) => n < 102400], middle: ["100 KB to 1 MB", (n) => n >= 102400 && n < 1048576], big: ["over 1 MB", (n) => n >= 1048576] }
const SORTS = {
  name: ["by name", (a, b) => a.name.localeCompare(b.name, "en", { numeric: true })],
  date: ["newest first", (a, b) => b.modified.localeCompare(a.modified)],
  size: ["biggest first", (a, b) => b.size - a.size],
  usage: ["most used first", (a, b) => b.uses.length - a.uses.length],
}
const PAGE = 120

// kept while studio is open: you come back to the list the way you left it
const state = { q: "", kind: "all", format: "all", size: "any", sort: "name", limit: PAGE, chosen: new Set(), scroll: 0, order: [] }
let data
const load = async () => (data = await api("/api/media"))
const link = (file) => `#/media/${file.path.split("/").map(encodeURIComponent).join("/")}`
const titles = (file) => [...new Set(file.uses.map((u) => u.title))]

function found() {
  const words = state.q.toLowerCase().split(/\s+/).filter(Boolean)
  return data.files.filter((f) => {
    const text = [f.name, f.path, f.owner?.title, f.owner?.group, ...titles(f)].join(" ").toLowerCase()
    return words.every((w) => text.includes(w)) && KINDS[state.kind][1](f) && (state.format === "all" || f.format === state.format) && SIZES[state.size][1](f.size)
  }).sort((a, b) => SORTS[state.sort][1](a, b) || SORTS.name[1](a, b) || a.path.localeCompare(b.path))
}

const status = (f) => (f.public ? "public" : f.working ? "next version" : "private")
/** what is worth knowing about it, in a few words. never by colour alone */
const signs = (f) => [
  f.uses.length ? f.shared && `shared by ${titles(f).length}` : f.maybe.length ? "maybe used" : "unused",
  f.copies.length > 0 && count(f.copies.length + 1, "copy").replace("copys", "copies"),
  f.telling && "metadata",
  f.public && "public",
].filter(Boolean)

const open = (id, line) => {
  if (line) remember.set("studio-jump", { id, line })
  go(`#/edit/${id}`)
}

/* ---- the list ---- */

/** loads, and says whether you are still where you were when it was asked for */
async function loadHere() {
  const at = location.hash
  await load()
  return location.hash === at
}

export async function mediaPage() {
  if (!(await loadHere())) return
  for (const path of state.chosen) if (!data.files.some((f) => f.path === path)) state.chosen.delete(path)
  draw()
  scrollTo(0, state.scroll)
}
const again = async () => { state.scroll = scrollY; await mediaPage() }
/** the pictures no text uses, ready to look through. nothing is chosen or deleted for you */
export async function unusedPage() {
  Object.assign(state, { kind: "unused", q: "", format: "all", size: "any", limit: PAGE, scroll: 0 })
  await mediaPage()
}
/** back in this window: files may have changed, but never under an open question */
export const refreshMedia = async () => { if (!$("dialog[open]") && !document.activeElement?.matches("input")) await again() }

function draw() {
  const view = remember.get("studio-media-view", "grid")
  const results = el("div", { class: "media-results" })
  const bar = el("div", { class: "media-bar" })
  const tabs = el("div", { class: "kind-tabs", role: "group", "aria-label": "which images" })
  const select = (key, options, label) => el("select", { "aria-label": label, onchange: (e) => { state[key] = e.target.value; state.limit = PAGE; fill() } }, options.map(([value, name]) => el("option", { value, selected: state[key] === value }, name)))
  const formats = [...new Set(data.files.map((f) => f.format))].sort()
  if (state.format !== "all" && !formats.includes(state.format)) state.format = "all"
  const picker = picturePicker(add)

  function choose(file, on, box) {
    on ? state.chosen.add(file.path) : state.chosen.delete(file.path)
    box.closest("li").toggleAttribute("data-chosen", on)
    drawBar()
  }
  const check = (file) => el("input", { type: "checkbox", checked: state.chosen.has(file.path), "aria-label": `select ${file.name}`, onclick: (e) => {
    // with shift, everything from the last one to here
    const boxes = [...results.querySelectorAll(".media-item > input")]
    const [a, b] = [boxes.indexOf(e.target), boxes.indexOf(results.last)]
    if (e.shiftKey && b >= 0) for (const box of boxes.slice(Math.min(a, b), Math.max(a, b) + 1)) if (box.checked !== e.target.checked) { box.checked = e.target.checked; box.dispatchEvent(new Event("change")) }
    results.last = e.target
  }, onchange: (e) => choose(file, e.target.checked, e.target) })

  const item = (file) => el("li", { class: "media-item", "data-chosen": state.chosen.has(file.path) },
    check(file),
    el("a", { href: link(file), onclick: () => (state.scroll = scrollY), title: file.path }, thumb(file),
      el("span", { class: "media-name" }, el("b", {}, file.name), el("small", {}, file.owner?.title ?? "no write-up")),
      el("span", { class: "media-facts" }, `${file.width ? `${file.width} × ${file.height} · ` : ""}${size(file.size)}`),
      el("span", { class: "media-signs" }, signs(file).join(" · "))))

  function drawTabs() {
    const n = (key) => (key === "missing" ? data.missing.length : data.files.filter(KINDS[key][1]).length)
    tabs.replaceChildren(...Object.entries(KINDS).filter(([key]) => key === "all" || key === state.kind || n(key)).map(([key, [name]]) =>
      el("button", { type: "button", "aria-pressed": String(state.kind === key), onclick: () => { state.kind = key; state.limit = PAGE; drawTabs(); fill() } }, name, " ", el("i", {}, String(n(key))))))
  }

  function drawBar() {
    const files = data.files.filter((f) => state.chosen.has(f.path))
    if (!files.length) return bar.replaceChildren()
    const noted = files.filter((f) => f.hidden.length && f.editable)
    const pngs = files.filter((f) => f.editable && !f.animated && f.format !== "webp")
    const shown = state.order.filter((f) => state.chosen.has(f.path)).length
    bar.replaceChildren(el("div", { class: "batch", role: "region", "aria-label": "selected images" },
      el("span", { class: "grow" }, el("b", {}, `${files.length} selected`), ` · ${size(files.reduce((n, f) => n + f.size, 0))}`, shown < files.length && el("span", { class: "faint" }, ` · ${files.length - shown} not in this list`)),
      el("button", { class: "btn", type: "button", id: "bulk-delete", onclick: () => remove(files) }, "delete"),
      menu("the selected images", [
        pngs.length > 0 && el("button", { type: "button", onclick: () => bulk(pngs, { format: "webp" }) }, `make ${pngs.length} smaller`),
        noted.length > 0 && el("button", { type: "button", onclick: () => bulk(noted, { clean: true }) }, `take metadata out of ${noted.length}`),
        el("button", { type: "button", onclick: () => copy(files.map(markdown).join("\n\n")) }, "copy markdown"),
        el("button", { type: "button", onclick: () => { for (const f of state.order) state.chosen.add(f.path); fill() } }, "select everything in this list"),
      ].filter(Boolean)),
      el("button", { class: "back", type: "button", onclick: () => { state.chosen.clear(); fill() } }, "clear")))
  }

  function fill() {
    drawBar()
    if (state.kind === "missing") return results.replaceChildren(missingList())
    const files = (state.order = found())
    if (!files.length) return results.replaceChildren(el("p", { class: "empty" }, data.files.length ? "no image looks like that." : "no images yet. drop one here, or paste a screenshot ^^"))
    results.replaceChildren(el("ul", { class: `media-${view}` }, files.slice(0, state.limit).map(item)),
      files.length > state.limit ? el("button", { class: "btn", type: "button", onclick: () => { state.limit += PAGE; fill() } }, `show ${Math.min(PAGE, files.length - state.limit)} more`) : "")
  }

  async function add(files) {
    if (!data.docs.length) return notice("make a write-up first. every image lives next to one.", true)
    try {
      const done = await importPictures(files, { docs: data.docs, doc: lastWriteup(data.docs)?.id })
      if (!done) return
      await again()
      mediaNotice(`${count(done.items.length, "image")} next to “${data.docs.find((d) => d.id === done.doc)?.title}”. not in its text yet.`, done.undo, again)
    } catch (error) {
      notice(error.message, true)
    }
  }

  const total = data.files.reduce((n, f) => n + f.size, 0)
  const open = data.files.filter((f) => f.public)
  drawTabs()
  const page = el("div", { class: "page media" },
    el("header", { class: "bar" },
      el("div", {}, el("h1", {}, "media"), el("p", { class: "soft storage" }, `${count(data.files.length, "image")}, ${size(total)}. `, open.length ? `${open.length} public, ${size(open.reduce((n, f) => n + f.size, 0))}.` : "all private.")),
      el("div", { class: "actions" }, el("button", { class: "btn lav", type: "button", onclick: () => picker.click() }, "add images"), picker)),
    interrupted(data, again, "media"),
    el("div", { class: "media-tools" }, tabs,
      el("div", { class: "filters" },
        el("input", { type: "search", id: "media-search", placeholder: "name, write-up, competition, path", "aria-label": "search images", value: state.q, oninput: (e) => { state.q = e.target.value; state.limit = PAGE; fill() } }),
        select("format", [["all", "any type"], ...formats.map((f) => [f, f])], "file type"),
        select("size", Object.entries(SIZES).map(([k, [name]]) => [k, name]), "file size"),
        select("sort", Object.entries(SORTS).map(([k, [name]]) => [k, name]), "order"),
        el("span", { class: "tool-group", role: "group", "aria-label": "view" }, ["grid", "list"].map((v) => el("button", { class: "tool", type: "button", "aria-pressed": String(v === view), onclick: () => { remember.set("studio-media-view", v); draw() } }, v))))),
    bar, results,
    data.recent.length > 0 && el("details", { class: "recent" }, el("summary", {}, `recent changes · ${data.recent.length}`), el("ul", {}, data.recent.map((r) =>
      el("li", {}, el("span", { class: "grow" }, r.what, el("span", { class: "faint" }, ` · ${ago(r.at)}`)), r.possible ? el("button", { class: "back", type: "button", onclick: () => undoMedia(r.id, again) }, "undo") : el("span", { class: "faint" }, "changed since"))))))
  page.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); page.classList.add("dropping") } })
  page.addEventListener("dragleave", (e) => { if (!page.contains(e.relatedTarget)) page.classList.remove("dropping") })
  page.addEventListener("drop", (e) => {
    e.preventDefault()
    page.classList.remove("dropping")
    const files = pictureFiles(e.dataTransfer)
    files.length ? add(files) : notice("only png, jpg, gif and webp images go here.", true)
  })
  paste = add
  $("#main").replaceChildren(page)
  fill()
}

/** ctrl+v anywhere on the media page */
let paste
addEventListener("paste", (e) => {
  if (!$(".page.media") || $("dialog[open]")) return
  const files = pictureFiles(e.clipboardData)
  if (!files.length) return
  e.preventDefault()
  paste(files)
})

function missingList() {
  if (!data.missing.length) return el("p", { class: "empty" }, "every reference leads to a picture ^^")
  return el("ul", { class: "missing" }, data.missing.map((m) => el("li", {},
    el("span", { class: "grow" }, el("b", {}, m.target), el("br"), el("span", { class: "faint" }, `${m.title}, ${m.line ? `line ${m.line}` : "cover image"}${m.live ? " · in the public article" : ""}`)),
    el("button", { class: "btn", type: "button", onclick: () => open(m.id, m.line) }, m.line ? "show me the line" : "open it"),
    m.near.length > 0 && el("button", { class: "btn", type: "button", onclick: () => point(m) }, "choose a picture"))))
}

async function point(m) {
  const near = m.near.map((path) => data.files.find((f) => f.path === path)).filter(Boolean)
  let to = near[0].path
  const ok = await dialog("which picture belongs there?", el("div", { class: "form" }, el("p", { class: "hint" }, `“${m.title}” asks for ${m.target}`),
    el("div", { class: "choose-shots", role: "radiogroup", "aria-label": "pictures of this write-up" }, near.map((f, n) => el("label", {}, el("input", { type: "radio", name: "to", value: f.path, checked: n === 0, onchange: () => (to = f.path) }), thumb(f), el("span", {}, f.name))))), [{ label: "look at the change", value: true }])
  if (!ok) return
  await change({ type: "point", doc: m.id, n: m.n, was: m.target, to }, "use this picture there?", "use it", "fixed.", again)
}

/* ---- things you can do, from the list and from one image ---- */

/** plan, look, save, and say so with a way back */
async function change(op, title, label, says, after, extra) {
  try {
    const done = await reviewMedia(op, title, label, extra)
    if (!done) return
    await after(done)
    mediaNotice(says, done.undo, again_)
  } catch (error) {
    notice(error.message, true)
  }
}
/** wherever you are now, drawn again */
const again_ = () => (/^#\/media\/./.test(location.hash) ? mediaImagePage(decodeURIComponent(location.hash.slice(8))) : again())

const markdown = (file) => `![${altText(file.uses.find((u) => u.alt)?.alt ?? file.name.replace(/\.[^.]*$/, "").replaceAll(/[-_]+/g, " "))}](${file.ref})`
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    notice("copied. it works in the write-up the image is next to.")
  } catch {
    await dialog("copy this", el("textarea", { rows: "4", readonly: true, value: text }), [{ label: "done", value: true }])
  }
}

const remove = (files) => change({ type: "remove", paths: files.map((f) => f.path) }, files.length === 1 ? `delete ${files[0].name}?` : `delete ${files.length} images?`, "delete", `deleted ${files.length === 1 ? files[0].name : count(files.length, "image")}. a backup was made first.`, () => {
  for (const f of files) state.chosen.delete(f.path)
  if (/^#\/media\/./.test(location.hash)) {
    history.replaceState(null, "", "#/media")
    dispatchEvent(new HashChangeEvent("hashchange"))
  }
  return again()
})

/** the same change to many, one after another, and one look at all of them */
async function bulk(files, edit) {
  const bar = $(".media-bar .grow")
  const items = []
  try {
    for (const [n, f] of files.entries()) {
      if (bar?.isConnected) bar.textContent = `working on ${n + 1} of ${files.length}…`
      const { key } = await holdFile(f.path)
      const made = await send("/api/media/edit", { key, ...edit })
      if (!edit.format || made.size < f.size) items.push({ path: f.path, key: made.key })
    }
  } catch (error) {
    await again()
    return notice(error.message, true)
  }
  await again()
  if (!items.length) return notice("they are as small as they get.")
  await change({ type: "replace", items }, edit.format ? `make ${count(items.length, "image")} smaller?` : `take the metadata out of ${count(items.length, "image")}?`, "do it", "done.", again,
    el("p", { class: "hint" }, edit.format ? "webp without loss: every pixel stays the same, so text is as sharp as before. files that would not get smaller are left out." : "only what nobody sees goes away. a photo that lies on its side is drawn again."))
}

/* ---- one image ---- */

export async function mediaImagePage(path) {
  if (!(await loadHere())) return
  const file = data.files.find((f) => f.path === path)
  if (!file) {
    history.replaceState(null, "", "#/media")
    await mediaPage()
    return notice("that image is not there any more.", true)
  }
  if (!state.order.some((f) => f.path === path)) state.order = found()
  const order = state.order.map((f) => data.files.find((x) => x.path === f.path)).filter(Boolean)
  const at = order.findIndex((f) => f.path === path)
  const here = () => mediaImagePage(path)
  const target = lastWriteup(data.docs)

  const step = (to, label, sign) => el("button", { class: "tool", type: "button", "aria-label": label, disabled: !order[to], onclick: () => go(link(order[to])) }, sign)
  /** the picture as it would become, looked at, and then every reference with it */
  const swap = async (made, before, title) => {
    const extra = outcome(() => fullPicture(path), await heldPicture(made.key), [before, made])
    let next = path
    await change({ type: "replace", items: [{ path, key: made.key }] }, title, "replace it", "replaced.", async (done) => {
      next = done.done.at(-1) ?? path
      if (next !== path) history.replaceState(null, "", link({ path: next }))
      dispatchEvent(new HashChangeEvent("hashchange"))
      await mediaImagePage(next)
    }, extra)
  }
  const edit = async (start) => {
    try {
      const held = await holdFile(path)
      const made = await editPicture(held, { start, seen: file.seen })
      if (made && made.key !== held.key) await swap(made, held, `replace ${file.name}?`)
      else if (made) notice("nothing to change.")
    } catch (error) {
      notice(error.message, true)
    }
  }
  const picker = picturePicker(async ([chosen]) => {
    try {
      const made = await sendFile("/api/media/hold", chosen)
      await swap(made, file, `replace ${file.name}?`)
    } catch (error) {
      notice(error.message, true)
    }
  }, false)
  const rename = async () => {
    const input = el("input", { id: "new-name", value: file.name.replace(/\.[^.]*$/, ""), autofocus: true, spellcheck: "false", autocomplete: "off" })
    const planned = await modal("rename", el("div", { class: "form" }, el("div", { class: "field" }, el("label", { for: "new-name" }, "file name"), input), el("p", { class: "hint" }, `.${file.format} stays. every reference follows, and you see them first.`)), {
      label: "look at the change",
      run: async () => {
        const op = { type: "rename", path, name: input.value.trim() }
        await send("/api/media/plan", { op })
        return op
      },
    })
    if (planned) await change(planned, `rename ${file.name}?`, "rename it", "renamed.", async (done) => {
      history.replaceState(null, "", link({ path: done.done.at(-1) ?? path }))
      dispatchEvent(new HashChangeEvent("hashchange"))
      await mediaImagePage(done.done.at(-1) ?? path)
    })
  }
  const insert = async () => {
    try {
      const held = await holdFile(path)
      const done = await importPictures([held], { docs: data.docs, doc: target?.id ?? file.owner?.id, words: true, title: "insert into a write-up", label: "insert" })
      if (!done) return
      remember.set("studio-insert", { id: done.doc, text: markdownFor(done.items) })
      go(`#/edit/${done.doc}`)
    } catch (error) {
      notice(error.message, true)
    }
  }

  const use = (u) => {
    // with a working copy the public text is read only: it is replaced as a whole
    const fixed = u.alt === undefined || (u.live && u.working)
    const input = !fixed && el("input", { value: u.alt, placeholder: "what the picture shows", "aria-label": `alt text in ${u.title}, ${u.line ? `line ${u.line}` : "cover"}`, oninput: () => (save.hidden = input.value === u.alt) })
    const save = el("button", { class: "btn", type: "button", hidden: true, onclick: (e) => act(e.target, "saving…", async () => {
      const done = await saveMedia({ type: "alt", doc: u.id, edits: [{ n: u.n, alt: input.value, was: u.alt }] })
      await here()
      mediaNotice(u.live ? "alt text saved in the working copy. it is public after you apply that." : "alt text saved.", done.undo, here)
    }) }, "save")
    return el("li", {}, el("div", { class: "use-head" },
      el("a", { class: "title grow", href: `#/edit/${u.id}`, onclick: (e) => { e.preventDefault(); open(u.id, u.line) } }, u.title),
      el("span", { class: "faint" }, [u.kind === "cover" ? "cover image" : u.line ? `line ${u.line}` : "", u.live ? "public now" : u.status === "published" ? "working copy" : "draft"].filter(Boolean).join(" · "))),
      input && el("div", { class: "use-alt" }, input, save),
      input && !u.alt && el("span", { class: "hint" }, "no alt text yet."))
  }

  const holder = el("div", { class: "view-holder" })
  const others = file.copies.map((p) => data.files.find((f) => f.path === p)).filter(Boolean)
  const same = others.filter((f) => f.owner && f.owner.id === file.owner?.id && !f.public && !file.public)
  const fact = (name, value) => [el("dt", {}, name), el("dd", {}, value)]
  $("#main").replaceChildren(el("div", { class: "page media-one" },
    el("header", { class: "bar" },
      el("div", {}, el("button", { class: "back", type: "button", onclick: () => go("#/media") }, "← media"), el("h1", { tabindex: "-1" }, file.name), el("p", { class: "path" }, file.path)),
      at >= 0 && order.length > 1 && el("span", { class: "tool-group", role: "group", "aria-label": "other images" }, step(at - 1, "previous image", "‹"), el("span", { class: "faint" }, `${at + 1} of ${order.length}`), step(at + 1, "next image", "›"))),
    interrupted(data, here, "media"),
    el("div", { class: "media-columns" },
      holder,
      el("div", { class: "stack" },
        el("div", { class: "actions" },
          el("button", { class: "btn solid", type: "button", disabled: !file.editable, title: "insert into a write-up", onclick: insert }, "insert"),
          el("button", { class: "btn", type: "button", disabled: !file.editable || file.animated, onclick: () => edit("redact") }, "crop or redact"),
          menu(file.name, [
            el("button", { type: "button", onclick: () => copy(markdown(file)) }, "copy markdown"),
            el("button", { type: "button", onclick: rename }, "rename"),
            el("button", { type: "button", onclick: () => picker.click() }, "replace with another file"),
            file.editable && !file.animated && el("button", { type: "button", onclick: () => edit("smaller") }, "make it smaller"),
            file.editable && file.hidden.length > 0 && el("button", { type: "button", onclick: () => edit("clean") }, "take metadata out"),
            el("button", { type: "button", onclick: () => remove([file]) }, "delete"),
          ].filter(Boolean)), picker),
        el("dl", { class: "day-facts" },
          fact("size", `${file.width ? `${file.width} × ${file.height} pixels, ` : ""}${size(file.size)}`),
          fact("type", `${file.format}${file.animated ? ", moving" : ""}${file.editable ? "" : ". studio can keep it, but not show or change it"}`),
          fact("where", status(file) === "public" ? "public, with its article" : file.working ? "private, waits in the working copy" : "private"),
          fact("next to", file.owner ? `${file.owner.title} · ${file.owner.group}` : "no write-up"),
          fact("changed", when(file.modified)),
          fact("metadata", file.hidden.length ? file.hidden.join(", ") : file.editable ? "none found" : "not read"))
          ,
        file.telling && el("p", { class: "field-error" }, file.public ? "this is public. anyone who downloads the picture can read its metadata." : "take the metadata out before this goes public, if it says too much."),
        el("section", {}, el("h2", {}, "used in", el("small", {}, String(file.uses.length))),
          file.shared && el("p", { class: "hint" }, `shared by ${titles(file).length} write-ups. a change here shows in all of them.`),
          file.uses.length ? el("ul", { class: "uses" }, file.uses.map(use)) : el("p", { class: "soft" }, file.maybe.length ? "no picture in a text leads here, but its name comes up:" : "nothing uses it."),
          file.maybe.length > 0 && file.uses.length > 0 && el("p", { class: "hint" }, "its name also comes up here. studio leaves these alone:"),
          file.maybe.length > 0 && el("ul", { class: "changes" }, file.maybe.map((m) => el("li", {}, `${m.path}, line ${m.line}${m.why === "built" ? " puts file names together by itself" : ""}`)))),
        others.length > 0 && el("section", {}, el("h2", {}, "the same picture", el("small", {}, String(others.length))),
          el("ul", { class: "uses" }, others.map((f) => el("li", {}, el("a", { class: "title", href: link(f) }, f.name), " ", el("span", { class: "faint" }, f.owner?.title ?? f.path)))),
          same.length > 0
            ? el("button", { class: "btn", type: "button", onclick: () => change({ type: "merge", keep: path, drop: same.map((f) => f.path) }, `keep only ${file.name}?`, "keep this one", "one copy left.", here) }, "keep only this one")
            : el("p", { class: "hint" }, "each write-up keeps its own copy, so publishing one never needs another."))))))
  $("#main h1").focus({ preventScroll: true })
  if (!file.editable) return holder.replaceChildren(el("p", { class: "empty" }, file.width ? "this file is damaged or not complete." : `studio does not show ${file.format} files.`))
  try {
    const { frame, tools } = zoomable(el("img", { src: await fullPicture(path), alt: file.uses.find((u) => u.alt)?.alt ?? file.name, draggable: "false" }), file.width, file.height)
    if (holder.isConnected) holder.replaceChildren(frame, el("div", { class: "view-foot" }, el("span", { class: "hint grow" }, "drag to move, double click to come closer"), tools))
  } catch (error) {
    holder.replaceChildren(el("p", { class: "empty" }, error.message))
  }
}
