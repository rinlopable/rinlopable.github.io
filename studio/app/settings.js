// Settings: what you choose is looked at by the server, saved once you say so, and can be undone.
import { act, ago, api, confirmation, count, el, $, guard, inWindow, mark, newLink, notice, remember, rows, section, send, size, when } from "./ui.js"
import { CATEGORIES } from "../../src/lib/categories.ts"
import { isTimeZone, zoneLabel } from "../../src/lib/time.ts"
import { DEFAULTS, sameValue } from "../services/settings/preferences.ts"
import { googleSettings, loadGoogle } from "./google.js"
import { prettyDay } from "./parts.js"
import { METHODS } from "./practice.js"
import { known, prefs, take } from "./prefs.js"
import { modal, review, savedNotice } from "./save-preview.js"

const TABS = [["general", "general"], ["connections", "connections"], ["editor", "editor & media"], ["privacy", "privacy"], ["backup", "backup & recovery"], ["about", "about"]]
const routeOf = (tab) => (tab === "general" ? "#/settings" : `#/settings/${tab}`)
const here = () => TABS.find(([id]) => routeOf(id) === location.hash)?.[0] ?? "general"

/* ---- one choice per line ---- */

let nth = 0
/** `input` gets the id its label points to */
function line(label, hint, input, { wide, check } = {}) {
  const id = `set-${++nth}`
  input.id ||= id
  if (hint) input.setAttribute("aria-describedby", `${id}-hint`)
  return el("div", { class: `set${wide ? " wide" : ""}${check ? " check" : ""}` },
    el("div", { class: "about" }, el("label", { for: input.id }, label), hint && el("p", { class: "hint", id: `${id}-hint` }, hint)),
    el("div", { class: "value" }, input))
}
const select = (options, value, onchange) => el("select", { onchange: (e) => onchange(e.target.value) }, options.map(([v, name]) => el("option", { value: v, selected: v === value }, name)))

/** a section you change freely and save once. nothing counts before that */
function form(id, build) {
  const values = { ...structuredClone(prefs[id]), ...drafts[id] }
  const lines = {}
  const changed = () => Object.keys(values).filter((key) => !sameValue(values[key], prefs[id][key]))
  const text = el("span", { class: "state-text", role: "status" })
  const save = el("button", { class: "btn solid", type: "submit" }, "save")
  const discard = el("button", { class: "btn", type: "button", onclick: () => redraw(id) }, "discard")
  const isDefault = () => Object.keys(values).every((key) => sameValue(prefs[id][key], DEFAULTS[id][key]))
  const reset = el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", async () => {
    if (changed().length && !(await confirmation("back to the defaults?", "what you have not saved here is dropped too. you can undo it right after.", "use the defaults"))) return
    await stored("reset", { section: id }, "back to the defaults.")
  }) }, "use the defaults")
  const bar = el("div", { class: "save-bar" }, save, discard, text, el("span", { class: "grow" }), reset)
  const update = () => {
    const now = changed()
    for (const [key, node] of Object.entries(lines)) node.toggleAttribute("data-changed", now.includes(key))
    bar.toggleAttribute("data-dirty", now.length > 0)
    save.disabled = discard.disabled = !now.length
    reset.hidden = isDefault()
    text.textContent = now.length ? `${count(now.length, "unsaved change")}` : "everything is saved"
  }
  const set = (key) => (value) => { values[key] = value; update() }
  const tools = {
    values, set,
    pick: (key, label, hint, options) => (lines[key] = line(label, hint, select(options, String(values[key]), (v) => set(key)(typeof DEFAULTS[id][key] === "number" ? Number(v) : v)))),
    check: (key, label, hint) => (lines[key] = line(label, hint, el("input", { type: "checkbox", checked: values[key], onchange: (e) => set(key)(e.target.checked) }), { check: true })),
    number: (key, label, hint, props, after) => (lines[key] = line(label, hint, el("input", { type: "number", required: true, value: String(values[key]), ...props, oninput: (e) => { if (e.target.value !== "") { set(key)(Number(e.target.value)); after?.() } } }))),
    own: (key, label, hint, input) => (lines[key] = line(label, hint, input, { wide: true })),
  }
  const node = el("form", { onsubmit: (e) => {
    e.preventDefault()
    act(save, "", async () => {
      const now = changed()
      try {
        await stored("prefs", { section: id, values: Object.fromEntries(now.map((key) => [key, values[key]])) }, "saved.")
      } catch (error) {
        if (error.status !== 409) throw error
        // yours stay in the form, everything else becomes what is saved now
        await redraw()
        notice("settings were changed in another tab or program. what you changed is still here: look once more, then save.", true)
      }
    }).then(() => save.isConnected && update())
  } }, build(tools), bar)
  unsaved.set(id, () => Object.fromEntries(changed().map((key) => [key, values[key]])))
  update()
  return node
}
/** what you changed and did not save, per section. it stays when the page is drawn again because of something else */
const unsaved = new Map()
let drafts = {}
function keep(except) {
  for (const [id, changes] of unsaved) if (id !== except && Object.keys(changes()).length) drafts[id] = changes()
  unsaved.clear()
}

