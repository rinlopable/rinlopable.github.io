import type { SvgComponent } from "astro/types"
import GitHub from "@/assets/icons/github.svg"
import RSS from "@/assets/icons/rss.svg"
import { TIME_ZONE } from "@/lib/time"

export const SITE = {
  title: "rinverse",
  description: "a lil bit of everything? mostly ctf write-ups, cryptography, and things i find interesting :)",
  locale: "en-US",
  timeZone: TIME_ZONE,
  author: "regina",
  dir: "ltr",
} as const

export const NAVIGATION = [
  { href: "/writeups", label: "writeups" },
  { href: "/projects", label: "projects" },
  { href: "/tags", label: "tags" },
]

export const SOCIALS: { href: string; label: string; icon?: SvgComponent }[] = [
  { href: "https://github.com/rinlopable", label: "GitHub", icon: GitHub },
  { href: "https://www.linkedin.com/in/regina-putri-642665281/", label: "LinkedIn" },
  { href: "/rss.xml", label: "RSS", icon: RSS },
]