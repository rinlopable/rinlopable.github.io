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
  // the website's own look, for the article preview. any stylesheet of the site may be
  // imported by its layout, so the folder is allowed rather than a list that falls behind
  site: {
    files: [
      "src/layouts/Layout.astro",
      "src/components/Breadcrumbs.astro",
      "src/components/ProseExtras.astro",
      "src/components/ThemeToggle.astro",
      "src/pages/writeups/[event]/[challenge].astro",
    ],
    dirs: ["src/styles"], deep: false, name: /\.css$/,
  },
} as const

export type Scope = keyof typeof SCOPES

export function createSafeFs(root: string) {
  const base = resolve(root)
  // what list() has just walked to without meeting a link: not looked at twice
  const seen = new Set<string>()

  function allowed(scope: Scope, path: string) {
    const rule = SCOPES[scope]
    if (!safePath(path)) return false
    if ("files" in rule && (rule.files as readonly string[]).includes(path)) return true
    if (!("dirs" in rule)) return false
    return rule.dirs.some((dir) => {
      if (!path.startsWith(`${dir}/`)) return false
      const inside = path.slice(dir.length + 1)
      return rule.name.test(inside) && (rule.deep || !inside.includes("/"))
    })
  }

  function locate(scope: Scope, path: string) {
    if (!allowed(scope, path) || (!seen.has(path) && linked(base, path))) throw new NotAllowed(path)
    return join(base, path)
  }

  // a link or junction is neither a file nor a folder here, so only the way in needs checking
  function walk(dir: string, deep: boolean): string[] {
    return readdirSync(join(base, dir), { withFileTypes: true }).flatMap((item) => {
      const path = `${dir}/${item.name}`
      if (item.isDirectory()) return deep ? walk(path, deep) : []
      return item.isFile() ? [path] : []
    })
  }
  const under = (dir: string, deep: boolean) => (!existsSync(join(base, dir)) || linked(base, dir) ? [] : walk(dir, deep))

  return {
    root: base,
    list(scope: Scope): string[] {
      const rule = SCOPES[scope]
      const found = [
        ...("files" in rule ? rule.files.filter((f) => existsSync(join(base, f)) && !linked(base, f)) : []),
        ...("dirs" in rule ? rule.dirs.flatMap((dir) => under(dir, rule.deep)) : []),
      ]
      const listed = found.filter((path) => allowed(scope, path)).sort()
      for (const path of listed) seen.add(path)
      return listed
    },
    read: (scope: Scope, path: string) => readFileSync(locate(scope, path), "utf8"),
    modified: (scope: Scope, path: string) => statSync(locate(scope, path)).mtime,
  }
}

export type SafeFs = ReturnType<typeof createSafeFs>
