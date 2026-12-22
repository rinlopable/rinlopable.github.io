/* What the calendar page may ask for. */
import { Invalid } from "../backup"
import { recoverPractice } from "../practice/service"
import { type Op, planCalendar, saveCalendar } from "./plan"
import { calendarOf } from "./read"

export function calendarRoutes(root: string, backupDir: string, now: () => Date, reply: (status: number, body: unknown) => Response) {
  return async (request: Request, { pathname }: URL) => {
    if (request.method === "GET") return pathname === "/api/calendar" ? reply(200, calendarOf(root, now())) : reply(404, { error: "not found" })
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const change = () => {
      const { op, base } = input
      if (typeof op !== "object" || op === null || typeof base !== "string") throw new Invalid("something is missing in that request")
      return { op: op as Op, base }
    }
    switch (pathname) {
      case "/api/calendar/plan": {
        const { op, base } = change()
        const { preview, token, empty } = planCalendar(root, op, base, now())
        return reply(200, { preview, token, empty })
      }
      case "/api/calendar/save":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
        return reply(200, saveCalendar({ root, backupDir, ...change(), token: input.token, now: now() }))
      // practice and the calendar share one journal, so either page can finish what was cut off
      case "/api/calendar/recover":
        if (input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        return reply(200, recoverPractice(root, input.direction))
      default:
        return reply(404, { error: "not found" })
    }
  }
}
