// Publishing: what waits for you to push, and what the live website has. Studio
// only writes files: every git command here is for you to run.
import { act, ago, api, confirmation, count, el, $, go, notice, send, when } from "./ui.js"

/** how one write-up stands, in the fewest words that are still true */
export function stateOf(a) {
  if (a.state === "draft") return a.live?.state === "online" ? ["still online", "warn"] : ["private draft", "draft"]
  if (a.state === "unpublishing") return a.live?.state === "gone" ? ["gone from the site", "ok"] : ["unpublished here, not pushed", "warn"]
  if (a.live?.state === "same") return ["verified live", "ok"]
  if (a.live?.state === "different") return ["live version differs", "warn"]
  if (a.state === "waiting") return ["waiting to push", "warn"]
  if (a.live?.state === "missing") return ["not on the live site", "warn"]
  return [a.saidPushed ? "pushed, you said" : "published here", "here"]
}
export const statePill = (a) => {
  const [text, tone] = stateOf(a)
  return el("span", { class: `pill state-${tone}` }, text)
}

const MEANS = {
  same: "the live site was built from exactly this version.",
  different: "the live site has another version. push it, wait for the build, then check again.",
  missing: "the live site does not have it. it may not be pushed, or github is still building.",
  online: "it is still on the live site. push the removal, wait for the build, then check again.",
  gone: "it is not on the live site any more.",
  unknown: "the page answers, but the site does not say which version it has. that starts after your next push.",
  unreachable: "the website could not be reached. nothing is known either way.",
}

function copyable(line) {
  const button = el("button", { class: "btn small", type: "button", onclick: async () => {
    await navigator.clipboard.writeText(line)
    notice("copied.")
  } }, "copy")
  return el("li", {}, el("code", { class: "grow", tabindex: "0" }, line), button)
}

