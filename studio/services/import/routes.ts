// What the import center can ask for. The import itself is in the files beside this one.
import { Conflict } from "../../server/store"
import { Invalid } from "../backup"
import { eventChoices, solveList } from "../writeups"
import { converterStatus } from "./converter"
import { readAliases, saveAliases } from "./aliases"
import { suggest } from "./metadata"
import { hintsFor } from "./hints"
import { createDrafts, inspect, pendingImport, recoverImport, review } from "./drafts"
import { createImports, KEEP_SOURCE_DAYS, MAX_FILE } from "./sessions"

type Reply = (status: number, body: unknown) => Response

export function importRoutes(root: string, backupDir: string, now: () => Date, reply: Reply) {
  const imports = createImports(root, now)
  try {
    imports.tidy()
  } catch {}

  const text = (value: unknown) => {
    if (typeof value !== "string") throw new Invalid("something is missing in that request")
    return value
  }
  /** a document is sent as it is, with its name in a header */
  async function file(request: Request) {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_FILE) throw new Invalid("files can be 100 MB at most")
    let name = "document"
    try {
      name = decodeURIComponent(request.headers.get("x-file-name") ?? name)
    } catch {}
    return { name, bytes: new Uint8Array(await request.arrayBuffer()) }
  }
  /** while a batch is half done, its import stays as it was */
  const settled = (id: string) => {
    if (pendingImport(root)?.session === id) throw new Conflict("making drafts from this import was interrupted. finish or undo that first")
    return id
  }

  const open = (id: string) => {
    const found = imports.open(id)
    const events = eventChoices(root)
    const solves = solveList(root)
    return { ...found, events, solves, aliases: readAliases(root), ...(found.document && { suggested: suggest(found.document, events, found.session.name), hints: found.document.kind === "markdown" ? hintsFor(found.work!.sections, found.document, events, solves) : {} }) }
  }

  /** the imports as this server knows them, the running ones too */
  handle.list = () => imports.list()
  return handle

  async function handle(request: Request, url: URL): Promise<Response> {
    const { pathname } = url
    const id = url.searchParams.get("id") ?? ""
    if (request.method === "GET") {
      switch (pathname) {
        case "/api/import":
          return reply(200, { imports: imports.list(), pending: pendingImport(root), keepDays: KEEP_SOURCE_DAYS })
        case "/api/import/converter":
          return reply(200, await converterStatus(root))
        case "/api/import/progress":
          return reply(200, imports.progress(id))
        case "/api/import/open":
          return reply(200, open(id))
        case "/api/import/inspect":
          return reply(200, inspect(root, id))
        case "/api/import/picture":
          return reply(200, imports.picture(id, url.searchParams.get("name") ?? "", url.searchParams.get("look") === "1"))
        case "/api/import/page":
          return reply(200, await imports.page(id, Number(url.searchParams.get("page")), Number(url.searchParams.get("width"))))
        case "/api/import/review": {
          const { review: plan, token } = review(root, id, now())
          return reply(200, { review: plan, token })
        }
      }
      return reply(404, { error: "not found" })
    }

    if (pathname === "/api/import/file") {
      const { name, bytes } = await file(request)
      const { id: started, done } = imports.start(name, bytes)
      // the answer comes at once; progress and problems are asked for
      done.catch(() => {})
      return reply(200, { id: started })
    }
    if (pathname === "/api/import/markdown") {
      if (Number(request.headers.get("content-length") ?? 0) > MAX_FILE + 1_000_000) throw new Invalid("100 MB at most at once")
      const form = await request.formData().catch(() => null)
      const files = (form?.getAll("files") ?? []).filter((f): f is File => typeof f !== "string")
      if (!files.length) throw new Invalid("there are no files in that request")
      const uploads = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
      return reply(200, { id: imports.markdown(uploads) })
    }
    if (pathname === "/api/import/picture") {
      const { bytes } = await file(request)
      return reply(200, imports.replace(settled(id), url.searchParams.get("name") ?? "", bytes))
    }
    if (pathname === "/api/import/reference") {
      const { name, bytes } = await file(request)
      return reply(200, await imports.attach(settled(id), name, bytes))
    }

    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    switch (pathname) {
      case "/api/import/aliases":
        return reply(200, { aliases: saveAliases(root, input.aliases) })
      case "/api/import/cancel":
        imports.cancel(text(input.id))
        return reply(200, {})
      case "/api/import/retry":
        imports.retry(text(input.id)).catch(() => {})
        return reply(200, {})
      case "/api/import/save":
        return reply(200, imports.save(settled(text(input.id)), input.rev, input.work))
      case "/api/import/reference/remove":
        return reply(200, imports.detach(text(input.id)))
      case "/api/import/discard":
        if (input.confirm !== true) return reply(400, { error: "discarding needs your confirmation" })
        await imports.discard(settled(text(input.id)))
        return reply(200, {})
      case "/api/import/create":
        if (input.confirm !== true) return reply(400, { error: "making drafts needs your confirmation" })
        if (input.keep !== true) await imports.quiet(text(input.id))
        return reply(200, createDrafts(root, text(input.id), { token: text(input.token), keep: input.keep === true, now: now(), backupDir }))
      case "/api/import/recover":
        if (input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        return reply(200, recoverImport(root, input.direction))
    }
    return reply(404, { error: "not found" })
  }
}
