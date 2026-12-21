/* Published (non-draft) write-ups on disk, for the commands. */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { ROOT } from "./store"

const WRITEUPS = process.env.WRITEUPS_DIR ?? join(ROOT, "src/content/writeups")

const field = (text: string, name: string) =>
  text.match(new RegExp(`^${name}:[ \\t]*(.+?)[ \\t]*\r?$`, "m"))?.[1].replace(/^(["'])(.*)\1$/, "$2")

export function publishedWriteups(dir = WRITEUPS): { id: string; title: string; uid?: string }[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name)
    if (item.name.startsWith("_")) return []
    if (item.isDirectory()) return publishedWriteups(path)
    if (!item.name.endsWith(".md")) return []
    const head = readFileSync(path, "utf8").split(/^---[ \t]*\r?$/m)[1] ?? ""
    if (field(head, "draft") === "true") return []
    const id = relative(WRITEUPS, path)
      .replaceAll("\\", "/")
      .replace(/\.md$/, "")
      .replace(/\/index$/, "")
      .toLowerCase()
    return [{ id, title: field(head, "title") ?? "", uid: field(head, "uid") }]
  })
}
