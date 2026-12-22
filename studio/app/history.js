// Earlier versions of one write-up.
import { compare } from "./diff.js"
import { articleFrame } from "./parts.js"
import { act, api, confirmation, el, $, go, notice, send, when } from "./ui.js"

const KINDS = { autosave: "autosave", manual: "saved by you", restore: "before a restore", publish: "before publishing", conflict: "before a conflict" }

export async function historyPage(id) {
  const query = `id=${encodeURIComponent(id)}`
  const [doc, { versions }] = await Promise.all([api(`/api/writeups/doc?${query}`), api(`/api/history?${query}`)])
  if (location.hash !== `#/history/${id}`) return
  const view = el("div", { class: "version-view" }, el("p", { class: "empty" }, versions.length ? "pick a version to look at." : "no earlier versions yet. studio keeps one as you write."))
  let tab = "compare"

  async function open(entry, button) {
    list.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)))
    const version = await api(`/api/history/version?${query}&v=${encodeURIComponent(entry.version)}`)
    const body = el("div")
    const tabs = ["compare", "preview"].map((name) => el("button", { class: "tool", type: "button", onclick: () => show(name) }, name === "compare" ? "compare with now" : "preview"))
    function show(name) {
      tab = name
      tabs.forEach((t, i) => t.setAttribute("aria-pressed", String(["compare", "preview"][i] === name)))
      body.replaceChildren(name === "compare"
        ? compare(version, version.current, ["this version", "now"])
        : articleFrame(id, version, doc.group.name, doc.status === "draft"))
    }
    view.replaceChildren(
      el("div", { class: "bar" }, el("span", {}, el("b", {}, when(entry.at)), " ", el("span", { class: "faint" }, `· ${KINDS[entry.kind] ?? entry.kind} · ${entry.where}`)),
        el("button", { class: "btn lav", type: "button", onclick: async (e) => {
          const sure = await confirmation("restore this version?", doc.status === "published"
            ? "it goes into your working copy; the published file is not touched. what you have now stays in the history."
            : "it replaces the draft. what you have now stays in the history.", "restore")
          if (!sure) return
          act(e.target, "restoring…", async () => {
          const { hash } = await api(`/api/writeups/version?${query}`)
          await send("/api/history/restore", { id, version: entry.version, hash, confirm: true })
          await historyPage(id)
          notice("restored. the version you replaced is at the top of the list.")
          })
        } }, "restore this version")),
      el("div", { class: "tool-group" }, tabs),
      body,
    )
    show(tab)
  }

  const list = el("ol", { class: "versions" }, versions.map((entry) => {
    const button = el("button", { type: "button", "aria-pressed": "false", onclick: () => open(entry, button).catch((e) => notice(e.message, true)) },
      el("span", {}, when(entry.at)), el("span", { class: "faint" }, `${KINDS[entry.kind] ?? entry.kind} · ${entry.words} words`))
    return el("li", {}, button)
  }))

  $("#main").replaceChildren(el("div", { class: "page" },
    el("header", {}, el("button", { class: "back", type: "button", onclick: () => go(`#/edit/${id}`) }, "← editor"), el("h1", {}, "history"),
      el("p", { class: "soft" }, `${doc.title} · nothing here is deleted automatically.`)),
    el("div", { class: "actions" }, el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "saving…", async () => {
      await send("/api/history/save", { id })
      await historyPage(id)
      notice("kept the current version.")
    }) }, "keep a version of now")),
    el("div", { class: "history" }, list, view),
  ))
  list.querySelector("button")?.click()
}
