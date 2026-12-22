import { existsSync, readFileSync } from "node:fs"

/** pages that say they have nothing to show yet, see MetaPage's `empty` */
export const EMPTY_MARK = '<meta name="page-state" content="empty">'

/** runs after the pages are written, so it can look at what each one says */
export function inSitemap(page: string, outDir: URL) {
  const path = new URL(page).pathname.replace(/\/?$/, "/")
  if (path.startsWith("/tags/") || path === "/blog/") return false
  const file = new URL(`.${path}index.html`, outDir)
  return !(existsSync(file) && readFileSync(file, "utf8").includes(EMPTY_MARK))
}
