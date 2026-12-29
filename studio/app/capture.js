// Quick capture: note a challenge while you are on it. It becomes a private draft,
// so "write it up" later is only opening it. What you typed, pictures included, is
// kept in this browser until studio says it is saved.
import { matches, nameKey } from "./capture-match.js"
import { addPictures, markdownFor, pictureFiles, picturePicker } from "./media-tools.js"
import { review } from "./save-preview.js"
import { api, confirmation, el, $, go, notice, remember, send } from "./ui.js"
import { CATEGORIES } from "./writeups.js"

const LAST = "studio-capture-last"
const STATES = [["doing", "in progress"], ["solved", "solved"], ["later", "for later"]]
const KINDS = [["practice", "practice"], ["competition", "ctf, while it ran"], ["archive", "old ctf, after it ended"], ["unsure", "not sure yet"]]
/** they count their own solves, and are offered also while they are empty */
const SYNCED = ["cryptohack", "pwncollege"]
const SAID = { doing: "in progress", solved: "solved", later: "for later" }

/* the copy that survives a crash, a lock or a restart */

const store = () => new Promise((resolve, reject) => {
  const open = indexedDB.open("rinverse-capture", 1)
  open.onupgradeneeded = () => open.result.createObjectStore("kept")
  open.onsuccess = () => resolve(open.result)
  open.onerror = () => reject(open.error)
})
async function kept(value) {
  const db = await store()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kept", "readwrite")
    const box = tx.objectStore("kept")
    const ask = value === undefined ? box.get("form") : value === null ? box.delete("form") : box.put(value, "form")
    tx.oncomplete = () => { db.close(); resolve(ask.result) }
    tx.onerror = () => { db.close(); reject(tx.error) }
  })
}

const newKey = () => crypto.randomUUID()
const today = () => new Intl.DateTimeFormat("en-GB").format(new Date())
const iso = (day) => day.match(/^(\d\d)\/(\d\d)\/(\d{4})$/)?.slice(1).reverse().join("-") ?? ""

function blank() {
  const last = remember.get(LAST, {})
  return {
    key: newKey(), title: "", state: "doing",
    // a competition is never assumed: taking part is something you say each time
    kind: last.kind === "competition" ? "" : (last.kind ?? "practice"),
    platform: last.platform ?? "picoctf", event: last.event ?? "", year: last.year ?? "",
    category: last.category ?? "misc", notes: "", day: today(), pictures: [], use: null,
  }
}

