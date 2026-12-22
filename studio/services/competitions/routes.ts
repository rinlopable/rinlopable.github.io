/* What the competitions page may ask for. */
import { createStore } from "../../server/store"
import { Invalid } from "../backup"
import type { Saved } from "../sync/ctfd"
import { ctfEvents } from "../writeups"
import { competitionsOf, draftFromSolve, type Op, planChange, recoverSave, saveChange } from "./service"

export function competitionRoutes(root: string, backupDir: string, now: () => Date, reply: (status: number, body: unknown) => Response, fetched?: (id: string, saved: Saved) => void) {
  return async (request: Request, { pathname }: URL) => {
    if (request.method === "GET") return pathname === "/api/competitions" ? reply(200, competitionsOf(root, now())) : reply(404, { error: "not found" })
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const change = () => {
      const { op, base } = input
      // an import is only recorded together with its drafts
      if (typeof op !== "object" || op === null || (op as Op).type === "import" || (base !== null && typeof base !== "string")) throw new Invalid("something is missing in that request")
      return { op: op as Op, base }
    }
    switch (pathname) {
      case "/api/competitions/plan": {
        const { op, base } = change()
        const { preview, token, empty } = planChange(root, op, base, now())
        return reply(200, { preview, token, empty })
      }
      case "/api/competitions/save":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
        {
          const solves = () => ctfEvents(root).reduce((n, e) => n + e.solves.length, 0)
          const version = () => (createStore(root).hash("data/activity/private/ctfd.json") ?? "").slice(0, 12)
          const [before, was] = [solves(), version()]
          const done = saveChange({ root, backupDir, ...change(), token: input.token, now: now() })
          // rows that came straight from a ctfd site: its line in the sync history says they are saved
          if (typeof input.fetched === "string") fetched?.(input.fetched, { before, after: solves(), versions: [was, version()] })
          return reply(200, done)
        }
      case "/api/competitions/draft":
        if (typeof input.uid !== "string") throw new Invalid("which solve?")
        return reply(200, { id: draftFromSolve(root, input.uid, now()) })
      case "/api/competitions/recover":
        if (input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        return reply(200, recoverSave(root, input.direction))
      default:
        return reply(404, { error: "not found" })
    }
  }
}
