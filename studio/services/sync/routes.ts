/* What the sync page may ask for. `session` is who asks: a ctfd token belongs to one session. */
import type { Ctfd } from "./ctfd"
import type { Sync } from "./service"

export function syncRoutes(sync: Sync, ctfd: Ctfd, reply: (status: number, body: unknown) => Response) {
  return async (request: Request, { pathname, searchParams }: URL, session: string) => {
    if (request.method === "GET") {
      if (pathname === "/api/sync") return reply(200, sync.view())
      if (pathname === "/api/sync/changes") return reply(200, sync.changes(searchParams.get("id")))
      if (pathname === "/api/sync/ctfd") return reply(200, ctfd.status(session))
      return reply(404, { error: "not found" })
    }
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    switch (pathname) {
      case "/api/sync/check":
        sync.start(input.platforms, "you")
        return reply(200, sync.view())
      case "/api/sync/cancel":
        sync.cancel(input.platform)
        return reply(200, sync.view())
      case "/api/sync/discard":
        sync.discard(input.platform, input.id)
        return reply(200, sync.view())
      case "/api/sync/plan":
        return reply(200, sync.plan(input.platform, input.id, input.choices))
      case "/api/sync/apply":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
        return reply(200, sync.apply(input.platform, input.id, input.choices, input.token))
      case "/api/sync/startup":
        sync.setStartup(input.on === true)
        return reply(200, sync.view())
      case "/api/sync/opened":
        return reply(200, sync.opened())
      case "/api/sync/ctfd/connect":
        return reply(200, await ctfd.connect(session, input))
      case "/api/sync/ctfd/fetch":
        return reply(200, await ctfd.fetch(session, input))
      case "/api/sync/ctfd/forget":
        ctfd.forget(session)
        return reply(200, ctfd.status(session))
      default:
        return reply(404, { error: "not found" })
    }
  }
}
