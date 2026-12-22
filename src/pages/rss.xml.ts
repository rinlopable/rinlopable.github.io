import { SITE } from "@/consts"
import { getWriteups } from "@/lib/content"
import { describe } from "@/lib/describe"
import rss from "@astrojs/rss"
import type { APIContext } from "astro"

export async function GET(context: APIContext) {
  const items = await getWriteups()
  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site!,
    items: items
      .map((item) => ({
        title: item.title,
        description: describe(item),
        pubDate: (item.entry.data.date ?? item.entry.data.imported)!,
        link: `${item.href}/`,
      }))
      .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime()),
  })
}
