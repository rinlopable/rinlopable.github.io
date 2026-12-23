// The welcome: what you can do here, with an example each. Not a tour: one list,
// shown on an empty home until it is put away, and always reachable from help.
import { art, drawing, el, remember } from "./ui.js"

const KEY = "studio-welcomed"

const STEPS = [
  ["crypto", "record something you solved", "you cracked “baby rsa” on cryptohack: name it, pick the platform, done.", "#/record/practice"],
  ["page", "write about it", "a private draft that saves itself. nobody sees it until you publish and push.", "#/new"],
  ["misc", "bring what you already wrote", "drop a markdown, word or pdf file. it becomes drafts you check first.", "#/import"],
  ["web", "keep an eye on a ctf", "“lantern ctf, next saturday”. a private watchlist, with reminders.", "#/calendar/upcoming"],
  ["window", "put it on your website", "publish, then run the commands on the publishing page yourself.", "#/publishing"],
]

export const steps = (leave) =>
  el("div", { class: "welcome-steps" },
    el("ul", { class: "choices" }, STEPS.map(([icon, title, example, to]) =>
      el("li", {}, el("a", { href: to, onclick: leave }, drawing("icon", art.icons[icon]), el("span", {}, el("b", {}, title), el("small", {}, example)))))),
    el("p", { class: "hint" }, "not sure? press + create and pick the sentence that fits. the ? on a page explains that page. help has every step."))

/** only a place with nothing in it yet is greeted. yours, with records, is left as it is */
export function welcomeCard(data) {
  if (remember.get(KEY, false) || data.writing.length || data.numbers?.total || data.numbers?.played) return null
  const card = el("section", { class: "welcome" },
    el("h2", {}, "new here? hi ^^"),
    el("p", { class: "soft" }, "this is your own little desk for your ctf portfolio. five things you can do:"),
    steps(),
    el("button", { class: "btn", type: "button", onclick: () => { remember.set(KEY, true); card.remove() } }, "got it, hide this"))
  return card
}
