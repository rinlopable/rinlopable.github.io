import { SITE, SOCIALS } from "@/consts"

export const author = (site: URL) => ({
  "@type": "Person",
  name: SITE.author,
  url: site.href,
  sameAs: SOCIALS.map((social) => social.href).filter((href) => href.startsWith("https://")),
})

/** safe inside a <script>: nothing in a title can close the tag */
export const jsonLd = (data: object) =>
  JSON.stringify({ "@context": "https://schema.org", ...data }).replaceAll("<", "\\u003c")