export async function publishingPage() {
  const data = await api("/api/publishing")
  if (location.hash !== "#/publishing") return
  const published = data.articles.filter((a) => a.state !== "draft" || a.live?.state === "online")
  const drafts = data.articles.filter((a) => a.state === "draft" && a.live?.state !== "online")
  const changes = data.articles.filter((a) => a.changes)

  const ask = (ids, label, cls = "btn") => el("button", { class: cls, type: "button", onclick: (e) => act(e.target, "asking your website…", async () => {
    await send("/api/publishing/check", { ids })
    await publishingPage()
  }) }, label)

  const pushed = el("button", { class: "btn", type: "button", id: "mark-pushed", onclick: (e) => act(e.target, "", async () => {
    const sure = await confirmation("did git push finish?", "studio cannot see git, so it takes your word. these files stop being listed. it does not mean they are online yet.", "yes, i pushed")
    if (!sure) return
    const { marked, left } = await send("/api/publishing/pushed", { files: data.pending.map(({ path, sha }) => ({ path, sha })), confirm: true })
    await publishingPage()
    notice(left ? `${count(marked, "file")} marked. ${left} changed meanwhile and still wait.` : "noted. next: check the live site in a few minutes.")
  }) }, "i pushed these")

  const heldBack = data.held.length > 0 && el("p", { class: "hint" }, `left out, because it says it is a draft: ${data.held.join(", ")}`)
  const waiting = data.pending.length
    ? el("section", { id: "to-push" }, el("h2", {}, "waiting for you to push", el("small", {}, count(data.pending.length, "file"))),
        el("p", { class: "soft" }, "written on this computer. run these in PowerShell, in the project folder, one at a time."),
        data.noted.length > 0 && el("p", { class: "notice problem" }, `an html comment is in ${data.noted.join(", ")}. it does not show on the page, but anyone can read it in the page source. if it is a private note, take it out before you commit.`),
        el("ol", { class: "commands" }, data.commands.map(copyable)),
        el("p", { class: "hint" }, "the commit names these files only, so other things you had staged stay staged. “git push” sends every commit you have not pushed yet, older ones too."),
        el("details", {}, el("summary", {}, "if a command fails"), el("ul", { class: "can" },
          el("li", {}, "“did not match any files”: that file was never committed and is gone now. take its name out of both commands."),
          el("li", {}, "“rejected” on push: github has something you do not. run “git pull” first, then push again."),
          el("li", {}, "not sure what a file is: open “git status” and leave out what you do not want yet."))),
        heldBack,
        el("details", {}, el("summary", {}, `the ${count(data.pending.length, "file")}`),
          el("ul", { class: "files" }, data.pending.map((p) => el("li", {}, el("span", { class: "pill" }, p.change === "add" ? "new" : p.change), el("code", { class: "grow" }, p.path))))),
        el("div", { class: "actions" }, pushed),
        el("p", { class: "hint" }, "“i pushed these” is your own note. studio does not check git or the website when you press it."))
    : el("section", { id: "to-push" }, el("h2", {}, "waiting for you to push"), el("p", { class: "all-good" }, "nothing changed in the public files ^^"), heldBack)

  const row = (a) => el("li", {},
    el("div", { class: "grow" },
      el("a", { class: "title", href: `#/edit/${a.id}` }, a.title),
      el("small", {}, [a.event, a.live && `checked ${ago(a.live.at)}`].filter(Boolean).join(" · ")),
      a.live && a.live.state !== "same" && el("small", { class: "why" }, MEANS[a.live.state], a.live.liveTitle && ` its title there: “${a.live.liveTitle}”.`),
      a.changes && el("small", { class: "why" }, "you have changes that are not published yet.")),
    statePill(a),
    ask([a.id], "check", "btn small"),
    a.changes && el("a", { class: "btn small", href: `#/review/${a.id}` }, "review changes"))

  const site = el("p", { class: "soft", role: "status", id: "words-live" })
  const words = el("section", {}, el("h2", {}, "website words and projects"),
    el("p", { class: "soft" }, "apply them on their own pages. what you applied is listed above with everything else."),
    el("div", { class: "actions" },
      el("a", { class: "btn", href: "#/site" }, "site editor"),
      el("a", { class: "btn", href: "#/site/projects" }, "projects"),
      el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "asking your website…", async () => {
        const { state } = await send("/api/site/online")
        site.textContent = { same: "the website words online match what you applied.", different: "the website words online differ from what you applied.", unknown: "the website does not say which words it has.", unreachable: "the website could not be reached." }[state]
      }) }, "check website words")),
    site)

  $("#main").replaceChildren(el("div", { class: "page publishing" },
    el("header", {}, el("h1", {}, "publishing"),
      el("p", { class: "soft" }, "private on this computer → published here → you push → live. studio never runs git.")),
    el("p", { class: "hint" }, `this list starts at ${when(data.since)}, when studio first looked${data.lastPushed ? `. you last said you pushed ${ago(data.lastPushed)}` : ""}.`),
    el("details", { class: "how" }, el("summary", {}, "what this list can miss"),
      el("p", { class: "hint" }, "studio never reads git. it remembers what your public files looked like and shows what differs. something changed before it first looked, and not pushed then, is not here. “git status” shows everything.")),
    waiting,
    changes.length > 0 && el("section", {}, el("h2", {}, "changes not published", el("small", {}, String(changes.length))),
      el("p", { class: "soft" }, "kept apart from the published article until you apply them."),
      el("ul", {}, changes.map((a) => el("li", {}, el("a", { class: "grow title", href: `#/edit/${a.id}` }, a.title), el("a", { class: "btn small", href: `#/review/${a.id}` }, "review changes"))))),
    el("section", {}, el("h2", {}, "on the website", el("small", {}, String(published.length))),
      published.length > 0 && el("div", { class: "actions" }, ask(published.map((a) => a.id), "check all on the live site", "btn solid"),
        el("a", { class: "back", href: data.site, target: "_blank", rel: "noreferrer" }, "open the website ↗")),
      published.length ? el("ul", { class: "articles" }, published.map(row)) : el("p", { class: "empty" }, "nothing published yet."),
      el("p", { class: "hint" }, "checking only reads your public website. a new build takes a few minutes, and a cached copy can lag about ten.")),
    words,
    el("p", { class: "soft" }, `${count(drafts.length, "private draft")} stay on this computer. `, el("a", { href: "#/writeups" }, "see them")),
  ))
}
