import { SITE } from "@/consts"
import { getWriteups } from "@/lib/content"
import rss from "@astrojs/rss"
import type { APIContext } from "astro"

export async function GET(context: APIContext) {
  const items = await getWriteups()
  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site!,
    items: items
      .map(({ title, href, group, entry: { data } }) => ({
        title,
        description: data.description ?? `${title} — a ${group.name} write-up.`,
        pubDate: (data.date ?? data.imported)!,
        link: `${href}/`,
      }))
      .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime()),
  })
}
