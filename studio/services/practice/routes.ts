/* What the practice pages may ask for. */
import { Invalid } from "../backup"
import { type Op, planPractice, practiceOf, recoverPractice, savePractice } from "./service"

export function practiceRoutes(root: string, backupDir: string, now: () => Date, reply: (status: number, body: unknown) => Response) {
  return async (request: Request, { pathname }: URL) => {
    if (request.method === "GET") return pathname === "/api/practice" ? reply(200, practiceOf(root, now())) : reply(404, { error: "not found" })
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const change = () => {
      const { op, base } = input
      if (typeof op !== "object" || op === null || typeof base !== "string") throw new Invalid("something is missing in that request")
      return { op: op as Op, base }
    }
    switch (pathname) {
      case "/api/practice/plan": {
        const { op, base } = change()
        const { preview, token, empty } = planPractice(root, op, base, now())
        return reply(200, { preview, token, empty })
      }
      case "/api/practice/save":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
        return reply(200, savePractice({ root, backupDir, ...change(), token: input.token, now: now() }))
      case "/api/practice/recover":
        if (input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        return reply(200, recoverPractice(root, input.direction))
      default:
        return reply(404, { error: "not found" })
    }
  }
}
