import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import sharp from "sharp"
import { getWriteups } from "@/lib/content"
import { OG_HEIGHT, OG_WIDTH } from "@/lib/og-size"
import { coverFile, getProjects } from "@/lib/projects"
import content from "@/lib/site-content"
import { renderOg, type OgCard } from "@/lib/og"
import type { APIRoute, GetStaticPaths } from "astro"

export const getStaticPaths = (async () => {
  // drafts are only ever included while running locally
  const items = await getWriteups({ drafts: true })
  const cards: [string, OgCard, string?][] = [
    ["default", { kind: "home" }],
    // a project with a cover is shared as its cover, the others get a drawn card
    ...(await getProjects()).map((p): [string, OgCard, string?] => [
      `projects/${p.id}`,
      { kind: "project", title: p.data.name, event: p.data.stack?.join(" · ") || p.data.description },
      coverFile(p)?.slice(1),
    ]),
    ...items.map((item): [string, OgCard] => [
      item.id,
      { kind: "post", title: item.title, category: item.categories[0], event: item.group.name },
    ]),
  ]
  if (import.meta.env.DEV) {
    // made up, to check that a very long title still fits
    cards.push(["_preview/long", {
      kind: "post",
      title: "Yet Another Broken RSA: Recovering Primes From a Very Leaky Oracle",
      category: "crypto",
      event: "National Cyber Security Competition for University Students 2026 – Final Round",
    }])
  }
  return cards.map(([slug, card, picture]) => ({ params: { slug }, props: { card, picture } }))
}) satisfies GetStaticPaths

// a picture used as the card as it is, cropped to the shape of one
const own = (path: string) => sharp(readFileSync(resolve(process.cwd(), path))).resize(OG_WIDTH, OG_HEIGHT, { fit: "cover" }).png().toBuffer()

export const GET: APIRoute<{ card: OgCard; picture?: string }> = async ({ props, site }) => {
  // the home card may be your own picture, chosen on studio's site page
  const picture = props.card.kind === "home" ? content.social.image : props.picture
  const png = picture ? await own(picture) : await renderOg(props.card, new URL(site as URL).host)
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } })
}
