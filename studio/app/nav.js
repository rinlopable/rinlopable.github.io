// Where everything is: the groups of the sidebar, and which of them a route belongs to.
// No page here, so tests can read it.

/** name, icon, route */
export const GROUPS = [
  ["workspace", [["home", "trophy", "#/"], ["write-ups", "notes", "#/writeups"], ["import", "misc", "#/import"], ["media", "forensics", "#/media"]]],
  ["ctf", [["competitions", "pwn", "#/competitions"], ["practice", "crypto", "#/practice"], ["upcoming", "web", "#/calendar/upcoming"], ["activity", "calendar", "#/calendar"], ["statistics", "chart", "#/statistics"]]],
  ["website", [["projects", "rev", "#/site/projects"], ["site editor", "window", "#/site"]]],
  ["system", [["settings", "window", "#/settings"], ["backups", "notes", "#/backups"]]],
]

/** what stays one tap away on a phone. the rest is behind "all" */
export const PHONE = ["home", "write-ups", "competitions", "practice"]

// the first that fits wins, so the longer of two routes comes first
const ROUTES = [
  [/^#\/(writeups|new|edit|history|review|unpublish)(\/|$)/, "write-ups"],
  [/^#\/import(\/|$)/, "import"],
  [/^#\/media(\/|$)/, "media"],
  [/^#\/competitions?(\/|$)/, "competitions"],
  [/^#\/(practice|platform)(\/|$)/, "practice"],
  [/^#\/calendar\/upcoming(\/|$)/, "upcoming"],
  [/^#\/calendar(\/|$)/, "activity"],
  [/^#\/statistics(\/|$)/, "statistics"],
  [/^#\/site\/projects?(\/|$)/, "projects"],
  [/^#\/site(\/|$)/, "site editor"],
  [/^#\/settings(\/|$)/, "settings"],
  [/^#\/backups(\/|$)/, "backups"],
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
