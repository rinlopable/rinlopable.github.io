import { Invalid } from "../backup"
import { batchOf } from "../batch"
import type { AutoAsk, createAutopublish } from "./job"

type Reply = (status: number, body: unknown) => Response
type Exclusive = <T>(task: () => Promise<T>) => Promise<T>

const word = (value: unknown) => {
  if (typeof value !== "string") throw new Invalid("something is missing in that request")
  return value
}

const asked = (input: Record<string, unknown>): AutoAsk => {
  if (input.all === true) return { all: true }
  if (input.items !== undefined) return { items: batchOf(input) }
  if (input.action !== "publish" && input.action !== "update" && input.action !== "unpublish") throw new Invalid("unknown action")
  return {
    id: word(input.id),
    action: input.action,
    date: typeof input.date === "string" ? input.date : undefined,
    slug: typeof input.slug === "string" ? input.slug : undefined,
    markUpdated: input.markUpdated === true,
    solve: typeof input.solve === "string" ? input.solve : undefined,
  }
}

export function autopublishRoutes(auto: ReturnType<typeof createAutopublish>, reply: Reply, exclusive: Exclusive) {
  return async (request: Request, pathname: string) => {
    if (request.method === "GET") return pathname === "/api/auto" ? reply(200, await auto.view()) : reply(404, { error: "not found" })
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const confirmed = () => {
      if (input.confirm !== true) throw new Invalid("that needs your confirmation")
    }
    switch (pathname) {
      case "/api/auto/setup/look":
        return reply(200, await auto.detect())
      case "/api/auto/setup/save":
        confirmed()
        return reply(200, await auto.enable({ remote: word(input.remote), branch: word(input.branch) }))
      case "/api/auto/off":
        auto.disable()
        return reply(200, {})
      case "/api/auto/plan":
        return reply(200, await auto.plan(asked(input)))
      case "/api/auto/start":
        confirmed()
        return reply(200, await auto.start(asked(input), word(input.token), exclusive))
      case "/api/auto/retry":
        auto.retry()
        return reply(200, {})
      case "/api/auto/dismiss":
        confirmed()
        auto.dismiss()
        return reply(200, {})
      default:
        return reply(404, { error: "not found" })
    }
  }
}
