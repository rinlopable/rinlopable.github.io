/*
  What data/site-content.json may hold. The website reads it through here when it
  is built, and studio checks every change with the same rules before writing.
  Everything is plain text: it is always put on the page as text, never as HTML.
*/
import { z } from "astro/zod"

/** the pages that are always there. write-ups and platform pages are added by studio */
export const PAGES = ["/", "/writeups", "/projects", "/tags", "/solved", "/rss.xml"]
/** what a page of the website can be reached without */
export const ESSENTIAL = ["/writeups", "/projects"]
export const CARDS = ["me", "school", "ctf", "math"] as const
export const SECTIONS = ["links", "activity", "writeups", "stats"] as const

/** an address on this website, or a secure one elsewhere. nothing else: no javascript:, data: or //host */
export function isHref(value: string) {
  if (/[\s\\\u0000-\u001f<>"'`]/.test(value)) return false
  if (value.startsWith("/")) return !value.startsWith("//") && !value.split(/[?#]/)[0].split("/").includes("..")
  if (value.startsWith("mailto:")) return /^mailto:[^@?]+@[^@?]+\.[a-z]{2,}$/i.test(value)
  if (!value.startsWith("https://")) return false
  try {
    const url = new URL(value)
    return url.hostname.includes(".") && !url.username && !url.password
  } catch {
    return false
  }
}

const plain = (max: number) => z.string().max(max, `at most ${max} characters`).refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v), "has characters that cannot be shown")
const needed = (max: number) => plain(max).refine((v) => v.trim() !== "", "cannot be empty")
const href = z.string().max(500).refine(isHref, "use a page on this site such as /writeups, or an address starting with https://")

const link = z.strictObject({ label: needed(40), href: href.optional(), profile: z.string().max(40).optional(), show: z.boolean() })
  .refine((l) => (l.href === undefined) !== (l.profile === undefined), "a link goes to one address or one profile")

const card = z.strictObject({ word: needed(40), label: needed(60), title: needed(80), text: plain(160), link: z.strictObject({ label: needed(60), href }) })
const page = z.strictObject({ description: needed(200), empty: needed(120) })

export const schema = z.strictObject({
  version: z.literal(1),
  site: z.strictObject({ title: needed(60), author: needed(60), description: needed(200) }),
  profiles: z.array(z.strictObject({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), label: needed(40), href: href.refine((v) => v.startsWith("https://") || v.startsWith("mailto:"), "a profile is somewhere else: https:// or mailto:") })).max(20),
  header: z.array(link).max(12),
  footer: z.strictObject({ credit: needed(60), links: z.array(link).max(20) }),
  home: z.strictObject({
    heading: needed(60),
    definition: z.strictObject({ word: needed(60), meaning: needed(200) }),
    bio: needed(600),
    aside: plain(600),
    cards: z.strictObject({
      me: z.strictObject({ word: needed(40), label: needed(60), name: needed(60), note: plain(160) }),
      school: card,
      ctf: card,
      math: z.strictObject({ word: needed(40), label: needed(60), title: needed(80), text: plain(160), examples: z.array(needed(60)).min(1).max(12), button: needed(40) }),
    }),
    links: z.array(link).max(12),
    sections: z.array(z.strictObject({ id: z.enum(SECTIONS), show: z.boolean() })).length(SECTIONS.length),
    recent: z.strictObject({ heading: needed(60), more: needed(40), empty: needed(120), count: z.number().int().min(1).max(20) }),
    stats: z.strictObject({ heading: needed(60) }),
  }),
  pages: z.strictObject({
    writeups: page,
    projects: page,
    tags: page,
    missing: z.strictObject({ description: needed(200), line: needed(120) }),
  }),
  projects: z.strictObject({ order: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/)).max(200) }),
  stats: z.strictObject({ radar: z.boolean(), categories: z.boolean(), platforms: z.boolean(), competitions: z.boolean(), total: z.boolean() }),
  social: z.strictObject({
    title: plain(70),
    description: plain(200),
    tagline: needed(60),
    /** "" for the drawn card, or a picture studio put there */
    image: z.string().regex(/^(data\/site-media\/[a-z0-9-]+\.(png|jpg|webp))?$/),
  }),
}).superRefine((content, ctx) => {
  const say = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message })
  const ids = content.profiles.map((p) => p.id)
  if (new Set(ids).size !== ids.length) say(["profiles"], "two profiles have the same id")
  for (const [path, list] of [[["header"], content.header], [["footer", "links"], content.footer.links], [["home", "links"], content.home.links]] as const) {
    list.forEach((l, i) => l.profile !== undefined && !ids.includes(l.profile) && say([...path, i], `there is no profile "${l.profile}"`))
  }
  if (new Set(content.home.sections.map((s) => s.id)).size !== SECTIONS.length) say(["home", "sections"], "each section is listed once")
  // the words in the bio that open a card
  const used = [...content.home.bio.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1])
  for (const name of used) if (!(CARDS as readonly string[]).includes(name)) say(["home", "bio"], `{${name}} is not a card. use ${CARDS.map((c) => `{${c}}`).join(", ")}`)
  if (new Set(used).size !== used.length) say(["home", "bio"], "each card can be used once")
})

export type Content = z.infer<typeof schema>
export type Link = Content["header"][number]

export type Problem = { path: string; message: string }
export function check(input: unknown): { content?: Content; problems: Problem[] } {
  const result = schema.safeParse(input)
  if (result.success) return { content: result.data, problems: [] }
  return { problems: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }
}

/**
 * a page's address ends in a slash: the host redirects the other spelling.
 * files, other sites, anchors and anything after ? or # are left as written
 */
export function pageHref(href: string) {
  if (!href.startsWith("/") || href.startsWith("//")) return href
  const [, path, rest] = href.match(/^([^?#]*)(.*)$/s)!
  // a tag may be named like a file, such as node.js
  if (path.endsWith("/") || !path.startsWith("/tags/") && /\.(css|gif|html|ico|ics|jpe?g|js|json|mp4|pdf|png|svg|txt|webmanifest|webp|woff2?|xml|zip)$/i.test(path)) return href
  return `${path}/${rest}`
}

/** a link with its address filled in from the profile it names */
export const resolved = (content: Content, links: Link[]) =>
  links.filter((l) => l.show).map((l) => ({ label: l.label, href: pageHref(l.href ?? content.profiles.find((p) => p.id === l.profile)!.href) }))

export const external = (to: string) => to.startsWith("https://") || to.startsWith("http://")
