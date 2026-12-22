/*
  Where a write-up names an image, to the character, and changing just that.

  Links and pictures come from a real Markdown parser, so a file name in a code
  block is never taken for a picture. It is not ignored either: anything that
  names a file without being a link to it is "maybe", and is never rewritten.
*/
import { posix } from "node:path"
import { localPath, readBody, relativeLink } from "../checks"
import { patchFrontmatter, readHead, splitDocument } from "../frontmatter"

export type Use = {
  /** its place among the references of this text */
  n: number
  kind: "image" | "link" | "definition" | "html" | "cover"
  target: string
  alt?: string
  /** in the text as the editor shows it. the cover has none */
  line?: number
  at?: [number, number]
  altAt?: [number, number]
}

/** the parser wants plain line ends. this finds the way back to the file's own */
function plain(body: string) {
  const text = body.replaceAll("\r\n", "\n")
  if (text.length === body.length) return { text, back: (at: number) => at }
  const removed: number[] = []
  for (let i = body.indexOf("\r\n"), n = 0; i >= 0; i = body.indexOf("\r\n", i + 2), n++) removed.push(i - n)
  return { text, back: (at: number) => {
    let [low, high] = [0, removed.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (removed[middle] < at) low = middle + 1
      else high = middle
    }
    return at + low
  } }
}

/** every reference in a write-up, with positions in the whole file. throws when its frontmatter cannot be read */
export function usesIn(raw: string): Use[] {
  const parts = splitDocument(raw)
  const data = readHead(parts.head)
  const start = raw.length - parts.body.length
  const { text, back } = plain(parts.body)
  const move = (at?: [number, number]): [number, number] | undefined => at && [start + back(at[0]), start + back(at[1])]
  const uses: Use[] = readBody(text).references.filter((r) => relativeLink(r.target)).map((r, n) => ({
    n, kind: r.kind, target: r.target, line: r.line, at: move(r.at), altAt: move(r.altAt), ...((r.kind === "image" || r.kind === "html") && { alt: r.alt }),
  }))
  if (typeof data.cover === "string" && relativeLink(data.cover)) {
    uses.push({ n: uses.length, kind: "cover", target: data.cover, alt: typeof data.coverAlt === "string" ? data.coverAlt : "" })
  }
  return uses
}

/** the project path a reference points at, from the folder its text is in */
export const pathOf = (dir: string, target: string) => posix.normalize(`${dir}/${localPath(target)}`)

/** the same address with another file name at the end: "./assets/a%20b.png?x" keeps all the rest */
export const renamed = (written: string, name: string) => {
  const end = written.search(/[?#]/)
  const [path, rest] = end < 0 ? [written, ""] : [written.slice(0, end), written.slice(end)]
  return `${path.slice(0, path.lastIndexOf("/") + 1)}${name}${rest}`
}

const markdownAlt = (alt: string) => alt.replace(/[\\[\]*_`<>$|~&]/g, "\\$&")
const htmlAlt = (alt: string) => alt.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#39;").replaceAll("<", "&lt;")

export type Change = { target?: string; alt?: string }

/** changes only these references. everything around them stays, byte for byte */
export function rewrite(raw: string, changes: Map<number, Change>) {
  const uses = usesIn(raw)
  const edits: { from: number; to: number; text: string }[] = []
  const head: Record<string, unknown> = {}
  for (const [n, change] of changes) {
    const use = uses[n]
    if (!use) throw new Error("that reference is not there any more")
    const alt = change.alt?.replace(/\s+/g, " ").trim()
    if (use.kind === "cover") {
      if (change.target !== undefined) head.cover = change.target
      if (alt !== undefined) head.coverAlt = alt || undefined
      continue
    }
    if (change.target !== undefined && use.at) {
      const [from, to] = use.at
      const old = raw.slice(from, to)
      edits.push({ from, to, text: old.startsWith("<") ? `<${change.target}>` : change.target })
    }
    if (alt !== undefined) {
      if (use.altAt) edits.push({ from: use.altAt[0], to: use.altAt[1], text: use.kind === "html" ? htmlAlt(alt) : markdownAlt(alt) })
      // <img src="…"> without an alt gets one, right after its address
      else if (use.kind === "html" && use.at) edits.push({ from: use.at[1] + 1, to: use.at[1] + 1, text: ` alt="${htmlAlt(alt)}"` })
    }
  }
  let next = raw
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) next = next.slice(0, from) + text + next.slice(to)
  if (Object.keys(head).length) {
    const parts = splitDocument(next)
    // the address inside its line, however it was quoted. anything else goes through the careful way
    const line = parts.head.match(/^cover:.*$/m)?.[0]
    const old = uses.find((u) => u.kind === "cover")!.target
    if (line?.includes(old) && typeof head.cover === "string") {
      parts.head = parts.head.replace(line, () => line.replace(old, () => head.cover as string))
      delete head.cover
    }
    const patched = Object.keys(head).length ? patchFrontmatter(parts.head, head) : parts.head
    next = next.slice(0, parts.bom.length) + next.slice(parts.bom.length).replace(splitDocument(next).head, () => patched)
  }
  // read once more before it is trusted: the same references, and only these changed
  const after = usesIn(next)
  const same = after.length === uses.length && after.every((u, i) => u.kind === uses[i].kind && u.target === (changes.get(i)?.target === undefined ? uses[i].target : plainText(changes.get(i)!.target!)))
  if (!same) throw new Error("studio could not change that reference safely. edit it in your text")
  return next
}
const plainText = (written: string) => written.replace(/\\([!-/:-@[-`{-~])/g, "$1")

/** the text without its known references, to look for other mentions of a file */
export function rest(raw: string, uses: Use[]) {
  let text = raw
  for (const { at } of uses) if (at) text = text.slice(0, at[0]) + " ".repeat(at[1] - at[0]) + text.slice(at[1])
  return uses.some((u) => u.kind === "cover") ? text.replace(/^cover:.*$/m, "") : text
}
