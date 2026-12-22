/* What the media page and the editor may ask for. */
import { Invalid } from "../backup"
import { prefsOf } from "../settings/preferences"
import { readSettings } from "../settings/store"
import { type Edit, type Hold, MAX_HELD, thumbnail } from "./hold"
import { formatOf, MIME } from "./image"
import { imageBytes } from "./library"
import { mediaOf, type Op, planMedia, recoverMedia, saveMedia } from "./plan"

export function mediaRoutes(root: string, backupDir: string, now: () => Date, reply: (status: number, body: unknown) => Response, hold: Hold) {
  const small = new Map<string, string>()
  const notFound = () => reply(404, { error: "not found" })
  const text = (value: unknown) => {
    if (typeof value !== "string" || !value) throw new Invalid("something is missing in that request")
    return value
  }

  return async (request: Request, { pathname, searchParams }: URL) => {
    if (request.method === "GET") {
      if (pathname === "/api/media") return reply(200, mediaOf(root))
      if (pathname === "/api/media/held") return reply(200, hold.show(searchParams.get("key") ?? ""))
      if (pathname !== "/api/media/image") return notFound()
      const bytes = imageBytes(root, searchParams.get("path") ?? "")
      const format = bytes && formatOf(bytes)
      if (!bytes || !format) throw new Invalid("not an image studio can show")
      if (searchParams.get("size") !== "small") return reply(200, { mime: MIME[format], data: bytes.toString("base64") })
      // by its contents, so a changed picture never shows its old self
      const key = Bun.hash(bytes).toString(36)
      let data = small.get(key)
      if (!data) {
        try {
          data = (await thumbnail(bytes)).toString("base64")
        } catch {
          throw new Invalid("this image is damaged or not complete")
        }
        if (small.size >= 500) small.delete(small.keys().next().value!)
        small.set(key, data)
      }
      return reply(200, { mime: MIME.webp, data })
    }

    if (pathname === "/api/media/hold") {
      if (Number(request.headers.get("content-length") ?? 0) > MAX_HELD) throw new Invalid("that is over 25 MB")
      const name = decodeURIComponent(request.headers.get("x-file-name") ?? "")
      return reply(200, hold.take(new Uint8Array(await request.arrayBuffer()), name))
    }
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const op = () => {
      if (typeof input.op !== "object" || input.op === null) throw new Invalid("something is missing in that request")
      return input.op as Op
    }
    switch (pathname) {
      case "/api/media/hold-file": {
        const path = text(input.path)
        const bytes = imageBytes(root, path)
        if (!bytes) throw new Invalid("that image is not there any more")
        return reply(200, hold.take(bytes, path.split("/").at(-1)!))
      }
      case "/api/media/edit":
        text(input.key)
        return reply(200, await hold.edit({ ...(input as Edit), quality: prefsOf(readSettings(root).data).prefs.media.quality }))
      case "/api/media/plan": {
        const { preview, token, empty } = planMedia(root, op(), hold)
        return reply(200, { preview, token, empty })
      }
      case "/api/media/save":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
        return reply(200, saveMedia({ root, backupDir, op: op(), token: input.token, hold, now: now() }))
      case "/api/media/recover":
        if (input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        return reply(200, recoverMedia(root, input.direction))
      default:
        return notFound()
    }
  }
}
