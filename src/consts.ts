import content from "./lib/site-content"
import { pageHref, resolved } from "./lib/site-schema"

// the words and links are in data/site-content.json, edited in studio's site page
export const SITE = {
  title: content.site.title,
  description: content.site.description,
  locale: "en-US",
  author: content.site.author,
  dir: "ltr",
} as const

/** every header link, hidden ones too: breadcrumbs still use their names */
export const SECTION_LINKS = content.header.flatMap((l) => (l.href ? [{ href: pageHref(l.href), label: l.label }] : []))
export const NAVIGATION = resolved(content, content.header)
export const SOCIALS = resolved(content, content.footer.links)