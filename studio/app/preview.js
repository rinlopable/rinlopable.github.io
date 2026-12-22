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

function show({ html, images, theme }) {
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
  scrollTo({ top: y, behavior: "instant" })
}

/** follow the editor: the same heading, and the same way towards the next one */
function follow({ headings, index, fraction, ratio }) {
  const tops = [...main.querySelectorAll("prose-content :is(h1,h2,h3,h4,h5,h6):not(.footnotes *)")].map(
    (h) => h.getBoundingClientRect().top + scrollY - 16,
  )
  const max = document.documentElement.scrollHeight - innerHeight
  const stops = [0, ...tops, max]
  const top = tops.length === headings ? stops[index] + (stops[index + 1] - stops[index]) * fraction : max * ratio
  scrollTo({ top: Math.max(0, Math.min(top, max)), behavior: "instant" })
}

addEventListener("message", (event) => {
  if (event.source !== parent) return
  if (event.data?.type === "show") show(event.data)
  if (event.data?.type === "follow") follow(event.data)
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

tell({ type: "ready" })
