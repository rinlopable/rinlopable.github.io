// Everything about to happen, before it happens.
import { askToPublish, building, showJob } from "./autopublish.js"
import { compare } from "./diff.js"
import { articleFrame, dateInput, ogCard, prettyDay } from "./parts.js"
import { act, api, confirmation, count, el, $, go, notice, remember, send } from "./ui.js"
import { prefs } from "./prefs.js"

const WORDS = {
  publish: { title: "review & publish", button: "publish", ask: "publish this article?", done: "ready to deploy! ^^" },
  update: { title: "review changes", button: "apply changes", ask: "apply these changes to the published article?", done: "ready to deploy! ^^" },
  unpublish: { title: "unpublish", button: "unpublish", ask: "take this article off the website?", done: "unpublished here. ready to deploy." },
}
export const LEVELS = [["error", "fix before publishing"], ["warning", "worth a look, your call"], ["info", "good to know"]]

const message = (title, ...nodes) =>
  $("#main").replaceChildren(el("div", { class: "page narrow" }, el("header", {}, el("h1", {}, title)), ...nodes))

/** says what happened, that things are as they were, why, and only then the log */
export function failurePage(result, back, extra = null) {
  const undone = result.skipped.length === 0
  message("it did not build",
    el("p", { class: "soft" }, "the website could not be built with these changes, so studio did not keep them."),
    el("section", { class: `outcome ${undone ? "ok" : "check"}` },
      el("h2", {}, undone ? "everything was put back" : "almost everything was put back"),
      undone
        ? el("p", {}, "your article, its images and the public data are exactly as they were before.")
        : [el("p", {}, "these files were edited while the site was building, so studio left them alone. look at them yourself:"),
            el("ul", { class: "files" }, result.skipped.map((path) => el("li", {}, path)))]),
    el("section", {}, el("h2", {}, "why"), el("p", { class: "cause" }, result.cause ?? "studio could not tell from the log. the details below may help.")),
    el("div", { class: "actions" }, back, extra),
    el("details", { class: "log" }, el("summary", {}, "technical details"),
      el("p", { class: "hint" }, "the end of the build log. folders on your computer are shortened and values that look secret are hidden."),
      el("pre", { tabindex: "0" }, result.log || "the build printed nothing.")))
  $("#main h1").tabIndex = -1
  $("#main h1").focus()
}

export async function interruptedPublish(after) {
  const { pending, running } = await api("/api/publish/pending")
  if (!pending || running) return null
  const fix = (direction) => (e) => act(e.target, "working…", async () => {
    const result = await send("/api/publish/recover", { direction })
    if (!result.ok) return failurePage(result, el("button", { class: "btn lav", type: "button", onclick: () => go("#/writeups") }, "back to writeups"))
    await after()
    notice(result.skipped.length ? `done, but left alone because they were edited since: ${result.skipped.join(", ")}` : "done. everything is consistent again.")
  })
  return el("div", { class: "banner", role: "alert" },
    el("span", { class: "grow" }, pending.ids ? `publishing ${count(pending.ids.length, "write-up")} together was interrupted. finishing or undoing covers all of them.` : `publishing “${pending.id}” was interrupted.`),
    el("button", { class: "btn", type: "button", onclick: fix("finish") }, "finish it"),
    el("button", { class: "btn", type: "button", onclick: fix("undo") }, "undo it"))
}

export const NUMBERS = { practice: "practice solves", competition: "competition solves", activity: "calendar activity" }

/** the short answer, before the details */
function outcome(review, action, direct) {
  const kind = action === "unpublish" ? "leaves the website. your text becomes a private draft again, nothing is deleted."
    : action === "update" ? "an update of an article that is already published."
    : review.isNew ? "a new article." : "published again, with its earlier date."
  const moved = (review.effects ?? []).filter((e) => e.from !== e.to)
  const same = (review.effects ?? []).filter((e) => e.from === e.to)
  const numbers = !review.effects ? "studio could not count them just now."
    : [...moved.map((e) => `${NUMBERS[e.key]} ${e.from} → ${e.to}`), same.length && `${same.map((e) => NUMBERS[e.key]).join(", ")} unchanged`].filter(Boolean).join(" · ")
  const line = (name, value) => el("tr", {}, el("th", { scope: "row" }, name), el("td", {}, value))
  return el("table", { class: "summary outcome-lines" }, el("tbody", {},
    line("this is", kind),
    review.archive && line("classification", "ctf archive: practice, never a competition you played."),
    line("your numbers", numbers),
    line("then", direct ? "studio can commit and push it for you, after showing what goes out. or keep it here and do that yourself."
      : action === "unpublish" ? "commit and push. the page goes away when the new build is live." : "commit and push. the publishing page shows the commands.")))
}

