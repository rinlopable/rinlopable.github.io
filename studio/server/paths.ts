/* What counts as a safe path, and which project files studio may back up or write. */
import { existsSync, lstatSync } from "node:fs"
import { isAbsolute, join } from "node:path"

export class NotAllowed extends Error {
  constructor(path: string) {
    super(`not allowed: ${JSON.stringify(path)}`)
  }
}

// names Windows treats as devices, whatever the extension
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i

/** relative, forward slashes, and nothing Windows would read differently */
export const safePath = (path: string) =>
  !isAbsolute(path) &&
  path.split("/").every(
    (part) =>
      part !== "" &&
      part !== "." &&
      part !== ".." &&
      part.length <= 255 &&
      !/[<>:"|?*\\\u0000-\u001f]/.test(part) &&
      !/[. ]$/.test(part) &&
      !DEVICE.test(part),
  )

/** a link (or Windows junction) anywhere on the way could lead outside */
export function linked(base: string, path: string) {
  let at = base
  for (const part of path.split("/")) {
    at = join(at, part)
    // lstat, so a link to a missing target is still seen
    try {
      if (lstatSync(at).isSymbolicLink()) return true
    } catch {
      return false
    }
  }
  return false
}

export const PRIVATE_DIR = "data/activity/private/"
export const CONTENT_ROOTS = ["drafts", "src/content/writeups", "src/content/projects", "data"]
/** the one note of studio's own that is worth keeping: which drafts were captured, and where they stand */
export const CAPTURES = ".studio/captures.json"

const TEMPORARY = /~$|\.(tmp|swp|bak|studio-tmp)$|^(thumbs\.db|desktop\.ini)$/i
/** the one kind of picture kept in data/: your social card */
const SITE_PICTURE = /^data\/site-media\/[a-z0-9-]+\.(png|jpg|webp)$/
export const isTemporary = (name: string) => TEMPORARY.test(name)
// only inside the private folder: a challenge file may well be called secret.py
const CREDENTIAL = /\.(har|pem|key)$|token|cookie|credential|password|secret/i

/** the one rule for what a backup holds, what a restore may write and what studio may change */
export function isContent(path: string) {
  if (!safePath(path)) return false
  if (path === CAPTURES) return true
  const parts = path.split("/")
  if (parts.some((p) => p.startsWith(".")) || TEMPORARY.test(parts.at(-1)!)) return false

  // Windows ignores case, so a differently spelled private folder is still that folder
  if (path.toLowerCase().startsWith(PRIVATE_DIR)) {
    const inside = path.slice(PRIVATE_DIR.length)
    // raw/ is a cache of platform replies, fetched again when needed
    return path.startsWith(PRIVATE_DIR) && !/^raw\//i.test(inside) && !CREDENTIAL.test(inside)
  }
  const root = CONTENT_ROOTS.find((r) => path.startsWith(`${r}/`))
  return root === "data" ? path.endsWith(".json") || SITE_PICTURE.test(path) : root !== undefined
}

export const exists = existsSync
