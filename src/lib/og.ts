// Social preview images, drawn at build time. satori lays out the text (as
// paths, so no font is needed to view the result) and sharp makes the PNG.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import satori from "satori"
import sharp from "sharp"
import { CATEGORIES, type Category } from "./categories"
import { OG_HEIGHT, OG_WIDTH } from "./og-size"
import { iconShapes } from "./pixel-art"
import content from "./site-content"


export type OgCard =
  | { kind: "home"; title?: string; tagline?: string }
  | { kind: "post"; title: string; category: Category; event: string }
  | { kind: "project"; title: string; event: string }

const color = { bg: "#111111", fg: "#eeeeee", dim: "#b4b4b4", lav: "#c4a8ec", line: "#4a3f60" }

const file = (path: string) => readFileSync(resolve(process.cwd(), path))
const font = (family: string, weight: 400 | 600, subset = "latin") =>
  file(`node_modules/@fontsource/ibm-plex-${family}/files/ibm-plex-${family}-${subset}-${weight}-normal.woff`)

let loaded: ReturnType<typeof load> | undefined
const fonts = () => (loaded ??= load())

const load = () =>
  ([400, 600] as const)
    .flatMap((weight) => [
      { name: "Plex", weight, data: font("sans", weight) },
      { name: "PlexExt", weight, data: font("sans", weight, "latin-ext") },
    ])
    .concat({ name: "PlexMono", weight: 400, data: font("mono", 400) })

type Style = Record<string, string | number>
type Node = { type: string; props: Record<string, unknown> }

const box = (style: Style, ...children: (Node | string)[]): Node => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children: children.length === 1 ? children[0] : children },
})

/* pixel art goes in as SVG images, at whole multiples of its grid */
const art = (svg: string, width: number, height: number, style: Style = {}): Node => ({
  type: "img",
  props: { src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, width, height, style },
})

const svg = (viewBox: string, width: number, height: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}" shape-rendering="crispEdges">${body}</svg>`

/** the website's own cat, standing still: no heart, eyes open */
export function catSvg() {
  const source = file("src/components/CatArt.astro").toString()
  const drawing = source.match(/<svg[\s\S]*<\/svg>/)?.[0]
  if (!drawing) throw new Error("no drawing found in CatArt.astro")
  return drawing
    .replace(/<g class="cat-(?:heart|happy-eyes)">[\s\S]*?<\/g>/g, "")
    .replace(/<slot[^>]*\/>/g, "")
    .replace("<svg", '<svg width="336" height="364"')
}

const icon = (name: Category) => {
  const { width, height, paths } = iconShapes(name, 24)
  const body = paths
    .map(({ d, fill, opacity }) => `<path d="${d}" fill="${fill}" opacity="${opacity ?? 1}"/>`)
    .join("")
  return art(svg(`0 0 ${width} ${height}`, 48, 48, body), 48, 48)
}

const spark = (left: number, top: number, unit: number) =>
  art(
    svg("0 0 5 5", unit * 5, unit * 5, `<path fill="${color.lav}" d="M2 0h1v2h2v1H3v2H2V3H0V2h2z"/>`),
    unit * 5,
    unit * 5,
    { position: "absolute", left, top, opacity: 0.55 },
  )