async function stored(path, body, said) {
  const done = await send(`/api/settings/${path}`, { ...body, hash: known.hash })
  await redraw(body.section)
  notice(said)
  if (done.undo === undefined || path === "undo") return
  $("#main .notice")?.append(" ", el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", () => stored("undo", { version: done.undo }, "undone.")) }, "undo"))
}

/* ---- general ---- */

const OFTEN = ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC"]
const zones = (value) => {
  const all = [...new Set([...Intl.supportedValuesOf("timeZone"), value].filter((z) => isTimeZone(z) && !OFTEN.includes(z)))].sort()
  const option = (z) => el("option", { value: z, selected: z === value }, z.replaceAll("_", " ") + (OFTEN.includes(z) && z !== "UTC" ? ` (${zoneLabel(z)})` : ""))
  return [el("optgroup", { label: "often used" }, OFTEN.map(option)), el("optgroup", { label: "all" }, all.map(option))]
}

function general(data) {
  const root = document.documentElement
  const browser = (key, name) => (value) => {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
    root.dataset[name] = value
  }
  let theme
  $("#theme").onclick = () => theme?.isConnected && (theme.value = root.dataset.theme)
  const zone = el("select", { "aria-label": "time zone solves are counted in" }, zones(data.site.zone))
  const change = el("button", { class: "btn", type: "button", disabled: true, onclick: () => act(change, "", async () => {
    const done = await review({ type: "zone", zone: zone.value }, data.base, "count new solves in another time zone?", "change it", "settings")
    if (!done) return
    await refresh()
    savedNotice(`new solves are counted in ${known.site.zone} now.`, done, refresh)
  }) }, "see what changes")
  zone.addEventListener("change", () => (change.disabled = zone.value === data.site.zone && !data.site.problem))
  if (data.site.problem) change.disabled = false
  return [
    section("this browser", "right away",
      line("theme", "the button in the sidebar changes it too.", theme = select([["", "like the system"], ["light", "light"], ["dark", "dark"]], root.dataset.theme, browser("studio-theme", "theme"))),
      line("motion", "less: nothing slides or floats, the cat neither.", select([["", "like the system"], ["reduce", "less motion"]], root.dataset.motion, browser("studio-motion", "motion")))),
    section("studio", "this computer", form("general", ({ values, set, pick }) => {
      const shown = select([["computer", `like this computer (${Intl.DateTimeFormat().resolvedOptions().timeZone})`], ["site", `where solves are counted (${data.site.zone})`]], values.displayZone, set("displayZone"))
      shown.append(...zones(["computer", "site"].includes(values.displayZone) ? "" : values.displayZone))
      return [
        line("time zone on screen", "for when something was saved, checked or backed up. it only changes how a time looks, never a solve.", shown),
        pick("dateFormat", "dates", "how they are shown. you still type them as dd/mm/yyyy.", [["text", "09 Mar 2026"], ["dmy", "09/03/2026"], ["iso", "2026-03-09"]]),
        pick("clock", "times", "", [["24", "14:05"], ["12", "2:05 pm"]]),
        pick("weekStart", "a week starts on", "only in studio. the calendar on the website starts on sunday.", [["sunday", "sunday"], ["monday", "monday"]]),
        pick("calendarView", "the calendar opens as", "", [["last", "what you used last"], ["year", "year"], ["month", "month"], ["week", "week"], ["day", "day"], ["agenda", "agenda"], ...(values.calendarView === "timeline" ? [["timeline", "timeline (now the agenda)"]] : [])]),
        pick("startPage", "studio opens on", inWindow() ? "each time the app opens." : "with a new link from the terminal.", [["dashboard", "home"], ["writeups", "write-ups"], ["import", "import"], ["competitions", "competitions"], ["practice", "practice"], ["calendar", "activity"], ["media", "media"]]),
      ]
    })),
    section("where solves are counted", "public",
      el("p", { class: "hint" }, "this decides which day a new solve with a clock time belongs to, and when “today” starts, in studio, the commands and on the website. it is not the time zone on screen above."),
      data.site.problem && el("p", { class: "banner problem", role: "alert" }, data.site.problem),
      el("div", { class: "set" }, el("div", { class: "about" }, el("b", {}, `${data.site.zone} (${data.site.label})`), el("p", { class: "hint" }, "days you saved never move. you see everything that changes first.")),
        el("div", { class: "value" }, zone, change))),
  ]
}

/* ---- connections ---- */

const facts = (pairs) => el("dl", { class: "facts-list" }, pairs.filter((p) => p && p[1] !== undefined && p[1] !== false).map(([name, value]) => [el("dt", {}, name), el("dd", {}, value)]).flat())

async function connect(id, name, account, data) {
  const values = { username: account.username, enabled: account.enabled || !account.username, showNames: account.username ? account.showNames : false, dojos: account.dojos.join("\n"), owner: "" }
  const owner = el("fieldset", { class: "owner", hidden: true }, el("legend", {}, `you have ${count(account.saved, "saved solve")}. whose are they?`),
    [["same", "the same account, it only has a new name"], ["other", "another account. keep them, and do not mix anything in"]].map(([value, label]) => el("label", {}, el("input", { type: "radio", name: "owner", value, onchange: () => (values.owner = value) }), label)))
  const differs = () => {
    const typed = values.username.trim().toLowerCase()
    owner.hidden = !account.saved || !typed || (account.waiting ? false : typed === account.username.toLowerCase() && !account.mixed)
    if (owner.hidden) values.owner = ""
  }
  const says = el("p", { class: "hint", role: "status" })
  const dojos = () => values.dojos.split(/[\n,]+/).map((d) => d.trim()).filter(Boolean)
  const test = el("button", { class: "btn small", type: "button", onclick: async () => {
    test.disabled = true
    says.textContent = `asking ${name}…`
    try {
      const r = await send("/api/settings/test", { platform: id, username: values.username, dojos: dojos() })
      says.textContent = r.ok ? `it answers, and lists ${count(r.solves, "solve")}.${r.failed.length ? ` these did not answer: ${r.failed.join(", ")}.` : ""} no solves were saved.` : `${name} ${r.error}. ${r.detail ?? ""}`
    } catch (error) {
      says.textContent = error.message
    }
    test.disabled = false
  } }, "test it")
  const field = (id, label, input, hint) => el("div", { class: "field" }, el("label", { for: id }, label), input, hint && el("p", { class: "hint" }, hint))
  const content = el("div", { class: "form" },
    field("c-username", "username", el("input", { id: "c-username", value: values.username, autocomplete: "off", spellcheck: "false", autofocus: true, oninput: (e) => { values.username = e.target.value; differs() } }), "the public one. never a password, cookie or token: studio does not need them."),
    owner,
    id === "pwncollege" && field("c-dojos", "dojos, one per line", el("textarea", { id: "c-dojos", rows: 4, spellcheck: "false", oninput: (e) => (values.dojos = e.target.value) }, values.dojos), "the address of a dojo, or the part after pwn.college/. solves of a dojo you take out stay."),
    el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: values.enabled, onchange: (e) => (values.enabled = e.target.checked) }), "sync may ask this platform"),
    el("label", { class: "confirm" }, el("input", { type: "checkbox", checked: values.showNames, onchange: (e) => (values.showNames = e.target.checked) }), "show challenge names on the website"),
    el("p", { class: "hint" }, "names of solves you have already change only in the next sync, and you see that first."),
    el("div", {}, test, says, el("p", { class: "hint" }, "a test asks for the public list once. it changes nothing.")))
  differs()
  const ready = await modal(`${account.username ? "change" : "connect"} ${name}`, content, { label: "review", run: async () => {
    if (!values.username.trim()) throw new Error("a username is needed.")
    if (!owner.hidden && !values.owner) throw new Error("say first whose solves you have.")
    return true
  } })
  if (!ready) return
  const done = await review({ type: "account", platform: id, username: values.username, enabled: values.enabled, showNames: values.showNames, dojos: dojos(), owner: values.owner }, data.base, `save the connection to ${name}?`, "save", "settings")
  if (done) await after(done, `${name} saved.`)
}
async function after(done, text) {
  await refresh()
  savedNotice(text, done, refresh)
}

