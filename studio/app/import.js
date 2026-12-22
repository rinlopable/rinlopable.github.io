// The import center: choosing a document, reading it, and coming back to one you started.
import { act, ago, api, confirmation, count, el, $, go, notice, send, sendFile, section, size, when } from "./ui.js"
import { openDesk } from "./desk.js"

const TYPES = { pdf: "pdf", docx: "word document" }
const MAX = 100 * 1024 * 1024

export const discardImport = async (id, name, after) => {
  if (!(await confirmation("discard this import?", `your choices and edits for “${name}”, and studio's copies of its pages and pictures, are deleted. the document itself and drafts you already made stay.`, "discard"))) return false
  await send("/api/import/discard", { id, confirm: true })
  await after?.()
  return true
}

/** nothing that is dropped beside the box may open in this tab and close studio */
for (const type of ["dragover", "drop"]) {
  addEventListener(type, (e) => {
    if (location.hash.startsWith("#/import") && e.dataTransfer?.types.includes("Files")) e.preventDefault()
  })
}

/** a box that takes one file, by dropping or choosing it */
export function dropBox(accept, take, ...content) {
  const input = el("input", { type: "file", accept, hidden: true, onchange: (e) => {
    const [file] = e.target.files
    e.target.value = ""
    if (file) take(file)
  } })
  let depth = 0
  const over = (on) => box.classList.toggle("over", on)
  const box = el("div", {
    class: "drop",
    ondragenter: (e) => { if (e.dataTransfer.types.includes("Files")) { depth++; over(true) } },
    ondragleave: () => { depth = Math.max(0, depth - 1); if (!depth) over(false) },
    ondrop: (e) => {
      e.preventDefault()
      depth = 0
      over(false)
      const files = [...e.dataTransfer.files]
      if (files.length > 1) return notice("one document at a time, please.", true)
      if (files[0]) take(files[0])
    },
  }, content.flat(), el("button", { class: "btn solid", type: "button", onclick: () => input.click() }, "choose a file"), input)
  return box
}

function refusal(file) {
  if (/\.doc$/i.test(file.name)) return "this is an old .doc file. open it in word, save it as .docx, and import that."
  if (!/\.(pdf|docx)$/i.test(file.name)) return `studio can read .pdf and .docx files, and “${file.name}” is neither.`
  if (file.size > MAX) return "this file is larger than 100 MB."
  if (!file.size) return "this file is empty."
}

function setupBox(status, again) {
  const text = {
    missing: "studio reads documents with a separate converter, and it is not on this computer yet.",
    incomplete: "the converter is here, but its setup is not finished.",
    broken: "the converter is here, but it does not answer the way studio expects.",
  }[status.reason]
  const place = { environment: "from STUDIO_IMPORTER_DIR", settings: "from importerDir in .studio/settings.json", default: "the usual place" }[status.from]
  return el("div", { class: "setup", role: "status" },
    el("h2", {}, "the converter is not ready"),
    el("p", {}, text),
    el("p", { class: "path" }, status.dir),
    el("p", { class: "hint" }, `${place}. ${status.message}.`),
    el("ol", {},
      status.reason === "missing" && el("li", {}, "put your converter folder there, for example from its backup zip. it is private and not part of this repository."),
      el("li", {}, "open a terminal in that folder and run ", el("code", {}, "python manage.py setup")),
      el("li", {}, "come back here and press “look again”."),
      status.reason === "missing" && el("li", {}, "is it somewhere else? set ", el("code", {}, '"importerDir"'), " in .studio/settings.json, or STUDIO_IMPORTER_DIR.")),
    el("button", { class: "btn lav", type: "button", onclick: (e) => act(e.target, "looking…", again) }, "look again"),
    el("p", { class: "hint" }, "everything else in studio works without it."))
}

const interrupted = (pending) =>
  el("div", { class: "banner", role: "alert" },
    el("span", { class: "grow" }, `studio was stopped while it made ${count(pending.drafts.length, "draft")}${pending.solves ? ` and recorded ${count(pending.solves, "solve")}` : ""} from “${pending.name}”.`),
    [["finish", "finish it"], ["undo", "undo it"]].map(([direction, label]) =>
      el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "working…", async () => {
        const { drafts, left, undone, solves } = await send("/api/import/recover", { direction })
        await importPage()
        notice([undone && direction === "finish" ? "your solve list was changed in the meantime, so everything was put back instead. your import is still here." : direction === "finish" ? `done: ${count(drafts.length, "draft")} made${solves ? ` and ${count(solves, "solve")} recorded` : ""}.` : "undone. your import is still here.", left.length && `changed since, so left alone: ${left.join(", ")}`].filter(Boolean).join(" "))
      }) }, label)))

