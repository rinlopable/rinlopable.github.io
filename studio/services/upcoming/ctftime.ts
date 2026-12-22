/*
  Upcoming competitions from CTFtime's own public RSS feed, the one meant for feed
  readers. Its JSON API is not used: it is "for data analysis and mobile applications
  only", and studio is neither.

  Asked only when you press refresh, at most once in ten minutes, and nothing about
  you is sent. What came is kept in .studio/ctftime.json for when it cannot be asked.
*/
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { writeAtomic } from "../../server/store"
import { Invalid, requireIgnored } from "../backup"
import { type Get, onlyTo } from "../sync/net"
import { isLink, type Incoming } from "./ics"
import { type Details, isInstant, TEXTS } from "./model"

export const CTFTIME = "https://ctftime.org"
const PATH = "/event/list/upcoming/rss/"
const CACHE = ".studio/ctftime.json"
export const REST_MS = 10 * 60_000

export type Cache = { asked?: string; fetched?: string; error?: string; events: Incoming[] }

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", mdash: "—", ndash: "–", nbsp: " " }
const decode = (text: string) => text
  .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? all
    const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return n <= 0x10ffff ? String.fromCodePoint(n) : all
  })
  .trim()

export function parseFeed(xml: string): Incoming[] {
  if (!/<rss[\s>]/.test(xml) || !xml.includes("</channel>")) throw new Invalid("the answer was not the feed")
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const read = (tag: string) => decode(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(item)?.[1] ?? "")
    const id = Number(/\/event\/(\d+)/.exec(read("ctftime_url") || read("guid") || read("link"))?.[1])
    const fields: Partial<Details> = {}
    const put = (key: keyof typeof TEXTS, value: string) => { if (value) fields[key] = value.replace(/\s+/g, " ").slice(0, TEXTS[key]) }
    put("name", read("title"))
    if (!id || !fields.name) return []
    // 20261225T080000, and the feed means utc
    const moment = (text: string) => {
      const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(text)
      const iso = m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : ""
      return isInstant(iso) ? iso : undefined
    }
    fields.ctftimeId = id
    fields.ctftimeUrl = `${CTFTIME}/event/${id}/`
    put("format", read("format_text"))
    put("location", read("location"))
    put("eligibility", read("restrictions"))
    if (isLink(read("url"))) put("website", read("url"))
    fields.start = moment(read("start_date"))
    fields.end = moment(read("finish_date"))
    const onsite = read("onsite").toLowerCase()
    if (onsite === "true") fields.mode = "onsite"
    if (onsite === "false") fields.mode = "online"
    try {
      const names = (JSON.parse(read("organizers")) as { name?: unknown }[]).flatMap((o) => (typeof o.name === "string" ? [o.name] : []))
      put("organizer", names.join(", "))
    } catch {}
    return [{ uid: `${id}@ctftime.org`, fields }]
  })
}

export function readCache(root: string): Cache {
  try {
    if (existsSync(join(root, CACHE))) {
      const data = JSON.parse(readFileSync(join(root, CACHE), "utf8")) as Cache
      if (Array.isArray(data.events)) return data
    }
  } catch {}
  return { events: [] }
}

export function createCtftime(root: string, now: () => Date, net: { get?: Get; base?: string; timeout?: number } = {}) {
  let asking: Promise<Cache> | undefined
  async function ask() {
    const before = readCache(root)
    const at = now()
    if (before.asked && at.getTime() - Date.parse(before.asked) < REST_MS) {
      throw new Invalid(`ctftime was asked less than ${REST_MS / 60_000} minutes ago. try again a bit later`)
    }
    requireIgnored(root, [CACHE])
    const keep = (cache: Cache) => {
      writeAtomic(join(root, CACHE), `${JSON.stringify(cache, null, 2)}\n`)
      return cache
    }
    // written first, so a hanging answer also counts as asked
    keep({ ...before, asked: at.toISOString() })
    const base = net.base ?? CTFTIME
    try {
      const response = await onlyTo(new URL(base).origin, 2, net.get)(new URL(PATH, base).href, { headers: { accept: "application/rss+xml", "user-agent": "rinverse-studio" }, signal: AbortSignal.timeout(net.timeout ?? 15_000) })
      if (!response.ok) throw new Invalid(`it answered with an error (${response.status})`)
      return keep({ asked: at.toISOString(), fetched: at.toISOString(), events: parseFeed(await response.text()) })
    } catch (error) {
      const why = error instanceof Invalid ? error.message : "it could not be reached"
      return keep({ ...before, asked: at.toISOString(), error: why })
    }
  }
  /** two presses are one request */
  return { refresh: () => (asking ??= ask().finally(() => (asking = undefined))) }
}
