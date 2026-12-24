// Where everything is: the groups of the sidebar, and which of them a route belongs to.
// No page here, so tests can read it.

/** name, icon, route */
export const GROUPS = [
  ["workspace", [["home", "trophy", "#/"], ["write-ups", "page", "#/writeups"], ["import", "misc", "#/import"], ["media", "forensics", "#/media"]]],
  ["ctf", [["competitions", "pwn", "#/competitions"], ["practice", "crypto", "#/practice"], ["upcoming", "web", "#/calendar/upcoming"], ["activity", "calendar", "#/calendar"], ["statistics", "chart", "#/statistics"]]],
  ["website", [["projects", "rev", "#/site/projects"], ["site editor", "brush", "#/site"], ["publishing", "web", "#/publishing"]]],
  ["system", [["settings", "gear", "#/settings"], ["backups", "box", "#/backups"], ["help", "ask", "#/help"]]],
]

/** what stays one tap away on a phone. the rest is behind "all" */
export const PHONE = ["home", "write-ups", "practice"]

// the first that fits wins, so the longer of two routes comes first
const ROUTES = [
  [/^#\/(writeups|batch|new|edit|history|review|unpublish|quick|capture)(\/|$)/, "write-ups"],
  [/^#\/publishing(\/|$)/, "publishing"],
  [/^#\/import(\/|$)/, "import"],
  [/^#\/media(\/|$)/, "media"],
  [/^#\/competitions?(\/|$)/, "competitions"],
  [/^#\/(practice|platform|record\/(practice|archive))(\/|\?|$)/, "practice"],
  [/^#\/record\/competition(\?|$)/, "competitions"],
  [/^#\/calendar\/upcoming(\/|$)/, "upcoming"],
  [/^#\/calendar(\/|$)/, "activity"],
  [/^#\/statistics(\/|$)/, "statistics"],
  [/^#\/site\/projects?(\/|$)/, "projects"],
  [/^#\/site(\/|$)/, "site editor"],
  [/^#\/settings(\/|$)/, "settings"],
  [/^#\/backups(\/|$)/, "backups"],
  [/^#\/help(\/|$)/, "help"],
]

export const pageOf = (route) => ROUTES.find(([pattern]) => pattern.test(route))?.[1] ?? "home"

/** the groups you folded, out of what the browser kept. anything odd counts as nothing folded */
export function foldedFrom(kept) {
  try {
    const names = JSON.parse(kept ?? "[]")
    return new Set(GROUPS.map(([group]) => group).filter((group) => Array.isArray(names) && names.includes(group)))
  } catch {
    return new Set()
  }
}
