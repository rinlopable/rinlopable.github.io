/* What the competitions page may ask for. */
import { Invalid } from "../backup"
import { competitionsOf, draftFromSolve, type Op, planChange, recoverSave, saveChange } from "./service"

export function competitionRoutes(root: string, backupDir: string, now: () => Date, reply: (status: number, body: unknown) => Response) {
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
        return reply(200, saveChange({ root, backupDir, ...change(), token: input.token, now: now() }))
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
