import type { SvgComponent } from "astro/types"
import GitHub from "@/assets/icons/github.svg"
import RSS from "@/assets/icons/rss.svg"

export const SITE = {
  title: "rinverse",
  description: "a lil bit of everything? mostly ctf write-ups, cryptography, and things i find interesting :)",
  locale: "en-US",
  dir: "ltr",
  defaultPageImage: "/static/opengraph-image.png",
  defaultPostImage: "/static/1200x630.png",
} as const

export const NAVIGATION = [
  { href: "/blog", label: "writeups" },
  { href: "/projects", label: "projects" },
  { href: "/tags", label: "tags" },
]

export const SOCIALS: { href: string; label: string; icon: SvgComponent }[] = [
  { href: "https://github.com/rinlopable", label: "GitHub", icon: GitHub },
  { href: "/rss.xml", label: "RSS", icon: RSS },
]