export async function capturePage() {
  const route = location.hash
  const [practice, writeups, open, competitions] = await Promise.all([api("/api/practice"), api("/api/writeups"), api("/api/capture"), api("/api/competitions")])
  if (location.hash !== route) return
  const data = { platforms: practice.platforms, backlog: practice.backlog ?? [], solves: writeups.solves, captures: open.captures, writeups: writeups.writeups }
  const places = [...practice.platforms.filter((p) => !p.archive && !p.lost), ...(practice.unused ?? [])]
  for (const [id, name] of [["cryptohack", "cryptohack"], ["pwncollege", "pwn.college"]]) if (!places.some((p) => p.id === id)) places.push({ id, name })
  const events = [...new Set([...writeups.events.filter((e) => e.kind === "competition").map((e) => e.name), ...competitions.events.map((e) => e.name), ...practice.platforms.filter((p) => p.archive).map((p) => p.archive.event)])]

  let form = (await kept().catch(() => undefined)) ?? blank()
  // sent here from the calendar: the event is filled in, never over something you have not saved
  const from = JSON.parse(sessionStorage.getItem("studio-capture-from") ?? "null")
  sessionStorage.removeItem("studio-capture-from")
  const typed = Boolean(form.title || form.notes || form.pictures.length)
  if (from && !typed) form = { ...blank(), event: from.event, year: "", kind: from.kind }
  const restored = !form.resumed && Boolean(form.title || form.notes || form.pictures.length)
  let busy = false
  let timer

  const write = () => kept(form).catch(() => (status.textContent = "this browser has no room for a safety copy. save soon"))
  const touched = () => { clearTimeout(timer); timer = setTimeout(write, 250) }
  const set = (key, value) => { form[key] = value; touched(); draw() }

  const status = el("p", { class: "grow soft", role: "status" })
  const found = el("ul", { class: "capture-found" })
  const pictures = el("ul", { class: "capture-pictures" })
  const where = el("div", { class: "capture-where" })
  const dated = el("div", { class: "field" })

  const title = el("input", { id: "c-title", class: "capture-title", placeholder: "challenge name", autocomplete: "off", autofocus: true, value: form.title, "aria-label": "challenge name", oninput: (e) => { form.title = e.target.value; form.use = null; touched(); drawFound(); drawSaying() } })
  const notes = el("textarea", { id: "c-notes", class: "capture-notes", rows: 9, spellcheck: "false", placeholder: "notes, commands, $latex$. paste or drop screenshots right here.", value: form.notes, "aria-label": "notes, private",
    oninput: (e) => { form.notes = e.target.value; touched() },
    onpaste: (e) => take(e, e.clipboardData), ondrop: (e) => take(e, e.dataTransfer) })

  function insert(text) {
    const at = notes.selectionStart
    const before = notes.value.slice(0, at)
    const lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n"
    notes.setRangeText(`${lead}${text}\n`, at, notes.selectionEnd, "end")
    form.notes = notes.value
    touched()
    notes.focus()
  }
  function addFiles(files) {
    for (const file of files) {
      const n = Math.max(0, ...form.pictures.map((p) => p.n)) + 1
      form.pictures.push({ n, file })
      insert(`![](capture:${n})`)
    }
    drawPictures()
  }
  function take(event, transfer) {
    if (!transfer?.files?.length) return
    event.preventDefault()
    const files = pictureFiles(transfer)
    if (files.length) addFiles(files)
    else status.textContent = "only png, jpg, gif and webp images can go in here."
  }
  const picker = picturePicker(addFiles)

  // studio's page allows pictures from itself and data: only
  const show = (img, file) => {
    const reader = new FileReader()
    reader.onload = () => (img.src = reader.result)
    reader.readAsDataURL(file)
  }
  function drawPictures() {
    pictures.replaceChildren(...form.pictures.map((p) => {
      const img = el("img", { alt: `picture ${p.n}` })
      show(img, p.file)
      return el("li", {}, img, el("button", { class: "back", type: "button", "aria-label": `remove picture ${p.n}`, onclick: () => {
        form.pictures = form.pictures.filter((x) => x !== p)
        notes.value = form.notes = notes.value.replace(new RegExp(`!\\[[^\\]]*\\]\\(capture:${p.n}\\)\\n?`, "g"), "")
        touched()
        drawPictures()
      } }, "✕"))
    }))
  }

  /* choices */

  const segmented = (name, label, options, value) => el("fieldset", { class: "seg" }, el("legend", { class: "label-text" }, label),
    options.map(([key, words]) => el("label", { class: "cat-pick" }, el("input", { type: "radio", name, value: key, checked: form[value] === key, onchange: () => { form.use = null; set(value, key) } }), words)))

  function drawWhere() {
    if (!form.kind) return where.replaceChildren(el("p", { class: "hint" }, "say how you are solving it."))
    if (form.kind === "practice") {
      if (!places.some((p) => p.id === form.platform)) form.platform = places[0]?.id ?? ""
      return where.replaceChildren(el("div", { class: "field" }, el("label", { for: "c-platform" }, "platform"),
        el("select", { id: "c-platform", onchange: (e) => set("platform", e.target.value) }, places.map((p) => el("option", { value: p.id, selected: p.id === form.platform }, p.name)))))
    }
    where.replaceChildren(
      el("div", { class: "field" }, el("label", { for: "c-event" }, form.kind === "unsure" ? "event, if any" : "event"),
        el("input", { id: "c-event", list: "c-events", autocomplete: "off", value: form.event, oninput: (e) => { form.event = e.target.value; touched(); drawFound(); drawSaying() } }),
        el("datalist", { id: "c-events" }, events.map((e) => el("option", { value: e })))),
      form.kind === "archive" && el("div", { class: "field year" }, el("label", { for: "c-year" }, "year"), el("input", { id: "c-year", inputmode: "numeric", value: form.year, oninput: (e) => { form.year = e.target.value; touched() } })))
  }

  function drawDated() {
    dated.hidden = form.state !== "solved"
    dated.replaceChildren(el("label", { for: "c-day" }, "solved date"), el("input", { id: "c-day", inputmode: "numeric", placeholder: "dd/mm/yyyy, or empty", value: form.day, oninput: (e) => { form.day = e.target.value; touched() } }))
  }

  /* what you have already */

  function drawFound() {
    const context = form.kind === "practice" ? { platform: form.platform } : { event: form.event }
    const list = matches(form.title, data, context).filter((m) => m.key !== form.key)
    found.replaceChildren(...list.map((m) => {
      const chosen = form.use && (form.use.uid ?? form.use.ref ?? form.use.key) === (m.uid ?? m.ref ?? m.key)
      const what = { capture: "a capture", solve: "a solve", record: "a solve", backlog: "in your backlog", writeup: "a write-up" }[m.type]
      const here = m.near ? (form.kind === "practice" ? ", same platform" : ", same event") : ""
      return el("li", {},
        el("span", { class: "grow" }, `you might have this already: ${what} (${m.where}${here}${m.state ? `, ${SAID[m.state] ?? m.state}` : ""})`),
        m.writeup && el("button", { class: "btn small", type: "button", onclick: () => go(`#/edit/${m.writeup}`) }, "open it"),
        m.type === "capture" && el("button", { class: "btn small", type: "button", onclick: () => resume(m.key) }, "mark it solved"),
        (m.type === "solve" || m.type === "record" || m.type === "backlog") && !m.writeup &&
          el("button", { class: "btn small", type: "button", "aria-pressed": String(Boolean(chosen)), onclick: () => {
            form.use = chosen ? null : m
            if (!chosen) {
              if (m.type === "solve") form.kind = "competition"
              if (m.platform) {
                const p = practice.platforms.find((x) => x.id === m.platform)
                form.kind = p?.archive ? "archive" : "practice"
                if (p?.archive) [form.event, form.year] = [p.archive.event, String(p.archive.year ?? "")]
                else form.platform = m.platform
              }
              if (m.type === "solve") form.event = m.where
              if (m.type !== "backlog") form.state = "solved"
            }
            touched()
            draw()
          } }, chosen ? "linked. undo" : "these notes are about it"))
    }))
  }

  function drawSaying() {
    if (busy) return
    const notesOnly = form.kind === "practice" && form.platform === "pwncollege"
    status.textContent = notesOnly ? "pwn.college: your notes are kept privately on the record. no write-up, no pictures."
      : form.use ? "nothing is counted twice: your notes join the solve you have."
      : form.state !== "solved" ? "private. nothing is counted or published."
      : form.kind === "practice" && SYNCED.includes(form.platform) ? "private draft. the next sync counts this solve, so nothing is added by hand."
      : form.kind === "unsure" || !form.kind ? "private draft only. no solve is recorded until you say how."
      : "private draft. you see what the solve changes before it is recorded."
  }

  function draw() {
    for (const input of document.querySelectorAll(".capture input[type=radio]")) input.checked = form[input.name === "c-state" ? "state" : "kind"] === input.value
    drawWhere()
    drawDated()
    drawFound()
    drawSaying()
  }

  /* saving */

  const row = () => ({ name: form.title.trim(), category: form.category, day: form.state === "solved" ? form.day.trim() : "" })

  /** looked at only when something about it needs you */
  async function practiceSave(op) {
    const { preview, token, empty } = await send("/api/practice/plan", { op, base: practice.base })
    if (preview.errors.length) throw new Error(preview.errors.join(" "))
    if (preview.rows.some((r) => r.state === "decide" || r.state === "wrong")) return review(op, practice.base, "one thing to check", "save", "practice")
    return empty ? true : send("/api/practice/save", { op, base: practice.base, token, confirm: true })
  }

  /** the backlog entry this capture is about: chosen, already tied to the draft, or confirmed now */
  async function waitingFor(id, backlog, platform) {
    const open = backlog.filter((t) => t.status !== "solved")
    const uid = id ? (await api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)).uid : undefined
    const chosen = open.find((t) => (form.use?.type === "backlog" && t.uid === form.use.uid) || uid === `practice:${t.uid}`)
    if (chosen) return { todo: chosen }
    const alike = open.find((t) => nameKey(t.name) === nameKey(form.title) && (!platform || t.platform === platform))
    if (!alike) return {}
    const yes = await confirmation("is this the same challenge?", `“${alike.name}” is already in your backlog${alike.platform ? ` on ${alike.platform}` : ""}. cancel keeps them apart.`, "yes, link them")
    return yes ? { todo: alike } : { apart: true }
  }

  /** the solve behind the draft. false when you looked at it and said no */
  async function record(id) {
    const fresh = await api("/api/practice")
    practice.base = fresh.base
    const link = id ?? undefined
    const notesOnly = id ? {} : { notes: form.notes }
    const archive = fresh.platforms.find((p) => p.archive && [p.name, p.archive.event].some((n) => n.toLowerCase() === form.event.trim().toLowerCase()) && String(p.archive.year ?? "") === form.year.trim())
    const at = archive ? { platform: archive.id } : { event: { event: form.event.trim(), year: form.year.trim() } }
    const use = form.use

    if (use && (use.type === "solve" || use.type === "record")) {
      if (!id) return true
      if (use.type === "record") return practiceSave({ type: "link", platform: use.platform, ref: use.ref, writeup: id })
      const doc = await api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)
      await send("/api/writeups/save", { id, hash: doc.hash, solve: use.uid })
      return true
    }
    if (form.kind === "unsure") return true

    if (form.state !== "solved") {
      // competitions keep no backlog of their own: the capture list remembers these
      if (form.kind === "competition" || use?.type === "backlog") {
        if (use?.type === "backlog" && id) await send("/api/capture/bind", { key: form.key, uid: use.uid })
        return true
      }
      const status = form.state === "doing" ? "doing" : "want"
      const platform = form.kind === "practice" ? form.platform : archive?.id
      let { todo, apart } = await waitingFor(id, fresh.backlog, platform)
      // the backlog holds a name once, so a different one with the same name stays a draft only
      if (apart) return true
      if (!todo) {
        const op = form.kind === "practice" ? { type: "todo-add", rows: [{ ...row(), platform: form.platform, status, ...notesOnly }] }
          : { type: "archive", ...at, todo: [{ ...row(), status, ...notesOnly }] }
        if (!(await practiceSave(op))) return false
        todo = (await api("/api/practice")).backlog.find((t) => t.name === row().name && t.status !== "solved" && (!platform || t.platform === platform))
      }
      if (todo && id) await send("/api/capture/bind", { key: form.key, uid: todo.uid })
      return true
    }

    if (form.kind === "competition") {
      const list = await api("/api/competitions")
      const event = list.events.find((e) => e.name.toLowerCase() === form.event.trim().toLowerCase())
      const rows = [{ row: row() }]
      const op = event ? { type: "add", event: event.id, rows, link } : { type: "create", fields: { name: form.event.trim() }, rows, link }
      return review(op, list.base, "record this competition solve?", "record it", "competitions")
    }

    // solved, and it was waiting in your backlog: that entry turns into the solve
    const { todo: waiting } = await waitingFor(id, fresh.backlog, form.kind === "practice" ? form.platform : archive?.id)
    if (waiting) {
      if (id) await send("/api/capture/bind", { key: form.key, uid: waiting.uid })
      const base = (await api("/api/practice")).base
      return review({ type: "todo-solve", uid: waiting.uid, day: row().day, category: form.category }, base, "count it as solved?", "record it", "practice")
    }
    const then = link ? { link } : undefined
    const rows = [{ row: row(), ...notesOnly }]
    // a synced platform counts its own solves
    if (form.kind === "practice" && SYNCED.includes(form.platform)) return true
    const op = form.kind === "practice" ? { type: "add", platform: form.platform, rows, then } : { type: "archive", ...at, rows, then }
    return review(op, fresh.base, "record this solve?", "record it", "practice")
  }

  /** the draft first, so nothing is lost; its pictures and words; the solve last */
  async function save() {
    if (busy) return
    if (!form.title.trim()) return (status.textContent = "it needs a name, any name."), title.focus()
    if (!form.kind) return (status.textContent = "say how you are solving it first."), $("input[name=c-kind]").focus()
    busy = true
    button.disabled = true
    status.textContent = "saving…"
    try {
      await kept(form).catch(() => {})
      if (form.kind === "practice" && form.platform === "pwncollege" && form.pictures.length) throw new Error("pwn.college gets no write-up, so there is nowhere for pictures. remove them first")
      const { id } = await send("/api/capture/start", { key: form.key, title: form.title.trim(), category: form.category, kind: form.kind, state: form.state, platform: form.platform, event: form.event.trim(), year: form.year.trim() })
      if (id && (form.notes.trim() || form.pictures.length)) await writeNotes(id)
      const recorded = await record(id)
      if (!recorded) {
        busy = false
        button.disabled = false
        status.textContent = "your notes are saved privately. the solve is not recorded yet."
        return
      }
      if (id && form.state === "solved" && iso(form.day.trim())) {
        const doc = await api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)
        if (doc.status === "draft" && !doc.meta.solved) await send("/api/writeups/save", { id, hash: doc.hash, meta: { solved: iso(form.day.trim()) } })
      }
      await send("/api/capture/state", { key: form.key, state: form.state })
      remember.set(LAST, { kind: form.kind, platform: form.platform, event: form.event, year: form.year, category: form.category })
      clearTimeout(timer)
      await kept(null).catch(() => {})
      await capturePage()
      notice(`captured, privately${form.state === "solved" ? "" : ` as ${SAID[form.state]}`}.`)
      if (id) $("#main .notice")?.append(" ", el("a", { class: "back", href: `#/edit/${id}` }, "write it up →"))
    } catch (error) {
      busy = false
      button.disabled = false
      status.textContent = `not finished: ${error.message}. what you typed is kept, press save again.`
    }
  }

  /** notes go below whatever the draft holds, and are never written twice */
  async function writeNotes(id) {
    const added = form.pictures.length ? await addPictures(form.pictures.map((p) => p.file), id) : []
    let text = form.notes
    form.pictures.forEach((p, i) => {
      const [before, after] = [`](capture:${p.n})`, `](${added[i].ref})`]
      text = text.split(before).join(after)
    })
    const loose = added.filter((a) => !text.includes(a.ref))
    if (loose.length) text = `${text.replace(/\n*$/, "")}\n\n${markdownFor(loose)}`
    text = `${text.replace(/\n+$/, "")}\n`
    const doc = await api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)
    const before = form.written?.trim()
    if (before !== text.trim() && !(!before && doc.body.includes(text.trim()))) {
      // saved once already and typed more since: that part is updated, not repeated
      const body = before && doc.body.includes(before) ? doc.body.replace(before, () => text.trim())
        : doc.body.trim() ? `${doc.body.replace(/\n+$/, "")}\n\n${text}` : text
      await send("/api/writeups/save", { id, hash: doc.hash, body })
    }
    form.written = text
    await kept(form).catch(() => {})
  }

  /** an earlier capture, to add to or to mark solved */
  async function resume(key) {
    const c = data.captures.find((x) => x.key === key)
    const unsaved = form.key !== key && (form.title.trim() || form.notes.trim() || form.pictures.length)
    if (unsaved && !(await confirmation("leave what you were typing?", "that capture is not saved yet, and it would be dropped.", "drop it"))) return
    clearTimeout(timer)
    form = { ...blank(), key: c.key, title: c.title, kind: c.kind, category: c.category, platform: c.platform ?? "", event: c.event ?? "", year: c.year ?? "", state: "solved", resumed: true }
    await write()
    await capturePage()
    notice("add anything new, then save. nothing is made twice.")
  }

  const button = el("button", { class: "btn solid", type: "submit", "aria-keyshortcuts": "Control+Enter" }, "save capture")
  const still = data.captures.filter((c) => c.state !== "solved")

  $("#main").replaceChildren(el("div", { class: "page capture" },
    el("header", {}, el("h1", {}, "quick capture"), el("p", { class: "soft" }, "a name is enough. it stays on this computer until you publish it yourself.")),
    el("form", { class: "form", onsubmit: (e) => { e.preventDefault(); save() }, onkeydown: (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save() } } },
      title, found,
      segmented("c-state", "where are you with it", STATES, "state"),
      segmented("c-kind", "how", KINDS, "kind"),
      el("div", { class: "capture-row" }, where,
        el("div", { class: "field" }, el("label", { for: "c-category" }, "category"),
          el("select", { id: "c-category", onchange: (e) => set("category", e.target.value) }, Object.entries(CATEGORIES).filter(([k]) => k !== "notes").map(([k, label]) => el("option", { value: k, selected: k === form.category }, label)))),
        dated),
      notes,
      el("div", { class: "mini-actions" }, el("button", { class: "btn small", type: "button", onclick: () => picker.click() }, "add picture"), picker,
        el("button", { class: "btn small", type: "button", onclick: () => insert("```\n\n```") }, "code block"),
        restored && el("button", { class: "back", type: "button", id: "c-clear", onclick: async () => { clearTimeout(timer); await kept(null); await capturePage() } }, "start over")),
      pictures,
      el("div", { class: "publish-bar" }, status, button)),
    still.length > 0 && el("section", {}, el("h2", {}, "still open", el("small", {}, String(still.length))),
      el("ul", { class: "needs" }, still.map((c) => el("li", {},
        el("div", { class: "grow" }, el("b", {}, c.title), el("small", {}, `${SAID[c.state]} · ${c.event || c.platform || "captures"} · ${c.category}`)),
        c.id && el("a", { class: "btn small", href: `#/edit/${c.id}` }, "write it up"),
        el("button", { class: "btn small", type: "button", onclick: () => resume(c.key) }, "solved it")))))))
  draw()
  drawPictures()
  if (restored) status.textContent = "this is what you had not saved yet."
  if (from) notice(typed ? `you have something unsaved here, so it stays as it is. ${from.title} was not filled in.` : `for ${from.title}.`, typed)
  title.focus()
}