export async function reviewPage(id, unpublish) {
  const here = () => location.hash === `#/${unpublish ? "unpublish" : "review"}/${id}`
  const broken = await interruptedPublish(() => reviewPage(id, unpublish))
  if (broken) return message("publishing", broken)
  const doc = await api(`/api/writeups/doc?id=${encodeURIComponent(id)}`)
  const action = unpublish ? "unpublish" : doc.status === "published" ? "update" : "publish"
  const words = WORDS[action]
  const form = { id, action, slug: id.split("/")[1], date: "", markUpdated: false, solve: undefined }
  const card = ogCard()
  const back = el("button", { class: "back", type: "button", onclick: () => go(`#/edit/${id}`) }, "← editor")

  const slugField = () => action === "update" && el("div", { class: "field" }, el("label", { for: "r-slug" }, "slug (changing it changes the address)"),
    el("input", { id: "r-slug", value: form.slug, onchange: (e) => { form.slug = e.target.value.trim(); load() } }))

  let turn = 0
  async function load() {
    const mine = ++turn
    let result
    try {
      result = await send("/api/publish/plan", form)
    } catch (error) {
      if (mine === turn && here()) message(words.title, back, el("p", { class: "banner" }, error.message), slugField())
      return
    }
    if (mine === turn && here()) draw(result)
  }

  const ticked = new Set()
  // offered only once it is set up and tested; otherwise the page is as it was
  const auto = await api("/api/auto")
  const direct = auto.config && auto.tested
  function draw({ review, token }) {
    const errors = review.checks.filter((c) => c.level === "error")
    const warnings = review.checks.filter((c) => c.level === "warning")
    const unticked = () => errors.length > 0 || points.some((p) => !p.checked)
    const ready = () => {
      button.disabled = !agree.checked || unticked()
      // its own question is the confirmation; your checklist still counts
      if (send_) send_.disabled = unticked()
    }
    const agree = el("input", { type: "checkbox", onchange: () => ready() })
    // your own points, from settings. what you ticked stays while you change something else here
    const mine = action === "unpublish" ? [] : prefs.privacy.checklist
    const points = mine.map((text) => el("input", { type: "checkbox", checked: ticked.has(text), disabled: errors.length > 0, onchange: (e) => { ticked[e.target.checked ? "add" : "delete"](text); ready() } }))
    const button = el("button", { class: "btn solid", type: "button", disabled: true, onclick: async (e) => { if (await sure()) act(e.target, "writing and building the site…", () => run(review, token)) } }, direct ? "only prepare the files" : words.button)
    const send_ = direct && el("button", { class: "btn solid", type: "button", id: "to-website", disabled: errors.length > 0 || points.some((p) => !p.checked), onclick: (e) => act(e.target, "checking…", () => publishOut(review)) }, action === "unpublish" ? "unpublish from the website" : "publish to the website")
    if (send_) button.classList.remove("solid")

    const row = (name, value) => value !== undefined && value !== "" && value !== null && el("tr", {}, el("th", { scope: "row" }, name), el("td", {}, value))
    const solvePicker = () => el("fieldset", { class: "solve-pick" },
      el("legend", {}, "which recorded solve is this about?"),
      [...review.choices.map((s) => [s.uid, `${s.name} · ${s.category}`, `${s.event}${s.day ? ` · solved ${prettyDay(s.day)}` : ""}`]),
        ["none", "none of these", "it is not recorded yet. add it later with bun run activity:ctfd, or it may be counted as one of the others"]]
        .map(([value, label, hint]) => el("label", {},
          el("input", { type: "radio", name: "solve", value, checked: review.chosen === value, onchange: () => { form.solve = value; load() } }),
          el("span", {}, label, el("small", {}, hint)))),
      el("p", { class: "hint" }, "studio does not guess, even when the names match."))
    const date = dateInput(review.date, (iso) => { form.date = iso; load() }, { id: "r-date" })
    const solve = review.solve && `${review.solve.name} · ${review.solve.category} · ${review.solve.event}${review.solve.day ? ` · ${prettyDay(review.solve.day)}` : ""}`
    const summary = el("table", { class: "summary" }, el("tbody", {},
      row("title", review.title),
      row("event", review.group),
      row("category", review.category),
      row("address", el("span", { class: "path" }, review.url)),
      row("old address", review.oldUrl && el("span", { class: "path" }, review.oldUrl)),
      action !== "unpublish" && row("publication date", el("div", {}, date.input, date.note)),
      row("solved", review.solved ? prettyDay(review.solved) : "not set"),
      row("written", review.written ? prettyDay(review.written) : "not set"),
      row("tags", review.tags.join(", ")),
      row("difficulty", review.difficulty),
      row("points", review.points),
      row("challenge by", review.challengeAuthor),
      row("reading time", `${review.minutes} min`),
      row("competition solve", review.choices.length ? solvePicker() : solve || "not linked"),
    ))

    const checks = LEVELS.map(([level, label]) => {
      const list = review.checks.filter((c) => c.level === level)
      return list.length > 0 && el("section", { class: `checks ${level}` }, el("h2", {}, label, el("small", {}, String(list.length))), el("ul", {}, list.map((c) => el("li", {}, c.line
        ? [el("button", { class: "line", type: "button", title: `show line ${c.line} in the editor`, onclick: () => { remember.set("studio-jump", { id, line: c.line }); go(`#/edit/${id}`) } }, `line ${c.line}`), el("span", { class: "grow" }, c.message)]
        : el("span", { class: "grow" }, c.message)))))
    })

    const files = (open, label) => {
      const list = review.files.filter((f) => f.public === open)
      return list.length > 0 && el("section", {}, el("h2", {}, label, el("small", {}, String(list.length))),
        el("ul", { class: "files" }, list.map((f) => el("li", {}, el("span", { class: "pill" }, f.change === "add" ? "new" : f.change), " ", f.path))))
    }

    $("#main").replaceChildren(el("div", { class: "page" },
      el("header", {}, back, el("h1", {}, words.title),
        el("p", { class: "soft" }, direct ? "nothing has changed yet." : "nothing has changed yet. this prepares files on your computer; the website changes only after you commit and push.")),
      outcome(review, action, direct),
      el("div", { class: "columns" },
        el("div", { class: "stack" },
          summary,
          slugField(),
          action === "update" && el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: form.markUpdated, onchange: (e) => { form.markUpdated = e.target.checked; load() } }), "show an “updated” date on the article"),
          checks,
          !review.checks.length && el("p", { class: "empty" }, "nothing to flag ^^"),
          files(true, action === "unpublish" ? "leaves or changes on the website" : "becomes public, or changes publicly"),
          files(false, "stays private"),
          action === "unpublish" && el("p", { class: "banner" }, "this takes it out of the site, its lists, rss, sitemap and card. it cannot remove what is already in git history or saved by others.")),
        el("div", { class: "stack" },
          action !== "unpublish" && el("section", {}, el("h2", {}, "social card"), card.node),
          review.before && el("section", {}, el("h2", {}, "what changes"), compare(review.before, review.article, ["published", "new"])),
          el("section", {}, el("h2", {}, "article"), articleFrame(id, review.article, review.group, false)))),
      el("div", { class: "publish-bar" },
        mine.length > 0 && el("div", { class: "checklist", role: "group", "aria-label": "your checklist" }, mine.map((text, i) => el("label", { class: "confirm" }, points[i], text))),
        el("label", { class: "confirm" }, agree, errors.length ? `${count(errors.length, "error")} to fix first` : warnings.length ? `i read the ${count(warnings.length, "warning")} and want to go on` : "i checked this"),
        el("span", { class: "grow" }),
        button,
        send_),
    ))
    if (errors.length) agree.disabled = true
    if (action !== "unpublish") card.update({ title: review.title, category: review.category, event: review.group })
  }

  const sure = () => confirmation(words.ask, "a backup is made first, then the site is built to make sure nothing breaks. if it does, everything is put back.", words.button)

  async function publishOut(review) {
    const asked = { ...form, date: review.date }
    const plan = await send("/api/auto/plan", asked)
    if (!(await askToPublish(plan, words.ask))) return
    notice("writing and building the site. you can leave this page and keep writing other drafts.")
    const result = await building("publishing: building", send("/api/auto/start", { ...asked, token: plan.token, confirm: true }))
    if (!result.ok) {
      if (!here()) return notice("it did not build, so nothing was sent. review it again to see why.", true)
      return failurePage(result,
        el("button", { class: "btn lav", type: "button", onclick: () => go(`#/edit/${id}`) }, "back to the editor"),
        el("button", { class: "btn", type: "button", onclick: () => reviewPage(id, unpublish) }, "review again"))
    }
    remember.drop(`studio-unsaved:${id}`)
    remember.set("studio-last", review.next)
    if (here()) await showJob(action === "unpublish" ? "taking it down" : "on its way")
  }

  async function run(review, token) {
    const result = await building("publishing: building", send("/api/publish/run", { ...form, date: review.date, token, confirm: true }))
    if (!result.ok) {
      if (!here()) return notice("it did not build, so nothing was kept. review it again to see why.", true)
      return failurePage(result,
        el("button", { class: "btn lav", type: "button", onclick: () => go(`#/edit/${id}`) }, "back to the editor"),
        el("button", { class: "btn", type: "button", onclick: () => reviewPage(id, unpublish) }, "review again"))
    }
    const next = review.next
    remember.drop(`studio-unsaved:${id}`)
    remember.set("studio-last", next)
    if (!here()) return notice("your files are ready. commit and push from the publishing page.")
    message(words.done,
      el("p", { class: "soft" }, "your files are ready and the site builds. it is not live yet: review the changes, then commit and push them yourself."),
      el("section", {}, el("h2", {}, "files changed"), el("ul", { class: "files" }, review.files.map((f) => el("li", {}, el("span", { class: "pill" }, f.change === "add" ? "new" : f.change), " ", f.path)))),
      el("div", { class: "actions" },
        el("button", { class: "btn solid", type: "button", id: "to-publishing", onclick: () => go("#/publishing") }, "commit and push…"),
        el("button", { class: "btn lav", type: "button", onclick: () => go(`#/edit/${next}`) }, "open the article"),
        el("button", { class: "btn", type: "button", onclick: () => go("#/writeups") }, "all write-ups")))
  }

  await load()
}
