import { CATEGORIES } from "./categories"
import type { Writeup } from "./content"

/**
 * One line about a write-up, for search results, link previews and the feed.
 * The frontmatter `description` wins. The fallback only uses names, never the
 * text of the write-up, so no flag or code can end up in it.
 */
export function describe({ title, categories, group, entry }: Writeup) {
  if (entry.data.description) return entry.data.description
  const category = CATEGORIES[categories[0]]
  return group.kind === "independent"
    ? `${title}: one of my ${category} write-ups.`
    : `how i solved ${title}, a ${category} challenge from ${group.name}.`
}
