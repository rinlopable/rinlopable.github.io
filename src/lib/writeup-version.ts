/*
  One fingerprint per published write-up: its file and the pictures it shows.
  The website lists them when it is built, and studio works them out again from
  your files, so "is this version online?" has an exact answer.
*/
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, posix } from "node:path"

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex")
// git may change line endings between your computer and the build
const text = (data: Buffer) => data.toString("utf8").replaceAll("\r\n", "\n").replace(/\n+$/, "")
const FILE = "\\.(?:png|jpe?g|gif|webp|avif|svg)"
// ![a](x.png), ![a](<a b.png>), <img src>, cover:, and the "[name]: x.png" lines of reference pictures
const BEFORE = "(?:!\\[[^\\]]*\\]\\(\\s*|<img\\b[^>]*?\\bsrc=|^cover:\\s*|^ {0,3}\\[[^\\]]+\\]:\\s*)"
const PICTURE = new RegExp(`${BEFORE}(?:<([^<>\\n]+${FILE})>|["']([^"'\\n]+${FILE})["']|([^)\\s<>"']+${FILE}))`, "gim")
const named = (found: RegExpExecArray) => {
  const name = found[1] ?? found[2] ?? found[3]
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** `path` is the markdown file, from the project's folder */
export function writeupVersion(root: string, path: string) {
  const body = text(readFileSync(join(root, path)))
  const folder = dirname(path).replaceAll("\\", "/")
  const pictures = [...new Set([...body.matchAll(PICTURE)].map(named).filter((t) => !/^([a-z]+:|\/|#)/i.test(t)).map((t) => posix.normalize(t)).filter((t) => !t.startsWith("..")))].sort()
  const parts = pictures.map((name) => {
    const at = join(root, folder, name)
    if (!existsSync(at)) return `${name}:missing`
    const data = readFileSync(at)
    return `${name}:${sha(name.toLowerCase().endsWith(".svg") ? text(data) : data)}`
  })
  return sha([body, ...parts].join("\n")).slice(0, 16)
}
