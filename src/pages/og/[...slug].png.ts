import { getWriteups } from "@/lib/content"
import { renderOg, type OgCard } from "@/lib/og"
import type { APIRoute, GetStaticPaths } from "astro"

export const getStaticPaths = (async () => {
  // drafts are only ever included while running locally
  const items = await getWriteups({ drafts: true })
  const cards: [string, OgCard][] = [
    ["default", { kind: "home" }],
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
  return cards.map(([slug, card]) => ({ params: { slug }, props: { card } }))
}) satisfies GetStaticPaths

export const GET: APIRoute<{ card: OgCard }> = async ({ props, site }) =>
  new Response(new Uint8Array(await renderOg(props.card, new URL(site as URL).host)), {
    headers: { "Content-Type": "image/png" },
  })
