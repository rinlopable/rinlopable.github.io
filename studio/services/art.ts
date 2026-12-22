/* The site's own pixel cat and icons, drawn from the same sources. */
import { iconShapes, SET_A, type IconName } from "../../src/lib/pixel-art"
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

export const loadArt = (fs: SafeFs) => ({
  cat: fs.read("art", "src/components/CatArt.astro").match(/<svg[\s\S]*<\/svg>/)?.[0] ?? "",
  icons: Object.fromEntries((Object.keys(SET_A) as IconName[]).map((name) => [name, icon(name)])),
})