function connection(id, account, data) {
  const status = data.sync.platforms?.find((p) => p.id === id) ?? {}
  const name = status.name ?? id
  const setup = { username: account.username, showNames: account.showNames, dojos: account.dojos }
  const save = (op, title, label, text) => async (e) => act(e.target, "", async () => {
    const done = await review(op, data.base, title, label, "settings")
    if (done) await after(done, text)
  })
  // only an answer from the platform, for this username, earns the tick
  const state = !account.username ? mark("never", "not configured") : account.mixed ? mark("ask", "account mismatch") : !account.enabled ? mark("never", "paused")
    : account.failed ? mark("bad", "check failed") : account.verified ? mark("ok", "verified") : mark("never", "configured, not verified")
  return el("div", { class: "connection", "data-platform": id },
    el("div", { class: "bar" }, el("h3", {}, name), state),
    facts([
      account.username && ["username", account.username],
      account.dojos.length > 0 && ["dojos", account.dojos.join(", ")],
      account.username && ["challenge names", account.showNames ? "public" : "private"],
      ["saved here", count(account.saved, "solve")],
      account.username && ["last successful check", account.verified ? el("span", { title: when(account.verified) }, ago(account.verified)) : "never"],
      account.failed && ["last try", `${name} ${account.failed.error}. ${ago(account.failed.at)}`],
      account.username && status.problem && account.enabled && ["to do", status.problem],
    ]),
    (account.mixed || account.waiting) && el("p", { class: "hint" }, account.mixed ? "the saved solves belong to another account, so nothing is synced into them." : "the saved solves are still here. studio only knows a fingerprint of the account they came from."),
    el("div", { class: "mini-actions" },
      el("button", { class: "btn small", type: "button", onclick: (e) => act(e.target, "", () => connect(id, name, account, data)) }, account.username ? "change or test" : "connect"),
      account.username && account.enabled && el("button", { class: "btn small", type: "button", onclick: save({ type: "account", platform: id, ...setup, enabled: false, owner: "" }, `pause ${name}?`, "pause it", `${name} is paused. your solves stay.`) }, "pause"),
      account.username && !account.enabled && !account.mixed && el("button", { class: "btn small", type: "button", onclick: save({ type: "account", platform: id, ...setup, enabled: true, owner: "" }, `go on with ${name}?`, "go on", `${name} can be asked again.`) }, "go on"),
      account.username && el("button", { class: "btn small", type: "button", onclick: save({ type: "forget", platform: id }, `forget the connection to ${name}?`, "forget it", "forgotten. your solves stay.") }, "forget…")))
}

