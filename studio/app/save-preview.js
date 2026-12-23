// Nothing about your solves is saved without this: what would change, then your yes.
import { api, count, el, notice, send } from "./ui.js"
import { prettyDay } from "./parts.js"

/** a question that stays open, with its error in it, until it worked */
export function modal(title, content, { label, run, wide }) {
  return new Promise((resolve) => {
    const error = el("p", { class: "field-error", role: "alert" })
    const yes = label && el("button", { class: "btn solid", type: "submit" }, label)
    const box = el("dialog", { class: wide ? "ask wide" : "ask", "aria-label": title })
    const close = (value) => { box.close(); box.remove(); resolve(value) }
    box.append(el("form", { onsubmit: async (e) => {
      e.preventDefault()
      yes.disabled = true
      error.textContent = ""
      try {
        const value = await run()
        if (value !== undefined) return close(value)
      } catch (problem) {
        error.textContent = problem.message
        if (problem.status === 401) return close(null)
      }
      yes.disabled = false
    } },
      el("h2", { tabindex: "-1" }, title), content, error,
      el("div", { class: "ask-actions" }, el("button", { class: "btn", type: "button", onclick: () => close(null) }, label ? "cancel" : "close"), yes)))
    box.addEventListener("cancel", (e) => { e.preventDefault(); close(null) })
    box.leave = close
    document.body.append(box)
    box.showModal()
    if (!content.querySelector?.("[autofocus]")) box.querySelector("h2").focus()
  })
}

const list = (title, items, kind) => items.length > 0 &&
  el("details", { open: items.length <= 8, class: kind }, el("summary", {}, `${title} · ${items.length}`), el("ul", { class: "changes" }, items.map((i) => el("li", {}, i))))

const TOTALS = [["all", "all solves"], ["competitions", "competitions"], ["practice", "practice"]]

export function previewNode(p) {
  const skipped = p.rows.filter((r) => r.state === "skip").length
  const [mine, published] = [p.files.filter((f) => !f.public), p.files.filter((f) => f.public)]
  // only a number that moves is worth a line. studio also counts the archived solves you keep private
  const kept = p.kept ?? [0, 0]
  const here = (key, values) => (key === "competitions" ? values : [values[0] + kept[0], values[1] + kept[1]])
  const numbers = [...(p.only ? [[p.only.name, p.only.before, p.only.after]] : []), ...TOTALS.map(([key, label]) => [label, ...here(key, p.totals[key])])].filter(([, now, then]) => now !== then)
  const [site, mineToo] = [p.totals.all, kept[0] + kept[1] > 0]
  const says = (kind, items) => items.length > 0 && el("ul", { class: `says ${kind}` }, items.map((m) => el("li", {}, m)))
  return el("div", { class: "save-preview" },
    says("error", p.errors), says("warning", p.warnings), says("info", p.infos),
    numbers.length > 0 && el("table", { class: "totals" },
      el("thead", {}, el("tr", {}, el("th", { scope: "col" }, el("span", { class: "sr" }, "count")), el("th", { scope: "col" }, "now"), el("th", { scope: "col" }, "after saving"))),
      el("tbody", {}, numbers.map(([label, now, then]) =>
        el("tr", {}, el("th", { scope: "row" }, label), el("td", {}, String(now)), el("td", { class: now === then ? "" : "moved" }, String(then)))))),
    !numbers.length && el("p", { class: "hint" }, "the solve totals stay the same."),
    mineToo && el("p", { class: "hint" }, `private archive solves are counted here and not on the website, where all solves ${site[0] === site[1] ? `stay ${site[0]}` : `go from ${site[0]} to ${site[1]}`}.`),
    p.played && el("p", { class: "hint" }, p.played[0] === p.played[1] ? "competitions you took part in: unchanged." : `competitions you took part in: ${p.played[0]} → ${p.played[1]}.`),
    list("added", p.added, "add"),
    list("changed", p.changed.map((c) => (c.before === c.after ? c.after : `${c.before}  →  ${c.after}`))),
    list("removed", p.removed, "del"),
    skipped > 0 && el("p", { class: "soft" }, `${count(skipped, "duplicate")} skipped.`),
    !p.only && p.platforms?.length > 0 && list("per platform", p.platforms.map((x) => `${x.name}: ${x.before} → ${x.after}${x.public ? "" : " (private: not on the website)"}`)),
    list("write-up links", p.links),
    p.days.length > 0
      ? list(`calendar${p.newDays ? `, ${count(p.newDays, "new active day")}` : ""}`, p.days.map((d) => `${prettyDay(d.day)}: ${d.before} → ${d.after}`))
      : numbers.length > 0 && !p.keptDays?.length && el("p", { class: "hint" }, "the calendar stays the same."),
    p.keptDays?.length > 0 && list("your studio calendar, not the website", [...Map.groupBy(p.keptDays, (day) => day)].map(([day, solves]) => `${prettyDay(day)}: ${count(solves.length, "private solve")} more`)),
    mine.length > 0 && el("p", { class: "where" }, el("b", {}, "stays on this computer"), " ", mine.map((f) => f.path).join(", ")),
    el("p", { class: "where" }, el("b", {}, "on the website"), " ",
      published.length ? `only after you commit and push: ${published.map((f) => f.path).join(", ")}` : "nothing changes."))
}

/** shows what `op` would do, saves it on your yes. resolves to the result, or null. throws a 409 when the list moved on, also after you closed it */
export async function review(op, base, title, label = "save", where = "competitions", more = {}) {
  const planned = await send(`/api/${where}/plan`, { op, base })
  const { errors } = planned.preview
  let stale
  const done = await modal(title, previewNode(planned.preview), {
    wide: true,
    label: errors.length || planned.empty ? undefined : label,
    run: () => send(`/api/${where}/save`, { op, base, token: planned.token, confirm: true, ...more }).catch((error) => {
      if (error.status === 409) stale = error
      throw error
    }),
  })
  if (!done && stale) throw stale
  return done && { ...done, where }
}

/** says it is saved, with the way back */
export function savedNotice(text, { undo, change, where = "competitions" }, after) {
  notice(text)
  if (!undo && !change) return
  document.querySelector("#main .notice")?.append(" ", el("button", { class: "back", type: "button", onclick: async () => {
    try {
      if (change ? await takeBack(change) : await review({ type: "restore", ...(typeof undo === "string" ? { version: undo } : { files: undo }) }, (await api(`/api/${where}`)).base, "go back to before this change?", "undo it", where)) {
        await after()
        notice("undone.")
      }
    } catch (error) {
      notice(error.message, true)
    }
  } }, "undo"))
}

/** a save that touched drafts, or moved a solve: all of it goes back, or nothing does and you are told why */
export const takeBack = (id) => review({ type: "undo", id }, "", "take this change back?", "undo it", "undo")