let cat
export async function importPage(makeCat) {
  cat = makeCat ?? cat
  const { imports, pending, keepDays } = await api("/api/import")
  if (location.hash !== "#/import") return
  const top = el("div", { class: "drop-place" }, el("div", { class: "drop waiting" }, el("p", { class: "soft" }, "looking for the converter…")))

  async function take(file) {
    const problem = refusal(file)
    if (problem) return notice(problem, true)
    top.replaceChildren(el("div", { class: "drop waiting", role: "status" }, el("p", {}, file.name), el("p", { class: "soft" }, `opening ${size(file.size)}…`)))
    try {
      go(`#/import/${(await sendFile("/api/import/file", file)).id}`)
    } catch (error) {
      await look()
      notice(error.message, true)
    }
  }
  async function look() {
    const status = await api("/api/import/converter")
    top.replaceChildren(status.ready
      ? dropBox(".pdf,.docx", take, el("p", { class: "drop-title" }, "drop an old writeup here"), el("p", { class: "soft" }, "a .pdf or .docx, up to 100 MB and 300 pages"))
      : setupBox(status, look))
  }

  const row = (s) => {
    const state = { ready: s.chosen ? `${count(s.chosen, "section")} chosen` : "nothing chosen yet", reading: "being read", failed: "could not be read", stopped: "stopped" }[s.phase]
    return el("li", {},
      el("a", { class: "grow title", href: `#/import/${s.id}` }, s.name, " ", el("span", { class: "faint" }, `· ${state}`)),
      el("span", { class: "meta", title: when(s.touched) }, ago(s.touched)),
      el("button", { class: "btn", type: "button", onclick: () => go(`#/import/${s.id}`) }, s.phase === "ready" ? "resume" : "open"),
      el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", () => discardImport(s.id, s.name, () => importPage())) }, "discard"))
  }

  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", { class: "hero" },
      el("div", {}, el("h1", {}, "import center"), el("p", { class: "soft" }, "bring an old writeup home. you pick the parts that are yours, and they become private drafts.")),
      cat?.()),
    pending && interrupted(pending),
    top,
    el("div", { class: "columns" },
      section("not finished yet", imports.length, imports.length ? el("ul", {}, imports.map(row)) : el("p", { class: "empty" }, "nothing waiting. a clean desk ^^")),
      section("good to know", undefined, el("ul", { class: "plain" },
        el("li", {}, "everything is read on this computer. nothing is uploaded."),
        el("li", {}, "nothing is chosen for you, and nothing is published."),
        el("li", {}, "scans cannot be read: there has to be real text."),
        el("li", {}, `an unfinished import waits in .studio/import, which git ignores. copies of the document go after ${keepDays} days without use, your choices and edits stay until you finish or discard it.`))))))
  await look().catch((error) => notice(error.message, true))
}

const STEPS = {
  opening: () => "opening the document…",
  pages: ({ done, total }) => `reading page ${Math.min(done + 1, total)} of ${total}…`,
  pictures: () => "pictures are out. reading the text…",
  text: () => "text is read. finding the sections…",
  markdown: () => "almost there…",
}

/** progress until it is read, then the desk. `opened` hands the desk to the shell once it exists */
export async function openImport(id, opened) {
  const here = `#/import/${id}`
  const ask = () => api(`/api/import/progress?id=${id}`)
  let now = await ask()
  if (now.phase === "ready") return openDesk(id)

  const box = el("div", { class: "page narrow" })
  $("#main").replaceChildren(box)
  const line = el("p", { role: "status" })
  const bar = el("progress", { "aria-label": "reading the document" })
  const facts = el("p", { class: "soft" })

  function tell() {
    facts.textContent = [TYPES[now.kind], size(now.size), now.step === "pages" && count(now.total, "page")].filter(Boolean).join(" · ")
    line.textContent = (STEPS[now.step] ?? STEPS.opening)(now)
    // only pages can be counted; everything else just shows that it is busy
    if (now.step === "pages" && now.total > 1) Object.assign(bar, { max: now.total, value: now.done })
    else bar.removeAttribute("value")
  }

  function draw() {
    tell()
    const head = el("header", {}, el("button", { class: "back", type: "button", onclick: () => go("#/import") }, "← import center"), el("h1", { class: "file-name" }, now.name), facts)
    const discard = el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "", async () => {
      await send("/api/import/discard", { id, confirm: true })
      go("#/import")
    }) }, "discard")
    if (now.phase === "reading") {
      return box.replaceChildren(head, el("div", { class: "reading" }, line, bar, el("div", { class: "actions" },
        el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "stopping…", () => send("/api/import/cancel", { id })) }, "cancel"))))
    }
    box.replaceChildren(head, el("div", { class: "banner", role: "alert" }, el("span", { class: "grow" }, now.phase === "stopped" ? "reading was stopped. nothing was imported." : `this did not work: ${now.error}`)),
      el("div", { class: "actions" },
        now.canRetry && el("button", { class: "btn solid", type: "button", onclick: (e) => act(e.target, "", async () => {
          await send("/api/import/retry", { id })
          now = await ask()
          watch()
        }) }, "try again"),
        el("button", { class: "btn", type: "button", onclick: () => go("#/import") }, "choose another file"),
        discard))
  }

  async function watch() {
    draw()
    let phase = now.phase
    while (phase === "reading") {
      await new Promise((r) => setTimeout(r, 300))
      if (location.hash !== here || !box.isConnected) return
      try {
        now = await ask()
      } catch (error) {
        if (error.status === 401) return
        line.textContent = error.message
        continue
      }
      if (now.phase === "ready") return opened(await openDesk(id))
      if (now.phase !== phase) draw()
      else tell()
      phase = now.phase
    }
  }
  watch()
  return null
}
