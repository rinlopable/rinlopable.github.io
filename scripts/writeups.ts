/*
  Reading write-ups from disk, for the commands. The site itself reads them
  through Astro; this is the one place the commands parse frontmatter.
*/
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { ROOT } from "./store"

// the one Bun API used here; the project has no Bun type package
declare const Bun: { YAML: { parse(text: string): unknown } }

const WRITEUPS = process.env.WRITEUPS_DIR ?? join(ROOT, "src/content/writeups")
/** unfinished write-ups, ignored by git */
export const DRAFTS = process.env.DRAFTS_DIR ?? join(ROOT, "drafts")

export type WriteupFile = { id: string; title: string; uid?: string; category?: string; archive?: boolean }

/** the frontmatter as real YAML, so comments and quoting mean what they should */
export function frontmatter(text: string): Record<string, unknown> | undefined {
  const head = text.replace(/^\uFEFF/, "").match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/)?.[1]
  if (head === undefined) return undefined
  try {
    const data = Bun.YAML.parse(head)
    return data && typeof data === "object" ? (data as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function walk(dir: string, base: string): (WriteupFile & { draft: boolean })[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name)
    if (item.name.startsWith("_")) return []
    if (item.isDirectory()) return walk(path, base)
    if (!item.name.endsWith(".md")) return []
    const data = frontmatter(readFileSync(path, "utf8"))
    const id = relative(base, path)
      .replaceAll("\\", "/")
      .replace(/\.md$/, "")
      .replace(/\/index$/, "")
      .toLowerCase()
    return [{
      id,
      title: typeof data?.title === "string" ? data.title : "",
      ...(typeof data?.uid === "string" && { uid: data.uid }),
      ...(typeof data?.category === "string" && { category: data.category }),
      ...(data?.archive === true && { archive: true }),
      // anything that is not clearly published counts as a draft
      draft: !data || (data.draft !== undefined && data.draft !== false),
    }]
  })
}

export const publishedWriteups = (dir = WRITEUPS): WriteupFile[] =>
  walk(dir, dir).flatMap(({ draft, ...file }) => (draft ? [] : [file]))

/** every write-up, published or not: for linking a solve to it, never for output */
export const allWriteups = () => [
  ...walk(WRITEUPS, WRITEUPS),
  ...walk(DRAFTS, DRAFTS).map((w) => ({ ...w, draft: true })),
]
