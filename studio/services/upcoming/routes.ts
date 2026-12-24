/* What the upcoming pages may ask for. */
import { eventId } from "../../../src/lib/ctfd"
import { TIME_ZONE } from "../../../src/lib/time"
import { Invalid } from "../backup"
import type { Get } from "../sync/net"
import { ctfEvents } from "../writeups"
import { createCtftime, readCache, REST_MS } from "./ctftime"
import { toIcs } from "./ics"
import { type Op, planUpcoming, readUpcoming, saveUpcoming, undoUpcoming } from "./service"

export function upcomingView(root: string, now: Date) {
  const { data, hash, problem } = readUpcoming(root)
  const cache = readCache(root)
  return {
    base: hash,
    problem,
    now: now.toISOString(),
    zone: TIME_ZONE,
    events: data.events,
    done: data.done,
    ctftime: { ...cache, wait: cache.asked ? Math.max(0, Date.parse(cache.asked) + REST_MS - now.getTime()) : 0 },
    /** your competition records, to link one to */
    competitions: ctfEvents(root).map((e) => ({ id: eventId(e), name: e.name, start: e.start })),
  }
}

export function upcomingRoutes(root: string, now: () => Date, reply: (status: number, body: unknown) => Response, net: { get?: Get; base?: string; timeout?: number }, hide: (keys: string[]) => void = () => {}) {
  const ctftime = createCtftime(root, now, net)
  return async (request: Request, { pathname }: URL) => {
    if (request.method === "GET") return pathname === "/api/upcoming" ? reply(200, upcomingView(root, now())) : reply(404, { error: "not found" })
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const op = () => {
      if (typeof input.op !== "object" || input.op === null) throw new Invalid("something is missing in that request")
      return input.op as Op
    }
    switch (pathname) {
      case "/api/upcoming/plan":
        return reply(200, planUpcoming(root, op(), input.base, now()))
      case "/api/upcoming/save":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
      {
        const change = op()
        const removed = change.type === "delete" ? readUpcoming(root).data.events.find((e) => e.id === change.id) : undefined
        const done = saveUpcoming(root, change, input.base, now(), input.token)
        if (removed?.google) hide(Object.values(removed.google))
        return reply(200, done)
      }
      // bookmarks, your status and reminders: one click, with undo
      case "/api/upcoming/quick": {
        const quick = op()
        if (!["discover", "status", "remind", "done"].includes(quick.type)) throw new Invalid("that change is looked at first")
        return reply(200, saveUpcoming(root, quick, input.base, now()))
      }
      case "/api/upcoming/undo":
        return reply(200, undoUpcoming(root, input.version, input.base, now()))
      case "/api/upcoming/refresh": {
        await ctftime.refresh()
        return reply(200, upcomingView(root, now()))
      }
      case "/api/upcoming/export": {
        const { data: { events }, problem } = readUpcoming(root)
        const ids = Array.isArray(input.ids) ? input.ids : undefined
        const wanted = ids ? events.filter((e) => ids.includes(e.id)) : events
        if (problem || !wanted.length) throw new Invalid("there is nothing to export")
        return reply(200, toIcs(wanted, { deadlines: input.deadlines === true, now: now() }))
      }
      default:
        return reply(404, { error: "not found" })
    }
  }
}
