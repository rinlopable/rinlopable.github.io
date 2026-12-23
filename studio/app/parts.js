// Pieces shared by the editor, the history page and the review page.
import { prefs } from "./prefs.js"
import { api, el, send, remember } from "./ui.js"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** 2026-03-09 → 09 Mar 2026, or the way you chose; anything else is shown as it is */
export const prettyDay = (iso) => {
  const m = String(iso ?? "").match(/^(\d{4})-(\d\d)-(\d\d)/)
  if (!m) return iso ?? ""
  return { iso: m[0], dmy: `${m[3]}/${m[2]}/${m[1]}` }[prefs.general.dateFormat] ?? `${m[3]} ${MONTHS[m[2] - 1]} ${m[1]}`
}

/**
 * A date typed as DD/MM/YYYY, whatever the browser's locale. Calls back with
 * YYYY-MM-DD (or "" when cleared), and only for a date that exists.
 */
export function dateInput(value, onchange, props = {}) {
  const shown = (iso) => (iso ? iso.split("-").reverse().join("/") : "")
  const note = el("p", { class: "hint", role: "status" }, prettyDay(value))
  let last = shown(value)
  const input = el("input", {
    ...props,
    value: shown(value),
    placeholder: "dd/mm/yyyy",
    inputmode: "numeric",
    onchange: (e) => {
      const text = e.target.value.trim()
      // a question that opens takes the focus, and the browser says "changed" once more
      if (text === last) return
      last = text
      const m = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
      const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""
      const date = new Date(`${iso}T00:00:00Z`)
      const real = m && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) && m[3] >= "1990"
      note.textContent = text && !real ? "write it as dd/mm/yyyy, or leave it empty" : prettyDay(iso)
      note.className = text && !real ? "field-error" : "hint"
      if (real || !text) onchange(iso)
    },
  })
  return { input, note }
}

export const effectiveTheme = () =>
  document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")

/** the preview follows studio, unless a theme of its own was chosen in the editor */
export const previewTheme = () => remember.get("studio-editor", {}).previewTheme || effectiveTheme()

// a frame is shown once its page is drawn, so an unstyled or white one is never seen
addEventListener("message", (event) => {
  if (event.data?.type !== "shown") return
  for (const frame of document.querySelectorAll('iframe[src="/preview.html"]')) if (frame.contentWindow === event.source) frame.dataset.shown = ""
})

/** image bytes of one article, as data urls the sandbox can show */
export async function loadAssets(id, refs, cache) {
  await Promise.all(refs.filter((ref) => !cache.has(ref)).map(async (ref) => {
    const image = await api(`/api/writeups/asset?id=${encodeURIComponent(id)}&ref=${encodeURIComponent(ref)}`).catch(() => null)
    if (image) cache.set(ref, `data:${image.mime};base64,${image.data}`)
  }))
}

/** a one-off article preview in its own sandboxed frame */
export function articleFrame(id, { meta, body }, group, draft) {
  const frame = el("iframe", { class: "article-frame", sandbox: "allow-scripts", allow: "clipboard-write", src: "/preview.html", title: "article preview" })
  const ready = async (event) => {
    if (!frame.isConnected) return removeEventListener("message", ready)
    if (event.source === frame.contentWindow && event.data?.type === "height") return void (frame.style.height = `${Math.min(460, Math.max(180, Number(event.data.height) + 2 || 460))}px`)
    if (event.source !== frame.contentWindow || event.data?.type !== "ready") return
    const result = await send("/api/render", { body, meta, group, draft })
    const assets = new Map()
    await loadAssets(id, result.assets, assets)
    frame.contentWindow?.postMessage({ type: "show", html: result.html, images: Object.fromEntries(assets), theme: previewTheme(), still: document.documentElement.dataset.motion === "reduce" }, "*")
  }
  addEventListener("message", ready)
  return frame
}

const cards = new Map()

/** the social card, from the same generator as the website. redrawn only when its words change */
export function ogCard() {
  const node = el("div", { class: "og" })
  let shown = ""
  let turn = 0
  return {
    node,
    async update({ title, category, event }) {
      const key = JSON.stringify([title, category, event])
      if (key === shown) return
      shown = key
      const mine = ++turn
      if (!node.firstChild) node.append(el("p", { class: "hint" }, "drawing the card…"))
      try {
        if (!cards.has(key)) cards.set(key, await send("/api/og", { title, category, event }))
      } catch (error) {
        if (mine === turn) node.replaceChildren(el("p", { class: "field-error" }, error.message))
        shown = ""
        return
      }
      if (mine !== turn) return
      const { png, fit } = cards.get(key)
      const src = `data:image/png;base64,${png}`
      node.replaceChildren(
        el("img", { class: "og-full", src, width: 1200, height: 630, alt: `social card: ${title}` }),
        el("p", { class: "hint" }, "1200 × 630. how it looks when the link is shared:"),
        el("div", { class: "og-small" }, el("img", { src, alt: "" }), el("span", {}, el("b", {}, title), el("br"), el("span", { class: "faint" }, "rinlopable.github.io"))),
        fit.cut ? el("p", { class: "field-error" }, "the title is too long: it is cut off on the card.")
          : fit.size <= 46 ? el("p", { class: "field-error" }, "the title is long, so it is drawn quite small.") : "",
      )
    },
  }
}
