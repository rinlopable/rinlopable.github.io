/*
  Reading project files for the screens. Each operation has its own allowlist;
  changes go through store.ts.
*/
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { linked, NotAllowed, safePath } from "./paths"

export { NotAllowed }

const SCOPES = {
  writeups: { dirs: ["src/content/writeups", "drafts"], deep: true, name: /\.(md|yaml)$/ },
  // direct children only, so data/activity/private/ is never reachable
  activity: { dirs: ["data/activity"], deep: false, name: /\.json$/ },
  solved: { dirs: ["data/solved"], deep: false, name: /\.json$/ },
  competitions: { files: ["data/competitions.json"] },
  practice: { files: ["data/practice.json"] },
  art: { files: ["src/components/CatArt.astro", "src/components/PixelCat.astro"] },
  // the website's own look, for the article preview
  site: {
    files: [
      "src/layouts/Layout.astro",
      "src/components/ProseExtras.astro",
      "src/components/ThemeToggle.astro",
      "src/pages/writeups/[event]/[challenge].astro",
      "src/styles/reset.css", "src/styles/fonts.css", "src/styles/color.css", "src/styles/typography.css",
      "src/styles/typography-headings.css", "src/styles/typography-inline.css", "src/styles/typography-lists.css",
      "src/styles/typography-block.css", "src/styles/typography-tables.css", "src/styles/typography-math.css",
      "src/styles/callout.css", "src/styles/layout.css", "src/styles/icon-button.css", "src/styles/bar.css",
      "src/styles/shape.css", "src/styles/site.css", "src/styles/writeups.css", "src/styles/pixel-icons.css",
      "src/styles/touch.css", "src/styles/spoiler.css", "src/styles/lightbox.css",
    ],
  },
} as const

export type Scope = keyof typeof SCOPES

export function createSafeFs(root: string) {
  const base = resolve(root)

  function allowed(scope: Scope, path: string) {
    const rule = SCOPES[scope]
    if (!safePath(path)) return false
    if ("files" in rule) return (rule.files as readonly string[]).includes(path)
    return rule.dirs.some((dir) => {
      if (!path.startsWith(`${dir}/`)) return false
      const inside = path.slice(dir.length + 1)
      return rule.name.test(inside) && (rule.deep || !inside.includes("/"))
    })
  }

  function locate(scope: Scope, path: string) {
    if (!allowed(scope, path) || linked(base, path)) throw new NotAllowed(path)
    return join(base, path)
  }

  function walk(dir: string, deep: boolean): string[] {
    if (!existsSync(join(base, dir)) || linked(base, dir)) return []
    return readdirSync(join(base, dir), { withFileTypes: true }).flatMap((item) => {
      const path = `${dir}/${item.name}`
      if (item.isDirectory()) return deep ? walk(path, deep) : []
      return item.isFile() ? [path] : []
    })
  }

  return {
    root: base,
    list(scope: Scope): string[] {
      const rule = SCOPES[scope]
      const found = "files" in rule
        ? rule.files.filter((f) => existsSync(join(base, f)))
        : rule.dirs.flatMap((dir) => walk(dir, rule.deep))
      return found.filter((path) => allowed(scope, path) && !linked(base, path)).sort()
    },
    read: (scope: Scope, path: string) => readFileSync(locate(scope, path), "utf8"),
    modified: (scope: Scope, path: string) => statSync(locate(scope, path)).mtime,
  }
}

export type SafeFs = ReturnType<typeof createSafeFs>
