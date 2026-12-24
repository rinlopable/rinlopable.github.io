// Shared by every screen. Everything from your files is set as text, never as HTML.
import { showDate, showTime } from "./prefs.js"

export const $ = (selector) => document.querySelector(selector)

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value)
    else if (key === "value") node.value = value ?? ""
    else if (value !== undefined && value !== false && value !== null) node.setAttribute(key, value === true ? "" : value)
  }
  node.append(...children.flat().filter((c) => c !== undefined && c !== false && c !== null))
  return node
}

export const art = { cat: "", icons: {} }

// the only HTML inserted as HTML: the cat and icons, generated from the repository
export const drawing = (className, svg) => {
  const node = el("span", { class: className, "aria-hidden": "true" })
  node.innerHTML = svg ?? ""
  return node
}

/** how to get a fresh link: the desktop window has no terminal to press enter in */
export const inWindow = () => document.documentElement.dataset.desktop !== undefined
export const newLink = () => (inWindow() ? "close this window, then open rinverse Studio again" : "press enter in the terminal and open the new link in this tab")

export const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`

export function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${count(minutes, "minute")} ago`
  if (minutes < 60 * 24) return `${count(Math.round(minutes / 60), "hour")} ago`
  const days = Math.round(minutes / 1440)
  return days < 31 ? `${count(days, "day")} ago` : showDate(iso)
}

export const when = (iso) => `${showDate(iso)}, ${showTime(iso)}`
export const size = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

export const section = (title, note, ...children) =>
  el("section", {}, el("h2", {}, title, note !== undefined && el("small", {}, String(note))), ...children)

const MARKS = { ok: "✓", fresh: "+", ask: "?", bad: "!", busy: "…", never: "–" }
/** how something is doing: a sign and a word, so it never depends on the colour */
export const mark = (kind, word) => el("span", { class: "mark", "data-mark": kind }, el("i", { "aria-hidden": "true" }, MARKS[kind]), el("span", {}, word))

/** the less common actions of a row, behind one button. a click outside or escape closes it */
export function menu(name, items, label = "more") {
  const node = el("details", { class: "menu", ontoggle: () => {
    if (!node.open) return
    for (const other of document.querySelectorAll("details.menu[open]")) if (other !== node) other.open = false
    // never off the side of the window
    const list = node.lastElementChild
    list.classList.toggle("left", node.getBoundingClientRect().right - list.offsetWidth < 8)
  }, onkeydown: (e) => {
    const all = [...node.querySelectorAll(".menu-items :is(a, button)")]
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (e.key === "Escape" && node.open) {
      e.preventDefault()
      e.stopPropagation()
      node.open = false
      node.firstElementChild.focus()
    } else if (step && node.open && all.length) {
      e.preventDefault()
      const at = all.indexOf(document.activeElement)
      all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length].focus()
    }
  }, onfocusout: (e) => { if (e.relatedTarget && !node.contains(e.relatedTarget)) node.open = false },
  onclick: (e) => { if (e.target.closest(".menu-items :is(a, button)")) node.open = false } },
    el("summary", { class: "btn", "aria-label": `${label}: ${name}` }, label), el("div", { class: "menu-items" }, items))
  // before the item does its work: a question it opens gives the keyboard back to something you can see
  node.addEventListener("click", (e) => { if (e.target.closest(".menu-items :is(a, button)")) node.firstElementChild.focus() }, true)
  return node
}
addEventListener("pointerdown", (e) => {
  for (const open of document.querySelectorAll("details.menu[open]")) if (!open.contains(e.target)) open.open = false
})

export const rows = (items, empty) => (items.length ? el("ul", {}, items) : el("p", { class: "empty" }, empty))

/* the session lives in this tab only: never a cookie, never localStorage */
const KEY = "studio-session"
let session = JSON.parse(sessionStorage.getItem(KEY) ?? "null")
export const signedIn = () => session !== null
export function signIn(fresh) {
  session = fresh
  sessionStorage.setItem(KEY, JSON.stringify(fresh))
}
export function signOut() {
  session = null
  sessionStorage.removeItem(KEY)
}

