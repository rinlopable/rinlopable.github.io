/*
  What a field of data/site-content.json is called on the page. The technical path
  stays available beside it, for when the file is edited by hand.
*/
const EXACT: Record<string, string> = {
  "": "Website content",
  "site.title": "Site title",
  "site.author": "Display name",
  "site.description": "Site description",
  profiles: "Profiles",
  header: "Header links",
  "footer.credit": "Footer name after ©",
  "footer.links": "Footer links",
  "home.heading": "Homepage heading",
  "home.definition.word": "The word you can open",
  "home.definition.meaning": "What the word opens",
  "home.bio": "Introduction",
  "home.aside": "Line after the introduction",
  "home.links": "Homepage links",
  "home.sections": "Homepage sections",
  "home.recent.heading": "Recent write-ups heading",
  "home.recent.more": "Link to all write-ups",
  "home.recent.empty": "Recent write-ups empty line",
  "home.recent.count": "Number of recent write-ups",
  "home.stats.heading": "Public numbers heading",
  "pages.missing.description": "Page not found: description",
  "pages.missing.line": "Page not found: line under the cat",
  "projects.order": "Project order",
  "stats.radar": "Public radar chart",
  "stats.categories": "Public category list",
  "stats.platforms": "Public platform list",
  "stats.competitions": "Public competition list",
  "stats.total": "Total solve counts",
  "social.title": "Sharing title",
  "social.description": "Sharing description",
  "social.tagline": "Line on the drawn social card",
  "social.image": "Sharing picture",
}

const LISTS: [string, string][] = [["header", "Header link"], ["footer.links", "Footer link"], ["home.links", "Homepage link"], ["profiles", "Profile"]]
const PART: Record<string, string> = { label: "name", href: "destination", profile: "profile", show: "shown or hidden", id: "identifier" }
const CARD: Record<string, string> = { me: "About you", school: "School", ctf: "Capture the flag", math: "Logo" }
const CARD_PART: Record<string, string> = {
  word: "word in the text", label: "name for screen readers", name: "name", note: "small note", title: "title",
  text: "line", "link.label": "link text", "link.href": "link destination", examples: "examples", button: "button",
}
const PAGE: Record<string, string> = { writeups: "Write-ups page", projects: "Projects page", tags: "Tags page" }

export function fieldName(path: string): string {
  if (EXACT[path]) return EXACT[path]
  for (const [list, name] of LISTS) {
    const found = path.match(new RegExp(`^${list.replace(".", "\\.")}\\.(\\d+)(?:\\.(\\w+))?$`))
    if (found) return `${name} ${Number(found[1]) + 1}${found[2] ? ` — ${PART[found[2]] ?? found[2]}` : ""}`
  }
  const card = path.match(/^home\.cards\.(\w+)(?:\.(.+?))?(?:\.\d+)?$/)
  if (card && CARD[card[1]]) return `${CARD[card[1]]} card${card[2] ? ` — ${CARD_PART[card[2]] ?? card[2]}` : ""}`
  const page = path.match(/^pages\.(\w+)\.(description|empty)$/)
  if (page && PAGE[page[1]]) return `${PAGE[page[1]]}: ${page[2] === "empty" ? "empty line" : "description"}`
  const section = path.match(/^home\.sections\.(\d+)/)
  if (section) return `Homepage section ${Number(section[1]) + 1}`
  // something new: its words are better than nothing
  return path.replace(/\.(\d+)/g, (_, n) => ` ${Number(n) + 1}`).replaceAll(".", " — ")
}
