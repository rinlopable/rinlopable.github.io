/* The one page of the calendar test. No outside files, and nothing is kept in the browser. */

export const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>rinverse · calendar test</title>
<style>
  :root { color-scheme: light dark }
  body { font: 15px/1.55 system-ui, sans-serif; max-width: 720px; margin: 0 auto; padding: 24px 16px 80px }
  h1 { font-size: 22px } h2 { font-size: 15px; margin: 28px 0 8px }
  input[type=text], textarea, select { font: inherit; padding: 8px; width: 100%; box-sizing: border-box }
  #address { -webkit-text-security: disc }
  button { font: inherit; padding: 7px 14px; margin: 6px 6px 0 0; cursor: pointer }
  textarea { font: 12px ui-monospace, monospace; height: 240px }
  li { margin: 4px 0 } .soft { opacity: .7 } #say { min-height: 1.5em; font-weight: 600 }
  table { border-collapse: collapse; width: 100% } td, th { border-bottom: 1px solid #8884; padding: 4px 6px; text-align: left; vertical-align: top }
</style>
<h1>calendar feasibility test</h1>
<p class="soft">this page runs on your computer only. the address you paste goes into Windows Credential Manager and is never shown again.</p>
<p id="say" role="status"></p>

<h2>1 · the secret address</h2>
<p class="soft">google calendar → settings of your test calendar → “integrate calendar” → <b>secret address in iCal format</b>. do not make the calendar public.</p>
<p id="saved"></p>
<input id="address" type="text" autocomplete="off" spellcheck="false" aria-label="secret iCal address" placeholder="paste it here">
<button id="save">keep it in Credential Manager</button>
<button id="forget">forget it</button>

<h2>2 · fetch now</h2>
<p class="soft">only events with <b>RVTEST</b> in the title are shown. everything else is counted, nothing more.</p>
<button id="check">fetch the calendar</button>
<div id="result"></div>

<h2>3 · how long does a change take</h2>
<p class="soft">fetch once. change one RVTEST event in google, save it there, and press the button right away. keep this page open.</p>
<select id="kind"><option>new event</option><option>moved event</option><option>renamed event</option><option>deleted event</option><option>one time of a series deleted</option><option>one time of a series moved</option></select>
<button id="watch">i just saved a change in google</button>
<button id="stop">stop waiting</button>
<p id="timer"></p>
<ul id="measured"></ul>

<h2>4 · do the links open the right event</h2>
<p class="soft">click each, then say what happened. the links hold your calendar’s id, so keep them off screenshots.</p>
<div id="links"></div>

<h2>5 · the report</h2>
<p class="soft">no address, no calendar id, no other events. read it before you paste it anywhere.</p>
<button id="make">make the report</button>
<textarea id="report" readonly></textarea>
<p><button id="quit">finish and close the test</button></p>
<script src="/app.js"></script>
`

export const SCRIPT = `"use strict"
const key = new URLSearchParams(location.hash.slice(1)).get("k") || ""
const $ = (s) => document.querySelector(s)
const el = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n }
const say = (text) => ($("#say").textContent = text)
let last, watching
const measured = [], opened = {}

async function call(path, body) {
  const response = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: { "x-trial-key": key, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
  const out = await response.json()
  if (!response.ok) throw new Error(out.error)
  return out
}
const run = (work) => work().catch((error) => say(error.message))

async function state() {
  const { saved } = await call("/api/state")
  $("#saved").textContent = saved ? "an address is saved." : "no address saved."
}

function show({ report, size, headers, at }) {
  const out = $("#result")
  const table = el("table")
  for (const e of report.shareable.events) {
    const row = el("tr")
    row.append(el("td", e.title), el("td", e.start + (e.end ? " → " + e.end : "")), el("td", [e.status, e.recurring && "repeats", e.moved && "moved", e.allDay && "all day"].filter(Boolean).join(", ")))
    table.append(row)
  }
  out.replaceChildren(el("p", "fetched " + at + " · " + Math.round(size / 1024) + " KB · calendar zone " + report.shareable.zone + " · " + report.shareable.others + " other events not shown"), table)
  for (const problem of report.shareable.problems) out.append(el("p", problem))
  $("#links").replaceChildren(...report.links.map((link, i) => {
    const line = el("p", link.title + ": ")
    for (const kind of ["event", "day"]) {
      const a = el("a", kind === "event" ? "open the event" : "open the day")
      a.href = link[kind]; a.target = "_blank"; a.rel = "noreferrer noopener"
      const pick = el("select")
      pick.append(...["not tried", "opened the right one", "opened something else", "did not open"].map((t) => el("option", t)))
      pick.onchange = () => (opened[i + " " + kind] = pick.value)
      pick.style.width = "auto"
      line.append(a, " ", pick, " ")
    }
    return line
  }))
}

async function check() {
  const out = await call("/api/check", {})
  last = out
  show(out)
  return out
}

function stopWatching() { clearTimeout(watching); watching = undefined; $("#timer").textContent = "" }

$("#save").onclick = () => run(async () => {
  const input = $("#address")
  try { await call("/api/save", { address: input.value }); say("kept. clear your clipboard too (copy any other text).") } finally { input.value = "" }
  await state()
})
$("#forget").onclick = () => run(async () => { const { removed } = await call("/api/forget", {}); say(removed ? "removed from Credential Manager." : "there was nothing to remove."); await state() })
$("#check").onclick = () => run(async () => { say("fetching…"); await check(); say("fetched.") })
$("#watch").onclick = () => run(async () => {
  if (!last) return say("fetch once first, before you change anything.")
  stopWatching()
  const before = last.report.signature, started = Date.now(), kind = $("#kind").value
  const minutes = () => Math.round((Date.now() - started) / 6000) / 10
  const again = async () => {
    try {
      const out = await check()
      if (out.report.signature !== before) {
        measured.push({ kind, minutes: minutes() })
        $("#measured").append(el("li", kind + ": seen after " + minutes() + " min"))
        stopWatching()
        return say("the change arrived.")
      }
    } catch (error) { say(error.message) }
    $("#timer").textContent = "waiting " + minutes() + " min. asking again in a minute."
    if (minutes() > 24 * 60) return stopWatching()
    watching = setTimeout(again, 60000)
  }
  await again()
})
$("#stop").onclick = () => { if (watching) { measured.push({ kind: $("#kind").value, minutes: null }); stopWatching() } }
$("#make").onclick = () => run(async () => {
  if (!last) return say("fetch once first.")
  $("#report").value = JSON.stringify({ measured, links: opened, headers: last.headers, size: last.size, ...last.report.shareable }, null, 2)
})
$("#quit").onclick = () => run(async () => { stopWatching(); await call("/api/quit", {}); say("closed. you can close this tab.") })
run(state)
`