/** the ✧ next to the name, drawn so it does not depend on a font having it */
const sparkle = (size: number, style: Style = {}) =>
  art(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="${size}" height="${size}"><path fill="${color.lav}" fill-rule="evenodd" d="M10 0Q11.6 8.4 20 10Q11.6 11.6 10 20Q8.4 11.6 0 10Q8.4 8.4 10 0ZM10 5.5Q9.2 9.2 5.5 10Q9.2 10.8 10 14.5Q10.8 10.8 14.5 10Q10.8 9.2 10 5.5Z"/></svg>`,
    size,
    size,
    style,
  )

const dashes = () => {
  const body = Array.from({ length: 36 }, (_, i) => `<rect x="${i * 30}" width="18" height="6" fill="${color.line}"/>`).join("")
  return art(svg("0 0 1056 6", 1056, 6, body), 1056, 6, { position: "absolute", left: 72, top: 534 })
}

/* the text column */
const COLUMN = 660
const COLUMN_HEIGHT = 392
const GAP = 26
const BADGE = 70
const SIZES = [100, 88, 72, 60, 52, 46, 40]
const LINE = 1.12

const titleStyle = (size: number): Style => ({
  fontSize: size,
  fontWeight: 600,
  letterSpacing: -0.035 * size,
  lineHeight: LINE,
  color: color.fg,
})

const measure = async (node: Node, limit: { width: number } | { height: number }) => {
  const out = await satori(node as never, { ...limit, fonts: fonts() })
  const [, width, height] = out.match(/<svg width="([\d.]+)" height="([\d.]+)"/) ?? []
  return { width: Number(width), height: Number(height) }
}

const eventStyle: Style = { fontSize: 32, lineHeight: 1.25, color: color.dim }

/** the largest size at which the whole title fits, with no word broken */
export async function fitTitle(title: string, event: string) {
  const eventHeight = Math.min(80, (await measure(box(eventStyle, event), { width: COLUMN })).height)
  const room = COLUMN_HEIGHT - BADGE - eventHeight - GAP * 2
  for (const size of SIZES) {
    const words = await Promise.all(
      title.split(/\s+/).map((word) => measure(box(titleStyle(size), word), { height: size * 2 })),
    )
    if (words.some((word) => word.width > COLUMN)) continue
    const { height } = await measure(box({ ...titleStyle(size), textWrap: "balance" }, title), { width: COLUMN })
    if (height <= room) return { size, lines: Math.round(height / (size * LINE)), cut: false }
  }
  // far beyond any challenge name: keep what fits and end with an ellipsis
  const size = SIZES.at(-1) as number
  return { size, lines: Math.floor(room / (size * LINE)), cut: true }
}

const logo = () => art(file("src/assets/og/logo.svg").toString(), 56, 52)

const brand = (withName: boolean) =>
  box(
    { position: "absolute", left: 72, top: 54, alignItems: "center" },
    logo(),
    ...(withName
      ? [
          box({ marginLeft: 14, fontSize: 34, fontWeight: 600, letterSpacing: -1, color: color.fg }, content.site.title),
          sparkle(24, { marginLeft: 8 }),
        ]
      : []),
  )

async function column(card: OgCard) {
  const style: Style = {
    position: "absolute",
    left: 72,
    top: 124,
    width: COLUMN,
    height: COLUMN_HEIGHT,
    flexDirection: "column",
    justifyContent: "center",
  }

  if (card.kind === "home") {
    return box(
      style,
      box(
        { alignItems: "flex-start" },
        box(titleStyle(120), card.title ?? content.site.title),
        sparkle(60, { marginLeft: 16, marginTop: 28 }),
      ),
      box({ marginTop: 32, fontSize: 32, color: color.dim }, card.tagline ?? content.social.tagline),
    )
  }

  const { size, lines, cut } = await fitTitle(card.title, card.event)
  return box(
    style,
    box(
      { ...titleStyle(size), ...(cut ? { display: "block", lineClamp: lines } : { textWrap: "balance" }) },
      card.title,
    ),
    box(
      {
        alignSelf: "flex-start",
        alignItems: "center",
        marginTop: GAP,
        height: BADGE,
        padding: "0 24px 0 14px",
        border: `3px solid ${color.line}`,
        fontSize: 32,
        color: color.lav,
      },
      ...(card.kind === "post" ? [icon(card.category), box({ marginLeft: 14 }, CATEGORIES[card.category])] : [box({ marginLeft: 10 }, "project")]),
    ),
    box({ ...eventStyle, display: "block", lineClamp: 2, marginTop: GAP }, card.event),
  )
}

export async function renderOg(card: OgCard, domain: string) {
  const tree = box(
    {
      position: "relative",
      width: OG_WIDTH,
      height: OG_HEIGHT,
      background: color.bg,
      fontFamily: "Plex, PlexExt",
    },
    brand(card.kind !== "home"),
    await column(card),
    dashes(),
    box({ position: "absolute", left: 72, top: 564, fontFamily: "PlexMono", fontSize: 24, color: color.dim }, domain),
    art(catSvg(), 336, 364, { position: "absolute", left: 788, top: 176 }),
    spark(800, 96, 6),
    spark(1096, 168, 4),
    spark(1040, 60, 3),
    spark(760, 300, 3),
  )
  const out = await satori(tree as never, { width: OG_WIDTH, height: OG_HEIGHT, fonts: fonts() })
  return sharp(Buffer.from(out)).png({ compressionLevel: 9 }).toBuffer()
}
