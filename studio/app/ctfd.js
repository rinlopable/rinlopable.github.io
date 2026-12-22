// Reading your solves from a competition's own CTFd site. The token goes to studio once, and is never shown or kept here.
import { act, api, count, el, send } from "./ui.js"

const hostOf = (url) => { try { return new URL(url).host } catch { return "" } }

/** `got` receives who solved what. it still goes through the table and the review */
export function ctfdPanel(event, got) {
  const node = el("section", { class: "ctfd" })
  const told = el("p", { class: "hint", role: "status" })
  const say = (text, problem) => { told.textContent = text; told.className = problem ? "field-error" : "hint" }
  const run = (e, task) => act(e.currentTarget ?? e.target, "", async () => {
    say("")
    try { await task() } catch (error) {
      say(error.message, true)
      if (error.status !== 401) draw(await api("/api/sync/ctfd"))
    }
  })

  function draw(status) {
    if (status.connected && status.event === event.id) return connected(status)
    const url = el("input", { id: "ctfd-url", value: event.url ? `https://${hostOf(event.url)}` : "", placeholder: "https://ctf.example.org", autocomplete: "off", oninput: () => where() })
    const token = el("input", { id: "ctfd-token", type: "password", autocomplete: "off", spellcheck: "false" })
    const goes = el("p", { class: "hint" })
    const where = () => {
      const host = hostOf(url.value)
      goes.textContent = !host ? "write the address of the site first." : `the token goes to ${host}, and to nobody else.${event.url && hostOf(event.url) !== host ? ` that is not the site you saved for this competition (${hostOf(event.url)}). is it right?` : ""}`
    }
    where()
    node.replaceChildren(el("h2", {}, "from its ctfd site"),
      el("p", { class: "soft" }, "make an access token on the site: settings, then access tokens. studio keeps it in memory only, and forgets it when you lock, stop studio, or do nothing for half an hour."),
      el("form", { class: "form", onsubmit: (e) => { e.preventDefault(); run({ target: node.querySelector("#ctfd-connect") }, async () => {
        const body = { event: event.id, url: url.value, token: token.value }
        token.value = ""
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
      got(found)
    }
    node.replaceChildren(el("h2", {}, "from its ctfd site"),
      el("p", {}, "connected to ", el("b", {}, status.host), status.name ? ` as ${status.name}.` : "."),
      el("div", { class: "mini-actions" },
        el("button", { class: "btn lav", id: "ctfd-mine", type: "button", onclick: (e) => run(e, get(false)) }, "get my solves"),
        el("button", { class: "btn", id: "ctfd-team", type: "button", onclick: (e) => run(e, get(true)) }, "get the team's, and choose"),
        el("button", { class: "btn", type: "button", onclick: (e) => run(e, async () => { draw(await send("/api/sync/ctfd/forget", {})); say("disconnected. the token is gone.") }) }, "disconnect")),
      told)
  }
  api("/api/sync/ctfd").then(draw, (error) => node.replaceChildren(el("p", { class: "field-error" }, error.message)))
  return node
}