async function connections(data) {
  if (data.connections.problem) return [el("p", { class: "banner problem", role: "alert" }, data.connections.problem)]
  const { accounts, picoctf } = data.connections
  const practice = await api("/api/practice").catch(() => ({ platforms: [] }))
  await loadGoogle()
  const byHand = practice.platforms.filter((p) => p.kind !== "synced")
  let lower = false
  const file = el("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
    const [chosen] = file.files
    file.value = ""
    if (!chosen) return
    try {
      if (chosen.size > 512 * 1024) throw new Error("that is far too large for daily numbers")
      const done = await review({ type: "picoctf", text: await chosen.text(), lower: lower ? "take" : "keep" }, data.base, "take over these daily numbers?", "save", "settings")
      if (done) await after(done, "daily numbers saved.")
    } catch (error) {
      notice(error.message, true)
    }
  } })
  return [
    section("accounts studio can ask", "private",
      el("p", { class: "hint" }, "usernames stay on this computer, in the same file the terminal uses. studio never signs in anywhere."),
      Object.entries(accounts).map(([id, account]) => connection(id, account, data)),
      el("div", { class: "set check" }, el("div", { class: "about" }, el("label", { for: "startup" }, "look for new solves when studio opens"), el("p", { class: "hint" }, "it only looks. you still review what is saved.")),
        el("div", { class: "value" }, el("input", { type: "checkbox", id: "startup", checked: data.sync.startup, onchange: (e) => act(e.target, "", async () => {
          const on = e.target.checked
          try {
            await send("/api/sync/startup", { on })
          } catch (error) {
            e.target.checked = !on
            throw error
          }
          notice(on ? "from the next time on." : "off.")
        }) }))),
      el("p", {}, el("a", { href: "#/practice/sync" }, "check now, and see what happened before"))),
    section("picoctf daily activity", "public",
      facts([["saved here", picoctf.days ? `${count(picoctf.solves, "solve")} on ${count(picoctf.days, "day")}` : "nothing yet"], picoctf.last && ["newest day", prettyDay(picoctf.last)]]),
      el("p", { class: "hint" }, "a json file with days and numbers, like {\"2026-02-01\": 3}. it says how many, never which challenge. you see every change first."),
      el("label", { class: "confirm" }, el("input", { type: "checkbox", id: "pico-lower", onchange: (e) => (lower = e.target.checked) }), "also take numbers that are lower than mine"),
      el("div", {}, file, el("button", { class: "btn", type: "button", onclick: () => file.click() }, "choose the file"))),
    section("tracked by hand", byHand.length || undefined,
      rows(byHand.map((p) => el("li", {}, el("a", { class: "grow title", href: `#/platform/${p.id}` }, p.name), el("span", { class: "faint" }, METHODS[p.method]?.[0] ?? p.method), el("span", { class: "pill" }, p.public === false ? "private" : "public"))), "none yet."),
      el("p", { class: "hint" }, "how you track one, and whether it is public, is under details on its own page.")),
    googleSettings({ section, redraw: refresh, every: (syncEvery) => stored("prefs", { section: "general", values: { syncEvery } }, "saved.") }),
    section("a competition's ctfd", undefined, el("p", { class: "hint" }, "a token is asked for when you fetch solves, stays in memory, and is gone when you disconnect, lock or stop studio. there is nothing to save here.")),
  ]
}

