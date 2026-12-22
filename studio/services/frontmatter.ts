/*
  Editing frontmatter without rewriting it: only the lines of the fields that
  changed are touched, so comments, order, quoting and unknown fields survive.
*/
import { Invalid } from "./backup"

export type Parts = { bom: string; head: string; gap: string; body: string; eol: "\n" | "\r\n" }

export function splitDocument(text: string): Parts {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : ""
  const match = text.slice(bom.length).match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)((?:[ \t]*\r?\n)*)([\s\S]*)$/)
  if (!match) throw new Invalid("studio cannot find the frontmatter in this file. open it in your editor")
  const [, head, gap, body] = match
  return { bom, head, gap, body, eol: text.includes("\r\n") ? "\r\n" : "\n" }
}

export const joinDocument = ({ bom, head, gap, body, eol }: Parts) => `${bom}---${eol}${head}${eol}---${eol}${gap}${body}`

export function readHead(head: string): Record<string, unknown> {
  const data = Bun.YAML.parse(head)
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Invalid("studio cannot read this file's frontmatter. open it in your editor")
  }
  return data as Record<string, unknown>
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function scalar(value: unknown): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  const text = String(value)
  const plain =
    /^[\p{L}\p{N}]([\p{L}\p{N} _.,()'!?/+:-]*[\p{L}\p{N}_.)!?+-])?$/u.test(text) &&
    // "a: b" starts a mapping, "1:30" is a number to some readers; "solve:abc" is neither
    !/:(\s|$)|^\d+:\d/.test(text) &&
    !/^(true|false|yes|no|on|off|null|y|n)$/i.test(text) &&
    !/^[\d_.+-]+(e\d+)?$/i.test(text) &&
    !/^0[xob]/i.test(text)
  return plain ? text : JSON.stringify(text)
}

const line = (key: string, value: unknown) => {
  if (Array.isArray(value)) return `${key}: [${value.map(scalar).join(", ")}]`
  // a day stays a YAML date, as the other files have it
  if (key !== "title" && typeof value === "string" && DAY.test(value)) return `${key}: ${value}`
  return `${key}: ${scalar(value)}`
}

/** `undefined` removes a field. the result is parsed again before it is trusted */
export function patchFrontmatter(head: string, changes: Record<string, unknown>) {
  const eol = head.includes("\r\n") ? "\r\n" : "\n"
  const lines = head.split(/\r?\n/)
  for (const [key, value] of Object.entries(changes)) {
    const start = lines.findIndex((l) => l === `${key}:` || l.startsWith(`${key}: `) || l.startsWith(`${key}:\t`))
    let end = start + 1
    // the value may continue on indented lines, list items, or blank lines between them
    while (start >= 0 && end < lines.length) {
      const next = lines.slice(end).find((l) => l.trim() !== "")
      if (next === undefined || !/^(\s|-(\s|$))/.test(next)) break
      end++
    }
    const added = value === undefined ? [] : [line(key, value)]
    if (start >= 0) lines.splice(start, end - start, ...added)
    else lines.push(...added)
  }
  const result = lines.join(eol)

  const before = readHead(head)
  const after = result.trim() ? readHead(result) : {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(changes)])) {
    const wanted = key in changes ? changes[key] : before[key]
    const got = after[key] instanceof Date ? (after[key] as Date).toISOString().slice(0, 10) : after[key]
    const want = wanted instanceof Date ? wanted.toISOString().slice(0, 10) : wanted
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      throw new Invalid(`studio could not change "${key}" safely. edit it in your editor`)
    }
  }
  return result
}
