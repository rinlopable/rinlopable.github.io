// Reading your solves from a competition's own CTFd site. The token goes to studio once, and is never shown or kept here.
import { act, api, count, el, mark, send } from "./ui.js"
import { showTime } from "./prefs.js"

const hostOf = (url) => { try { return new URL(url).host } catch { return "" } }

/** `got` receives who solved what. it still goes through the table and the review */
export function ctfdPanel(event, got) {
  const node = el("section", { class: "ctfd" })
  const told = el("p", { class: "hint", role: "status" })
  const say = (text, problem, detail) => {
    told.className = problem ? "field-error" : "hint"
    told.replaceChildren(text, ...(detail ? [el("span", { class: "soft" }, ` ${detail}`)] : []))
  }
  /** the address you typed stays after something went wrong. the token never does */
  let typed
  let timer
  const run = (e, task) => act(e.currentTarget ?? e.target, "", async () => {
    say("")
    try { await task() } catch (error) {
      say(`${error.message}.`, true, error.detail)
      if (error.status === 401) return
      const status = await api("/api/sync/ctfd")
      draw(status)
      // the line about the connection says it already
      if (status.ended) say("")
    }
  })

  const forget = (e) => run(e, async () => { draw(await send("/api/sync/ctfd/forget", {})); say("disconnected. studio has forgotten the token. you can delete it on the site too.") })
  const ENDED = {
    idle: (host) => ["never", "session ended", `half an hour without use, so studio forgot the token for ${host}. connect again to go on. what is in the table below stays.`],
    refused: (host) => ["bad", "disconnected", `${host} does not take that token any more, so studio forgot it. make a new one there.`],
  }

  function draw(status) {
    clearTimeout(timer)
    if (status.connected && status.event === event.id) return connected(status)
    const [kind, word, more] = status.connected ? ["ask", "connected for another competition", `to ${status.host}${status.eventName ? `, for ${status.eventName}` : ""}. connecting here ends that.`]
      : status.ended ? ENDED[status.ended.why](status.ended.host) : ["never", "not connected"]
    const url = el("input", { id: "ctfd-url", value: typed ?? (status.ended ? `https://${status.ended.host}` : event.url ? `https://${hostOf(event.url)}` : ""), placeholder: "https://ctf.example.org", autocomplete: "off", oninput: () => where() })
    const token = el("input", { id: "ctfd-token", type: "password", autocomplete: "off", spellcheck: "false" })
    const goes = el("p", { class: "hint" })
    const where = () => {
      const host = hostOf(url.value)
      goes.textContent = !host ? "write the address of the site first." : `the token goes to ${host}, and to nobody else.${event.url && hostOf(event.url) !== host ? ` that is not the site you saved for this competition (${hostOf(event.url)}). is it right?` : ""}`
    }
    where()
    node.replaceChildren(el("h2", {}, "from its ctfd site"),
      el("p", { class: "connection" }, mark(kind, word), more && el("span", { class: "soft" }, more), status.connected && el("button", { class: "back", type: "button", onclick: forget }, "disconnect it")),
      el("p", { class: "soft" }, "make an access token on the site: settings, then access tokens. studio keeps it in memory only, and forgets it when you lock, stop studio, or do nothing for half an hour."),
      el("form", { class: "form", onsubmit: (e) => { e.preventDefault(); run({ target: node.querySelector("#ctfd-connect") }, async () => {
        const body = { event: event.id, url: url.value, token: token.value }
        token.value = ""
        typed = url.value
        draw(await send("/api/sync/ctfd/connect", body))
      }) } },
        el("div", { class: "two" }, el("div", { class: "field" }, el("label", { for: "ctfd-url" }, "address"), url), el("div", { class: "field" }, el("label", { for: "ctfd-token" }, "access token"), token)),
        goes, el("div", { class: "mini-actions" }, el("button", { class: "btn lav", id: "ctfd-connect", type: "submit" }, "connect"), told)),
      el("p", { class: "hint" }, "no tokens there, or the site is gone? open a csv or ctfd file above, that works without any connection."))
  }

  function connected(status) {
    const get = (team) => async () => {
      const found = await send("/api/sync/ctfd/fetch", { event: event.id, team })
      const n = found.people.reduce((sum, p) => sum + p.solves.length, 0)
      say(`${found.host} lists ${count(n, "solve")}${team ? " for the team" : " as yours"}.${found.others ? ` ${found.others} by teammates left out.` : ""}${n ? " say below whose they are." : ""}`)
      // using it moved the end of the session
      const text = told.textContent
      draw(await api("/api/sync/ctfd"))
      say(text)
      got(found)
    }
    const left = new Date(status.until) - Date.now()
    // it ends by itself. then this says so, instead of only at the next click
    timer = setTimeout(() => document.contains(node) && api("/api/sync/ctfd").then(draw, () => {}), left + 500)
    node.replaceChildren(el("h2", {}, "from its ctfd site"),
      el("p", { class: "connection" }, mark("ok", "connected"), el("span", {}, "to ", el("b", {}, status.host), status.name && ` as ${status.name}`)),
      el("p", { class: "hint" }, `the token is forgotten at ${showTime(status.until)} if you do nothing, and right away when you disconnect, lock or stop studio.`),
      el("div", { class: "mini-actions" },
        el("button", { class: "btn lav", id: "ctfd-mine", type: "button", onclick: (e) => run(e, get(false)) }, "get my solves"),
        el("button", { class: "btn", id: "ctfd-team", type: "button", onclick: (e) => run(e, get(true)) }, "get the team's, and choose"),
        el("button", { class: "btn", type: "button", onclick: forget }, "disconnect")),
      told)
  }
  api("/api/sync/ctfd").then(draw, (error) => node.replaceChildren(el("p", { class: "field-error" }, error.message)))
  return node
}