/* ---- editor and media ---- */

function editorAndMedia() {
  const last = remember.get("studio-editor", {})
  const sync = el("input", { type: "checkbox", checked: Boolean(last.sync), onchange: (e) => remember.set("studio-editor", { ...remember.get("studio-editor", {}), sync: e.target.checked }) })
  return [
    section("editor", "this computer", form("editor", ({ values, set, pick, check, number, own }) => {
      const sample = el("p", { class: "type-sample", "aria-hidden": "true" }, "## how it looks\nthe quick brown fox jumps over the lazy dog, and then it reads the source code again, twice, because the flag was in there all along.")
      const show = () => {
        sample.style.fontSize = `${values.fontSize}px`
        sample.style.lineHeight = String(values.lineHeight)
        sample.classList.toggle("no-wrap", !values.wrap)
      }
      show()
      const wrap = check("wrap", "wrap long lines", "")
      wrap.addEventListener("change", show)
      return [
        pick("mode", "opens in", "a phone-width window keeps its own choice.", [["last", "what you used last"], ["write", "write"], ["split", "split"], ["preview", "preview"]]),
        check("focus", "start in focus mode", "only the words. escape leaves it."),
        number("fontSize", "text size", "in pixels, 12 to 22.", { min: 12, max: 22, step: 1 }, show),
        number("lineHeight", "line height", "1.3 to 2.2.", { min: 1.3, max: 2.2, step: 0.05 }, show),
        wrap, sample,
        check("spellcheck", "check spelling", "by your browser, in the languages it knows."),
        pick("autosave", "save after a pause of", "it cannot be turned off: only a saved text is checked for changes from outside, and has versions.", [["1.2", "about a second"], ["3", "3 seconds"], ["10", "10 seconds"]]),
        pick("category", "a new write-up starts as", "", Object.entries(CATEGORIES)),
        own("template", "a new write-up starts with", "markdown, for the ones you start here yourself. imports and older drafts are left alone.", el("textarea", { rows: 6, spellcheck: "false", placeholder: "## challenge\n\n## solution", maxlength: 5000, oninput: (e) => set("template")(e.target.value) }, values.template)),
      ]
    })),
    section("editor, this browser", "right away", line("the preview scrolls along", "the same as “sync scroll” in the editor.", sync, { check: true })),
    section("new pictures", "this computer", el("p", { class: "hint" }, "only for pictures you add from now on, and you see the result before anything is saved. what you have already is never touched."),
      form("media", ({ pick, check, number }) => [
        pick("format", "format", "if the new one would not be smaller, the picture stays as it was.", [["", "keep its format"], ["webp", "webp, every pixel the same"], ["webp-small", "webp, much smaller"]]),
        number("quality", "quality of “much smaller”", "60 to 100. small text suffers first.", { min: 60, max: 100, step: 1 }),
        check("clean", "take out telling metadata", "place, camera, author and the like. off: studio says what a picture carries, and you decide. redacted pictures never carry any."),
        pick("names", "file names", "", [["file", "from the file"], ["writeup", "from the writeup, numbered"]]),
        pick("large", "warn about pictures over", "", [["0", "never"], ["250", "250 KB"], ["500", "500 KB"], ["1000", "1 MB"], ["2000", "2 MB"]]),
        check("remindAlt", "ask when alt text is missing", "before publishing, studio looks for it in any case."),
      ])),
  ]
}

