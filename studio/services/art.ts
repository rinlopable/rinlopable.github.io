/* The site's own pixel cat and icons, drawn from the same sources. */
import { iconShapes, OUTLINE_A, SET_A, TONES, type IconName } from "../../src/lib/pixel-art"
import type { SafeFs } from "../server/safe-fs"

const icon = (name: IconName) => {
  const { width, height, paths } = iconShapes(name, 16)
  const drawn = paths
    .map((p) => `<path d="${p.d}" fill="${p.fill}"${p.opacity ? ` opacity="${p.opacity}"` : ""}/>`)
    .join("")
  return `<svg viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges" aria-hidden="true">${drawn}</svg>`
}

/* The homepage mascot's own styles and behaviour, taken from its component. */
const block = (fs: SafeFs, tag: "style" | "script") =>
  fs.read("art", "src/components/PixelCat.astro").match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? ""

export const catStyles = (fs: SafeFs) => block(fs, "style")
export const catScript = (fs: SafeFs) => new Bun.Transpiler({ loader: "ts" }).transformSync(block(fs, "script"))

/* one more in the same hand, only studio needs it: the statistics page */
const CHART = [
  "................",
  ".o..............",
  ".o.........oooo.",
  ".o.........ohmo.",
  ".o.........ohmo.",
  ".o....oooo.ohmo.",
  ".o....ohmo.ohmo.",
  ".o....ohmo.ohmo.",
  ".oooooohmo.ohmo.",
  ".ohhmoohmo.ohmo.",
  ".ohmmoohmo.ohmo.",
  ".ohmmoommo.ommo.",
  ".oooooooooooooo.",
  "................",
  "................",
  "................",
]
const drawn = (grid: string[]) => {
  const colors: Record<string, string> = { o: OUTLINE_A, h: TONES.crypto.l, m: TONES.crypto.m }
  const cells = grid.flatMap((row, y) => [...row].map((key, x) => (colors[key] ? `<rect x="${x}" y="${y}" width="1" height="1" fill="${colors[key]}"/>` : ""))).join("")
  return `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${cells}</svg>`
}

/* and a little browser window, for the site page */
const WINDOW = [
  "................",
  "................",
  ".oooooooooooooo.",
  ".ohohohoooooooo.",
  ".oooooooooooooo.",
  ".ohhhhhhhhhhhho.",
  ".ohmmmmmmmmmhho.",
  ".ohhhhhhhhhhhho.",
  ".ohmmmmhhmmmmho.",
  ".ohmmmmhhhhhhho.",
  ".ohmmmmhhmmmmho.",
  ".ohhhhhhhhhhhho.",
  ".oooooooooooooo.",
  "................",
  "................",
  "................",
]
/* and a calendar, for activity */
const CALENDAR = [
  "................",
  "...oo......oo...",
  ".oooooooooooooo.",
  ".ommmmmmmmmmmmo.",
  ".ommmmmmmmmmmmo.",
  ".oooooooooooooo.",
  ".ohhhhhhhhhhhho.",
  ".ohmmhmmhmmhhho.",
  ".ohhhhhhhhhhhho.",
  ".ohmmhmmhmmhhho.",
  ".ohhhhhhhhhhhho.",
  ".ohmmhmmhhhhhho.",
  ".ohhhhhhhhhhhho.",
  ".oooooooooooooo.",
  "................",
  "................",
]
/* one each for settings, backups, the site editor, write-ups and help */
const GEAR = [
  "................",
  "......oooo......",
  "..oo..ohho..oo..",
  ".ohhooohhooohho.",
  ".ohhhhhhhhhhhho.",
  "..oohhhoohhhoo..",
  "oooohho..ohhoooo",
  "ohhhho....ohhhho",
  "ohmmho....ohmmho",
  "oooohho..ohhoooo",
  "..oohhhoohhhoo..",
  ".ommmmmmmmmmmmo.",
  ".ommooommooommo.",
  "..oo..ommo..oo..",
  "......oooo......",
  "................",
]
const BOX = [
  "................",
  "................",
  ".oooooooooooooo.",
  ".ohhhhhhhhhhhho.",
  ".ommmmmmmmmmmmo.",
  ".oooooooooooooo.",
  "..ohhhhhhhhhho..",
  "..ohhhoooohhho..",
  "..ohhhohhohhho..",
  "..ohhhoooohhho..",
  "..ohhhhhhhhhho..",
  "..ommmmmmmmmmo..",
  "..oooooooooooo..",
  "................",
  "................",
  "................",
]
const BRUSH = [
  "................",
  "............ooo.",
  "...........ohhmo",
  "..........ohhmo.",
  ".........ohhmo..",
  "........ohhmo...",
  "......ooohmo....",
  ".....ohhooo.....",
  ".....ohhhho.....",
  "....ohmmhho.....",
  "...ommmmho......",
  "..ommmmoo.......",
  ".ooooo..........",
  "................",
  "................",
  "................",
]
const PAGE = [
  "................",
  "..oooooooo......",
  "..ohhhhhhoo.....",
  "..ohhhhhhoho....",
  "..ohmmmmhooo....",
  "..ohhhhhhhho....",
  "..ohmmmmmmho....",
  "..ohhhhhhhho....",
  "..ohmmmmmhho.oo.",
  "..ohhhhhhhoooho.",
  "..ohmmmhhoohhoo.",
  "..ohhhhhhooooo..",
  "..oooooooooo....",
  "................",
  "................",
  "................",
]
const ASK = [
  "................",
  ".....oooooo.....",
  "....ohhhhhho....",
  "...ohhoooohho...",
  "...ohho..ohmo...",
  "....oo...ohmo...",
  "........ohmo....",
  ".......ohmo.....",
  "......ohmo......",
  "......ohmo......",
  ".......oo.......",
  "......oooo......",
  "......ohmo......",
  "......oooo......",
  "................",
  "................",
]
export const loadArt = (fs: SafeFs) => ({
  cat: fs.read("art", "src/components/CatArt.astro").match(/<svg[\s\S]*<\/svg>/)?.[0] ?? "",
  icons: Object.fromEntries([...(Object.keys(SET_A) as IconName[]).map((name) => [name, icon(name)]), ["chart", drawn(CHART)], ["window", drawn(WINDOW)], ["calendar", drawn(CALENDAR)], ["gear", drawn(GEAR)], ["box", drawn(BOX)], ["brush", drawn(BRUSH)], ["page", drawn(PAGE)], ["ask", drawn(ASK)]]),
})
