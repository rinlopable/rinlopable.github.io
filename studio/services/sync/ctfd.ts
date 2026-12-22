/*
  Reading your solves straight from a competition's own CTFd site, with an access
  token you made there: every account can make one in its settings, under access
  tokens (docs.ctfd.io/docs/api/getting-started).

  The token lives in this process's memory, belongs to the session that typed it,
  goes to that one https site and nowhere else, and is never shown, logged or
  written. It is gone when you lock, when the session ends, after half an hour
  without use, and when studio stops.

  Nothing is recorded here. What comes back goes into the same table a file does.
*/
import { randomBytes } from "node:crypto"
import { FetchError } from "../../../scripts/fetch-solves"
import { dayIn } from "../../../src/lib/activity"
import { eventId, readCtfd } from "../../../src/lib/ctfd"
import { Invalid } from "../backup"
import { ctfEvents } from "../writeups"
import { type Line, record } from "./history"
import { explain, onlyTo, Told } from "./net"
import type { Net } from "./service"

type Connection = { origin: string; token: string; me: { id: number; name: string }; event: string; timer: ReturnType<typeof setTimeout>; until: number }
export type Saved = { before: number; after: number; versions: [string, string] }
/** the site no longer takes the token, so there is no reason to keep it */
class Refused extends Told {}
const IDLE_MS = 30 * 60_000
const PAGES = 50

const LOCAL = /^(localhost|.*\.(localhost|local|internal|lan|home|test)|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\])$/i

/** the site a token may go to: its https address, without anything behind it */
export function siteOf(text: unknown, local = false) {
  let url: URL
  try {
    url = new URL(String(text ?? "").trim())
  } catch {
    throw new Invalid("the address starts with https://")
  }
  if (url.username || url.password) throw new Invalid("leave the login out of the address")
  if (local && url.hostname === "127.0.0.1") return url.origin
  if (url.protocol !== "https:") throw new Invalid("only https. over http anyone on the way could read your token. use a file instead")
  if (LOCAL.test(url.hostname) || !url.hostname.includes(".")) throw new Invalid("that address is on a private network, which studio does not connect to. use a file instead")
  return url.origin
}