/* ---- privacy ---- */

const IDEAS = ["no real flag outside a spoiler", "names of teammates are out", "i looked at every screenshot", "the event is over, and its rules allow this"]

function checklist({ values, set, own }) {
  const holder = el("div", { class: "lines" })
  const points = [...values.checklist]
  const clean = () => set("checklist")(points.map((t) => t.trim()).filter(Boolean))
  const draw = (focus) => {
    holder.replaceChildren(
      ...points.map((text, i) => el("div", {}, el("input", { value: text, maxlength: 160, "aria-label": `point ${i + 1}`, oninput: (e) => { points[i] = e.target.value; clean() } }), el("button", { class: "tool", type: "button", "aria-label": `take out point ${i + 1}`, onclick: () => { points.splice(i, 1); clean(); draw() } }, "×"))),
      el("div", { class: "mini-actions" }, points.length < 12 && el("button", { class: "btn small", type: "button", onclick: () => { points.push(""); draw(true) } }, "add a point"),
        IDEAS.filter((t) => !points.includes(t) && points.length < 12).map((t) => el("button", { class: "back", type: "button", onclick: () => { points.push(t); clean(); draw() } }, `+ ${t}`))))
    if (focus) [...holder.querySelectorAll("input")].at(-1).focus()
  }
  draw()
  return own("checklist", "your checklist before publishing", "you tick every point on the review page before the button works. studio's own checks run in any case.", holder)
}

function privacy(data) {
  const { list = [], pending, problem } = data.competitions
  const names = (c) => async (e) => act(e.target, "", async () => {
    const { base } = await api("/api/competitions")
    const done = await review({ type: "names", event: c.id, show: !c.names }, base, c.names ? `hide the names of ${c.name}?` : `publish the names of ${c.name}?`, c.names ? "hide them" : "publish them")
    if (!done) return
    await refresh()
    savedNotice("saved. the website follows after you commit and push.", done, refresh)
  })
  return [
    section("your choices", "this computer", form("privacy", (tools) => [
      tools.pick("lockMinutes", "lock when nothing happens for", `studio saves the open text first, then clears the screen. to get back in, ${newLink()}. 12 hours is the most in any case.`, [["15", "15 minutes"], ["30", "30 minutes"], ["60", "1 hour"], ["120", "2 hours"], ["240", "4 hours"]]),
      tools.check("practicePublic", "a new platform starts public", "only fills in the form when you add one. platforms you have stay as they are."),
      checklist(tools),
    ])),
    section("challenge names of competitions", list.length || undefined,
      problem ? el("p", { class: "problem" }, problem) : rows(list.map((c) => el("li", {}, el("a", { class: "grow title", href: `#/competition/${c.id}` }, c.name), el("span", { class: "faint" }, count(c.solves, "solve")), el("span", { class: "pill" }, c.names ? "names public" : "names private"),
        el("button", { class: "btn small", type: "button", disabled: pending || !c.solves, "aria-label": `${c.names ? "hide" : "publish"} the names of ${c.name}`, onclick: names(c) }, c.names ? "hide…" : "publish…"))), "no competitions yet."),
      el("p", { class: "hint" }, "a new competition starts with private names. the name of a competition itself is always public once it has solves, because the website groups them by it."),
      el("p", { class: "hint" }, "for cryptohack and pwn.college it is part of the ", el("a", { href: "#/settings/connections" }, "connection"), ".")),
    section("what goes where", undefined, el("div", { class: "open-list" },
      el("div", {}, el("h3", { class: "sub" }, "can become public, after you commit and push"), el("ul", {},
        ["published writeups with their pictures, spoilers and tags", "solved days and numbers of public platforms", "competitions with solves: name, number per category, days", "challenge names, only where you said so", "the time zone solves are counted in"].map((t) => el("li", {}, t)))),
      el("div", {}, el("h3", { class: "sub" }, "stays on this computer"), el("ul", {},
        ["every draft. a new write-up is always one, and only you publish it", "usernames, notes, teams and the private solve lists", "private platforms, and names you did not publish", "these settings, backups and what sync remembers"].map((t) => el("li", {}, t))))),
      el("p", { class: "hint" }, "what was pushed once stays in git history, also after you hide or unpublish it. studio warns when a write-up is about a competition that is still running, if you recorded its days.")),
  ]
}

/* ---- backup ---- */

