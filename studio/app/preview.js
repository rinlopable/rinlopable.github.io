/*
  Runs inside the sandboxed preview frame: an opaque origin with no network, no
  session and no access to studio. It only receives html to show.
*/
const main = document.querySelector("#content")
const tell = (message) => parent.postMessage(message, "*")
const assets = new Map()

/** nothing in an article may run or load anything, so take those parts out */
function clean(html) {
  const holder = document.createElement("template")
  holder.innerHTML = html
  for (const node of holder.content.querySelectorAll("script, meta, base, link, iframe, frame, object, embed, form, portal")) node.remove()
  for (const node of holder.content.querySelectorAll("*")) {
    for (const { name, value } of [...node.attributes]) {
      if (name.startsWith("on") || name === "ping" || /^\s*javascript:/i.test(value)) node.removeAttribute(name)
    }
  }
  for (const img of holder.content.querySelectorAll("img")) {
    const ref = img.getAttribute("data-asset")
    const data = ref && assets.get(ref)
    if (data) img.src = data
    else if (!img.getAttribute("src")?.startsWith("data:")) {
      const note = document.createElement("span")
      note.setAttribute("data-missing", "")
      note.textContent = `${ref ? "image not found" : "external image, not loaded"}: ${img.alt || ref || img.getAttribute("src")}`
      img.replaceWith(note)
    }
  }
  return holder.content
}

// what the reader had opened stays open across updates
const opened = () => ({
  spoilers: [...main.querySelectorAll(".spoiler, .spoiler-block")].map((n) => n.classList.contains("is-open")),
  details: [...main.querySelectorAll("details")].map((n) => n.open),
})

function show({ html, images, theme, still, blocks: keys }) {
  document.documentElement.toggleAttribute("data-still", !!still)
  blocks = keys ?? []
  anchors = null
  for (const [ref, data] of Object.entries(images)) assets.set(ref, data)
  if (theme) document.documentElement.dataset.theme = theme
  const before = opened()
  const y = scrollY
  document.querySelector("dialog.lightbox")?.remove()
  main.replaceChildren(clean(html))
  window.enhanceArticle()
  main.querySelectorAll(".spoiler, .spoiler-block").forEach((node, i) => {
    if (!before.spoilers[i]) return
    ;(node.matches(".spoiler") ? node : node.querySelector(".spoiler-toggle")).click()
  })
  main.querySelectorAll("details").forEach((node, i) => {
    if (i < before.details.length) node.open = before.details[i]
  })
  contentsRoom()
  scrollTo({ top: y, behavior: "instant" })
  tell({ type: "shown" })
}

/** an article with sections has its contents beside it on the website, and a wider page for them.
    the same room is kept here, so lines break where they will */
function contentsRoom() {
  document.querySelector("page-toc")?.remove()
  if (!main.querySelector("prose-content :is(h2, h3, h4)")) return
  const contents = document.createElement("page-toc")
  contents.append(document.createElement("nav"))
  main.before(contents)
}

const fingerprint = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
let blocks = []
let anchors = null

/** where each of the editor's blocks ended up on the page; unmatched ones are skipped */
function findAnchors() {
  const nodes = [...main.querySelectorAll("prose-content > *")]
  const texts = nodes.map((n) => fingerprint(n.textContent).slice(0, 200))
  const found = []
  let from = 0
  blocks.forEach((key, i) => {
    if (key.length < 4) return
    for (let n = from; n < Math.min(nodes.length, from + 10); n++) {
      if (!texts[n].includes(key)) continue
      found.push([i, nodes[n].getBoundingClientRect().top + scrollY - 16])
      from = n
      return
    }
  })
  return found
}

/** follow the editor: between the nearest two blocks both sides know about */
function follow({ at, ratio }) {
  anchors ??= findAnchors()
  const max = document.documentElement.scrollHeight - innerHeight
  const stops = [[0, 0], ...anchors, [blocks.length, max]]
  const next = stops.findIndex(([i]) => i > at)
  const [a, b] = next > 0 ? [stops[next - 1], stops[next]] : [stops.at(-1), stops.at(-1)]
  const top = anchors.length ? a[1] + (b[1] - a[1]) * ((at - a[0]) / Math.max(1e-6, b[0] - a[0])) : max * ratio
  scrollTo({ top: Math.max(0, Math.min(top, max)), behavior: "instant" })
}

addEventListener("message", (event) => {
  if (event.source !== parent) return
  if (event.data?.type === "show") show(event.data)
  // the pictures arrive after the words, so it is said again when the page grows
  if (event.data?.type === "show" && !window.measured) window.measured = new ResizeObserver(() => tell({ type: "height", height: Math.ceil(document.querySelector(".rinverse-shell").getBoundingClientRect().height) }))
  if (event.data?.type === "show") window.measured.observe(document.querySelector(".rinverse-shell"))
  if (event.data?.type === "follow") follow(event.data)
  if (event.data?.type === "top") scrollTo({ top: 0, behavior: "instant" })
  if (event.data?.type === "theme") document.documentElement.dataset.theme = event.data.theme
})

// links never leave the preview
addEventListener("click", (event) => {
  const link = event.target.closest?.("a[href]")
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute("href")
  if (href.startsWith("#")) document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView()
}, true)

addEventListener("keydown", (event) => {
  const save = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s"
  if (save || event.key === "Escape") {
    event.preventDefault()
    tell({ type: "key", key: save ? "save" : "escape" })
  }
})

new ResizeObserver(() => (anchors = null)).observe(main)
tell({ type: "ready" })