export function createCtfd(root: string, now: () => Date, net: Net = {}) {
  const connections = new Map<string, Connection>()
  /** what was fetched and not saved yet, for the history */
  const waiting = new Map<string, Line>()

  /** why there is no connection any more. only the site and the reason, never the token */
  const ended = new Map<string, { host: string; why: "idle" | "refused" }>()

  /** connecting takes a moment, and you may lock studio in it: then the token is dropped, not kept */
  const trying = new Map<string, symbol>()

  function forget(session: string, why?: "idle" | "refused") {
    const c = connections.get(session)
    trying.delete(session)
    clearTimeout(c?.timer)
    connections.delete(session)
    if (c && why) ended.set(session, { host: new URL(c.origin).host, why })
    else ended.delete(session)
  }
  const later = (session: string) => {
    const idle = net.idle ?? IDLE_MS
    const timer = setTimeout(() => forget(session, "idle"), idle)
    timer.unref?.()
    return { timer, until: Date.now() + idle }
  }

  async function get(origin: string, token: string, path: string) {
    const timeout = AbortSignal.timeout(net.timeout ?? 30_000)
    let response: Response
    try {
      // without the json content type ctfd ignores the token
      response = await onlyTo(origin, 0, net.get)(`${origin}/api/v1${path}`, {
        headers: { authorization: `Token ${token}`, "content-type": "application/json", accept: "application/json" },
        signal: timeout,
      })
    } catch (error) {
      throw new FetchError((error as Error).message, timeout.aborted ? "timeout" : "network")
    }
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) throw new Refused("does not accept this token", "it may be wrong, expired or taken back. make a new one on the site.")
    if (response.status === 403) throw new Told("does not let this account see that", "http 403. the competition may be over, hidden, or not started.")
    if (response.status === 404) throw new Told("has no such list", "http 404. is it a ctfd site?")
    if (!response.ok) throw new FetchError("", "status", response.status, Number(response.headers.get("retry-after")) || undefined)
    const body = (await response.json().catch(() => null)) as { success?: unknown; data?: unknown; meta?: { count?: unknown; pagination?: { page?: number; pages?: number; total?: number } } } | null
    if (body?.success !== true || body.data === undefined || body.data === null) throw new FetchError("", "reply")
    return body
  }

  /** the whole list, or an error */
  async function list(origin: string, token: string, path: string) {
    const first = await get(origin, token, path)
    if (!Array.isArray(first.data)) throw new FetchError("", "reply")
    const rows = [...first.data]
    const { pages = 1, total } = first.meta?.pagination ?? {}
    if (pages > PAGES) throw new Invalid("that list is far too long")
    for (let page = 2; page <= pages; page++) {
      const next = await get(origin, token, `${path}?page=${page}`)
      if (!Array.isArray(next.data)) throw new FetchError("", "reply")
      rows.push(...next.data)
    }
    const said = total ?? (pages === 1 ? first.meta?.count : undefined)
    if (typeof said === "number" && said !== rows.length) throw new Told("sent an incomplete list", `it says there are ${said} solves, and sent ${rows.length}. half a list is not used.`)
    return { success: true, data: rows }
  }

  const readable = async <T>(origin: string, token: string, task: () => Promise<T>) => {
    try {
      return await task()
    } catch (error) {
      const { error: short, detail } = explain(error, [token])
      throw new (error instanceof Refused ? Refused : Told)(`${new URL(origin).host} ${short}`, detail)
    }
  }
  const eventOf = (id: unknown) => {
    const event = ctfEvents(root).find((e) => eventId(e) === id)
    if (!event) throw new Invalid("that competition is not there any more")
    return event
  }

  return {
    forget,
    status(session: string) {
      const c = connections.get(session)
      if (!c) return { connected: false, ...(ended.has(session) && { ended: ended.get(session) }) }
      const event = ctfEvents(root).find((e) => eventId(e) === c.event)
      return { connected: true, host: new URL(c.origin).host, name: c.me.name, event: c.event, eventName: event?.name, until: new Date(c.until).toISOString() }
    },
    async connect(session: string, input: { event?: unknown; url?: unknown; token?: unknown }) {
      const event = eventOf(input.event)
      const origin = siteOf(input.url, net.local)
      const token = typeof input.token === "string" ? input.token.trim() : ""
      if (!/^[\x21-\x7e]{8,300}$/.test(token)) throw new Invalid("that is not an access token. you make one in the settings of the ctfd site, under access tokens")
      forget(session)
      const mine = Symbol()
      trying.set(session, mine)
      const me = await readable(origin, token, () => get(origin, token, "/users/me").then(({ data }) => data as { id?: unknown; name?: unknown }))
      if (typeof me.id !== "number") throw new Invalid(`${new URL(origin).host} does not say whose token this is`)
      if (trying.get(session) !== mine) throw new Invalid("studio was locked while connecting. connect again")
      trying.delete(session)
      connections.set(session, { origin, token, me: { id: me.id, name: String(me.name ?? "") }, event: eventId(event), ...later(session) })
      return this.status(session)
    },
    /** `team`: everyone's, to choose from. otherwise only what the site says is yours */
    async fetch(session: string, input: { event?: unknown; team?: unknown }) {
      const c = connections.get(session)
      if (!c) throw new Invalid("not connected any more. connect again")
      const event = eventOf(input.event)
      if (c.event !== eventId(event)) throw new Invalid(`you are connected for another competition`)
      clearTimeout(c.timer)
      Object.assign(c, later(session))
      const line: Line = { id: randomBytes(9).toString("base64url"), at: now().toISOString(), platform: "ctfd", event: event.name, by: "you", result: "failed" }
      const host = new URL(c.origin).host
      try {
        const { people } = await readable(c.origin, c.token, async () => {
          const reply = await list(c.origin, c.token, input.team === true ? "/teams/me/solves" : "/users/me/solves")
          try {
            return readCtfd(reply, dayIn(now()))
          } catch (error) {
            throw new Told("sent a list studio cannot read", (error as Error).message)
          }
        })
        // even in your own list, a solve that names someone else is not yours
        const mine = input.team === true ? people : people.filter((p) => p.owner === undefined || p.owner === c.me.id)
        const others = people.filter((p) => !mine.includes(p)).reduce((n, p) => n + p.solves.length, 0)
        const found = mine.reduce((n, p) => n + p.solves.length, 0)
        // which of them are new is only known in the table, so this is how many it lists
        record(root, { ...line, result: found ? "found" : "same", added: found })
        if (found) waiting.set(line.id, line)
        return {
          id: line.id, host, others,
          team: input.team === true,
          people: mine.map((p) => ({ name: p.name, solves: p.solves, you: p.owner === c.me.id, unsure: p.owner === undefined })),
        }
      } catch (error) {
        if (error instanceof Refused) forget(session, "refused")
        const { message, detail } = error as Told
        record(root, { ...line, error: message.replace(`${host} `, "").slice(0, 200), ...(detail && { detail }) })
        throw error
      }
    },
    /** the rows went through the normal review and are recorded now */
    saved(id: string, { before, after, versions }: Saved) {
      const line = waiting.get(id)
      if (!line) return
      waiting.delete(id)
      record(root, { ...line, result: "applied", applied: now().toISOString(), added: after - before, before, after, versions })
    },
  }
}
export type Ctfd = ReturnType<typeof createCtfd>