const shown = (value) => (value === "" ? "nothing" : Array.isArray(value) ? value.join(", ") : typeof value === "boolean" ? (value ? "on" : "off") : String(value))
const findings = (health) => health
  ? el("div", {}, el("p", { class: "soft" }, `last looked ${when(health.at)}: `, health.findings.some((f) => f.problems.length) ? "something needs a look." : "nothing wrong."),
      el("ul", { class: "findings" }, health.findings.map((f) => el("li", {}, el("div", { class: "grow" }, mark(f.problems.length ? "bad" : "ok", f.what), el("span", { class: "faint" }, ` ${f.looked}`),
        f.problems.length > 0 && el("ul", { class: "says warning" }, f.problems.slice(0, 20).map((p) => el("li", {}, p))))))))
  : el("p", { class: "empty" }, "not looked yet.")
const lookButton = (after) => {
  const button = el("button", { class: "btn", type: "button", onclick: () => act(button, "looking…", async () => after(await send("/api/settings/check", {}))) }, "look now")
  return button
}

function backup(data) {
  const { dir, next, fixed, status, storage } = data.backup
  const now = el("button", { class: "btn lav", type: "button", onclick: () => act(now, "backing up…", async () => {
    const { count: n } = await send("/api/backups", {})
    await redraw()
    notice(`backed up ${count(n, "file")}.`)
  }) }, "back up now")
  const folder = el("input", { value: next ?? dir, spellcheck: "false", disabled: fixed, oninput: () => (move.disabled = folder.value.trim() === (next ?? dir)) })
  const move = el("button", { class: "btn", type: "button", disabled: true, onclick: () => act(move, "", () => stored("folder", { dir: folder.value }, "saved. it is used from the next start. the backups you have stay where they are.")) }, "use this folder")
  const health = el("div", { class: "stack tight" }, findings(data.health))
  const look = lookButton((result) => { health.replaceChildren(findings(result)); result.findings.some((f) => f.problems.length) ? notice("something needs a look.", true) : notice("looked at everything. nothing wrong.") })
  const save = el("button", { class: "btn", type: "button", onclick: () => act(save, "", async () => {
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(await api("/api/settings/export"), null, 2)}\n`], { type: "application/json" }))
    el("a", { href: url, download: "rinverse-studio-preferences.json" }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }) }, "save as a file")
  const file = el("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
    const [chosen] = file.files
    file.value = ""
    if (!chosen) return
    try {
      const text = await chosen.text()
      const { changes, ignored, hash } = await send("/api/settings/import/plan", { text })
      const left = ignored.length > 0 && el("p", { class: "hint" }, `left out, because studio cannot use them or they are your own words: ${ignored.join(", ")}`)
      const done = await modal("take over these preferences?", el("div", { class: "form" },
        changes.length ? el("ul", { class: "changes" }, changes.map((c) => el("li", {}, `${c.section}, ${c.key}: ${shown(c.before)}  →  ${shown(c.after)}`))) : el("p", {}, "they are the same as yours. nothing changes."), left),
        { label: changes.length ? "use them" : undefined, run: () => send("/api/settings/import", { text, hash, confirm: true }) })
      if (!done) return
      await redraw()
      notice("preferences taken over.")
      $("#main .notice").append(" ", el("button", { class: "back", type: "button", onclick: (e) => act(e.target, "", () => stored("undo", { version: done.undo }, "undone.")) }, "undo"))
    } catch (error) {
      notice(error.message, true)
    }
  } })
  return [
    section("backups", storage.backups?.files || undefined,
      facts([
        ["last one", status.problem ?? (status.last ? el("span", { title: when(status.last) }, ago(status.last)) : "none yet")],
        !status.problem && ["not in it yet", status.changed ? count(status.changed, "file") : "nothing, all saved"],
        storage.backups && ["room they take", size(storage.backups.bytes)],
        storage.backups?.first && ["oldest", when(storage.backups.first)],
      ]),
      el("div", { class: "mini-actions" }, now, el("a", { class: "btn", href: "#/backups" }, "all backups, and restoring")),
      el("p", { class: "hint" }, "one is made by itself the first time you open studio on a day, and before anything big. a restore shows what it would do and asks first. nothing is ever deleted by itself.")),
    section("where they are", undefined, line("folder", fixed ? "STUDIO_BACKUP_DIR decides this, so it cannot be changed here." : next ? `from the next start. right now: ${dir}` : "outside of the project. a new one is used from the next start; what you have is not moved.", folder, { wide: true }), !fixed && el("div", { class: "save-bar" }, move)),
    section("is everything in order?", undefined, el("p", { class: "hint" }, "reads your data, writeups, private lists and the newest backup, and compares them. it changes nothing."), el("div", {}, look), health),
    section("take your preferences along", undefined, el("p", { class: "hint" }, "general, editor, media and privacy choices. never usernames, folders, your template or checklist, drafts, history or anything secret."), el("div", { class: "mini-actions" }, save, file, el("button", { class: "btn", type: "button", onclick: () => file.click() }, "take over from a file"))),
    section("other ways back", undefined, el("ul", {},
      [["#/writeups", "a write-up", "history in its menu or in the editor"], ["#/competitions", "competitions", "earlier versions at the bottom of the page"], ["#/practice", "practice and sync", "earlier versions at the bottom of the page"], ["#/media", "pictures", "what you removed or replaced"]].map(([to, name, how]) => el("li", {}, el("a", { class: "title", href: to }, name), el("span", { class: "grow faint" }, how))))),
  ]
}

/* ---- about ---- */

async function about() {
  const a = await api("/api/settings/about")
  const room = (name, s) => [name, !s.files ? "none" : `${count(s.files, name === "backups" ? "backup" : "file")}, ${size(s.bytes)}`]
  const bad = a.health?.findings.filter((f) => f.problems.length).length
  return [
    section("rinverse studio", a.studio, facts([["bun", a.bun], a.astro && ["astro", a.astro], ["project", el("a", { href: "https://github.com/rinlopable/rinlopable.github.io", target: "_blank", rel: "noreferrer" }, "rinlopable.github.io ↗")]])),
    section("what is in it", undefined, facts([["solves", `${a.counts.solves}: ${a.counts.practice} practice, ${a.counts.competitions} competitions`], ["writeups", `${a.counts.published} published, ${count(a.counts.drafts, "draft")}`]])),
    section("on this computer", undefined, facts([room("drafts", a.storage.drafts), room("published writeups", a.storage.published), room("data", a.storage.data), room("studio's own files", a.storage.studio), room("backups", a.storage.backups)])),
    section("last look at everything", undefined, el("p", {}, a.health ? `${when(a.health.at)}: ${bad ? `${count(bad, "part")} with something to look at` : "nothing wrong"}.` : "never yet.", " ", el("a", { href: "#/settings/backup" }, a.health ? "see it" : "do it now"))),
  ]
}

/* ---- the page ---- */

function broken(data) {
  if (!data.problem) return data.wrong.length > 0 && el("div", { class: "banner", role: "status" }, el("span", { class: "grow" }, `not used, because they make no sense: ${data.wrong.join("; ")}. the defaults count instead.`))
  const repair = (how) => (e) => act(e.target, "", async () => {
    const done = await send("/api/settings/repair", { how })
    await redraw()
    notice(`fixed. the damaged file is kept as ${done.aside}.`)
  })
  return el("div", { class: "banner", role: "alert" }, el("span", { class: "grow" }, `${data.problem}. it was not touched, and nothing can be saved until you choose.`),
    data.canGoBack && el("button", { class: "btn", type: "button", onclick: repair("earlier") }, "use the version before"), el("button", { class: "btn", type: "button", onclick: repair("fresh") }, "start with the defaults"))
}

let turn = 0
/** the page from the start: nothing unsaved is left over from another visit */
export function settingsPage() {
  unsaved.clear()
  drafts = {}
  return draw()
}
/** the same page with what is saved now. unsaved choices stay, except those of `saved` */
function redraw(saved) {
  keep(saved)
  return draw()
}
const refresh = () => redraw()

async function draw() {
  const mine = ++turn
  const tab = here()
  const data = await api("/api/settings")
  take(data)
  const parts = await { general, connections, editor: editorAndMedia, privacy, backup, about }[tab](data)
  drafts = {}
  if (mine !== turn || !location.hash.startsWith("#/settings") || here() !== tab) return
  $("#main").replaceChildren(el("div", { class: "page narrow settings" },
    el("header", {}, el("h1", {}, "settings")),
    el("nav", { class: "tabs", "aria-label": "settings" }, TABS.map(([id, name]) => el("a", { href: routeOf(id), "aria-current": id === tab ? "page" : undefined }, name))),
    broken(data),
    el("div", { class: "stack" }, parts)))
  if (data.problem) for (const save of document.querySelectorAll(".save-bar button")) save.disabled = true
  guard.dirty = () => [...unsaved.values()].some((changes) => Object.keys(changes()).length > 0)
}
