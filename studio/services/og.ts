/* The social card, drawn by the same code the website builds with. Nothing is saved. */
import config from "../../astro.config"
import { CATEGORY_KEYS, type Category } from "../../src/lib/categories"
import { fitTitle, renderOg } from "../../src/lib/og"
import { Invalid } from "./backup"

export async function previewOg(input: { title?: unknown; category?: unknown; event?: unknown }) {
  const title = String(input.title ?? "").trim()
  const event = String(input.event ?? "").trim()
  const category = String(input.category ?? "") as Category
  if (!title || !(CATEGORY_KEYS as string[]).includes(category)) throw new Invalid("the card needs a title and a category")
  const png = await renderOg({ kind: "post", title, category, event }, new URL(config.site!).host)
  return { png: png.toString("base64"), fit: await fitTitle(title, event) }
}