let locked = () => {}
export const onLocked = (handler) => (locked = handler)

export async function api(path, options = {}) {
  const headers = { ...options.headers, ...(session && { authorization: `Bearer ${session.token}` }) }
  let response
  try {
    response = await fetch(path, { ...options, headers, credentials: "omit" })
  } catch {
    throw Object.assign(new Error("studio is not answering. is it still running?"), { status: 0 })
  }
  const body = await response.json().catch(() => ({}))
  if (response.ok) return body
  // a used login link says 401 too, and must not end the session that is already open
  if (response.status === 401 && session && !(path === "/api/session" && options.method === "POST")) {
    signOut()
    locked()
  }
  throw Object.assign(new Error(body.error ?? response.statusText), { status: response.status, detail: body.detail, backups: body.backups })
}

export const send = (path, body) =>
  api(path, { method: "POST", headers: { "content-type": "application/json", "x-studio-csrf": session?.csrf ?? "" }, body: JSON.stringify(body) })

/** a document as it is, for the import center */
export const sendFile = (path, file) =>
  api(path, { method: "POST", headers: { "x-studio-csrf": session?.csrf ?? "", "x-file-name": encodeURIComponent(file.name), "content-type": "application/octet-stream" }, body: file })

/** markdown files and their pictures, together */
/** what a change has to carry, for a request made by hand */
export const csrfToken = () => session?.csrf ?? ""

export const sendFiles = (path, files) => {
  const form = new FormData()
  for (const file of files) form.append("files", file)
  return api(path, { method: "POST", headers: { "x-studio-csrf": session?.csrf ?? "" }, body: form })
}

export function notice(text, problem, backups) {
  $("#main .notice")?.remove()
  const host = $("#main .page") ?? $("#main .editor-banners")
  host?.prepend(el("p", { class: problem ? "notice problem" : "notice", role: "status" }, text, backups && backupsLink()))
}

export const backupsLink = () => el("a", { href: "#/backups", class: "go-backups" }, " open backups →")

/** one button press: no double clicks, and errors are shown */
export async function act(button, busy, task) {
  const label = [...button.childNodes]
  button.disabled = true
  if (busy) button.textContent = busy
  try {
    await task()
  } catch (error) {
    notice(error.message, true, error.backups)
  }
  button.disabled = false
  if (busy) button.replaceChildren(...label)
}

/** a modal question; resolves to what was chosen, or null when dismissed */
export function dialog(title, content, actions) {
  return new Promise((resolve) => {
    const box = el("dialog", { class: "ask", "aria-label": title })
    const done = (value) => {
      box.close()
      box.remove()
      resolve(value)
    }
    box.append(
      el(
        "form",
        { onsubmit: (e) => { e.preventDefault(); done(actions.at(-1).value) } },
        el("h2", {}, title),
        content,
        el(
          "div",
          { class: "ask-actions" },
          el("button", { class: "btn", type: "button", onclick: () => done(null) }, "cancel"),
          actions.map((a, i) =>
            el("button", { class: "btn lav", type: i === actions.length - 1 ? "submit" : "button", onclick: i === actions.length - 1 ? undefined : () => done(a.value) }, a.label),
          ),
        ),
      ),
    )
    box.addEventListener("cancel", (e) => { e.preventDefault(); done(null) })
    document.body.append(box)
    box.showModal()
  })
}

export const confirmation = async (title, text, label) =>
  (await dialog(title, el("p", { class: "soft" }, text), [{ label, value: true }])) === true

/** a page with something unsaved says so here, and you are asked before it goes */
export const guard = { dirty: () => false }

export const go = (route) => (location.hash = route)
/** go there, and wait until the new page is drawn, so a notice lands on it */
export async function moveTo(route) {
  const old = $("#main").firstChild
  go(route)
  for (let n = 0; n < 100 && $("#main").firstChild === old; n++) await new Promise((done) => setTimeout(done, 50))
}

export const remember = {
  get: (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback
    } catch {
      return fallback
    }
  },
  set: (key, value) => localStorage.setItem(key, JSON.stringify(value)),
  drop: (key) => localStorage.removeItem(key),
}
