/* What the site page may ask for. */
import config from "../../../astro.config"
import { check } from "../../../src/lib/site-schema"
import { versionOf } from "../../../src/lib/site-version"
import { fitTitle, renderOg } from "../../../src/lib/og"
import { Invalid } from "../backup"
import { Conflict } from "../../server/store"
import type { Hold } from "../media/hold"
import { formatOf, MIME } from "../media/image"
import { imageBytes } from "../media/library"
import { onlyTo, type Get } from "../sync/net"
import type { Build } from "../publish"
import { applied, discardDraft, keepPicture, pictureBytes, plannedChanges, readApplied, saveDraft, siteState, useVersion } from "./content"
import { fieldName } from "./names"
import { createPreviews, type Overlay, type Which } from "./preview"
import { addPicture, createProject, duplicateProject, openProject, pictureOf, planProject, PUBLISHED, removeDraft, saveProject, type ProjectAction } from "./projects"
import { applyChanges, pendingSite, recoverSite } from "./transaction"

type Options = {
  root: string
  backupDir: string
  now: () => Date
  reply: (status: number, body: unknown) => Response
  hold: Hold
  build: Build
  previewBuild?: Build
  studio: () => string
  get?: Get
  /** nothing else writes while the website is being built with new files in it */
  exclusive: <T>(task: () => Promise<T>) => Promise<T>
}

export function siteRoutes({ root, backupDir, now, reply, hold, build, previewBuild, studio, get, exclusive }: Options) {
  const previews = createPreviews(root, studio, previewBuild)
  const notFound = () => reply(404, { error: "not found" })
  const text = (value: unknown) => {
    if (typeof value !== "string") throw new Invalid("something is missing in that request")
    return value
  }
  const action = (value: unknown): ProjectAction => {
    if (value !== "publish" && value !== "unpublish") throw new Invalid("unknown action")
    return value
  }
  const picture = (bytes: Buffer | undefined) => {
    const format = bytes && formatOf(bytes)
    if (!bytes || !format) throw new Invalid("that picture is not there any more")
    return reply(200, { mime: MIME[format], data: bytes.toString("base64") })
  }

  /** an uploaded picture, without the notes a camera or a screenshot tool leaves in it */
  async function uploaded(request: Request) {
    const name = decodeURIComponent(request.headers.get("x-file-name") ?? "")
    const held = hold.take(new Uint8Array(await request.arrayBuffer()), name)
    const clean = await hold.edit({ key: held.key, clean: true })
    const { bytes, look } = hold.get(clean.key)
    return { name: held.name, bytes, format: look.format }
  }

  function overlayOf(which: Which, drafts: boolean): Overlay {
    const overlay: Overlay = new Map()
    if (which === "current") return overlay
    const { changes, review } = plannedChanges(root)
    if (review.errors.length) throw new Invalid(`fix these first: ${review.errors.join("; ")}`)
    for (const [path, data] of changes) overlay.set(path, data)
    if (drafts) {
      for (const project of siteState(root).projects) {
        if (project.state === "published") continue
        const work = planProject(root, project.slug, "publish")
        if (work.review.errors.length) continue
        for (const [path, data] of work.changes) if (path.startsWith(`${PUBLISHED}/`)) overlay.set(path, data)
      }
    }
    return overlay
  }

  /** how many unpublished projects a preview built with drafts would show */
  const privateIn = (overlay: Overlay) =>
    siteState(root).projects.filter((p) => p.state !== "published" && overlay.has(`${PUBLISHED}/${p.slug}/index.md`)).length

  const previewState = (drafts: boolean) => {
    const current = previews.status("current", new Map())
    let proposed: ReturnType<typeof previews.status> & { problem?: string }
    try {
      proposed = previews.status("proposed", overlayOf("proposed", drafts))
    } catch (error) {
      proposed = { ...previews.status("proposed", new Map()), stale: true, problem: (error as Error).message }
    }
    return { current, proposed }
  }

  /** what the live website says it was built from. only asked when you press the button */
  async function online() {
    const content = readApplied(root).content
    const address = new URL("/site-version.json", config.site!)
    let found: unknown
    try {
      const response = await onlyTo(address.origin, 0, get)(address.href, { signal: AbortSignal.timeout(10_000) })
      found = response.ok ? ((await response.json()) as { content?: unknown }).content : undefined
    } catch {
      return { state: "unreachable" as const, at: now().toISOString() }
    }
    const state = typeof found !== "string" ? ("unknown" as const) : content && found === versionOf(content) ? ("same" as const) : ("different" as const)
    return { state, at: now().toISOString() }
  }

  async function handle(request: Request, { pathname, searchParams }: URL) {
    const of = (key: string) => searchParams.get(key) ?? ""
    if (request.method === "GET") {
      if (pathname === "/api/site") return reply(200, { ...siteState(root), pending: pendingSite(root), site: config.site })
      if (pathname === "/api/site/project") return reply(200, openProject(root, of("slug")))
      if (pathname === "/api/site/project/picture") return picture(pictureOf(root, of("slug"), of("name")))
      if (pathname === "/api/site/picture") return picture(pictureBytes(root, of("path")))
      if (pathname === "/api/site/preview") return reply(200, previewState(of("drafts") === "1"))
      return notFound()
    }

    if (pathname === "/api/site/card-picture") {
      const { bytes, format } = await uploaded(request)
      if (format === "gif") throw new Invalid("use a png, jpg or webp for the social card")
      return reply(200, { path: keepPicture(root, bytes, format) })
    }
    if (pathname === "/api/site/project/picture") {
      const slug = of("slug")
      const { name, bytes, format } = await uploaded(request)
      return reply(200, addPicture(root, slug, name, format, bytes))
    }

    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    switch (pathname) {
      case "/api/site/project/picture-from": {
        // a copy from your media library, so the project keeps its own pictures
        const bytes = imageBytes(root, text(input.path))
        if (!bytes) throw new Invalid("that image is not there any more")
        const held = hold.take(bytes, text(input.path).split("/").at(-1)!)
        const clean = hold.get((await hold.edit({ key: held.key, clean: true })).key)
        return reply(200, addPicture(root, text(input.slug), held.name, clean.look.format, clean.bytes))
      }
      case "/api/site/draft":
        return reply(200, saveDraft(root, input.content, text(input.rev)))
      case "/api/site/discard":
        return reply(200, discardDraft(root, text(input.rev)))
      case "/api/site/version":
        return reply(200, useVersion(root, text(input.name), text(input.rev)))
      case "/api/site/plan": {
        const { review, token } = plannedChanges(root)
        return reply(200, { review, token })
      }
      case "/api/site/apply": {
        if (input.confirm !== true) return reply(400, { error: "applying needs your confirmation" })
        const { changes, review } = plannedChanges(root)
        if (review.errors.length) throw new Invalid(`fix these first: ${review.errors.join("; ")}`)
        const result = await exclusive(() => applyChanges({ root, backupDir, changes, token: text(input.token), title: "the site's words and settings", now: now(), build }))
        if (result.ok) applied(root)
        return reply(200, result)
      }
      case "/api/site/recover": {
        if (input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        const direction = input.direction
        return reply(200, await exclusive(() => recoverSite(root, direction, build)))
      }
      case "/api/site/card": {
        const { content, problems } = check(input.content)
        if (!content) throw new Invalid(`fix these first: ${problems.map((p) => `${fieldName(p.path)}: ${p.message}`).join("; ")}`)
        const png = await renderOg({ kind: "home", title: content.site.title, tagline: content.social.tagline }, new URL(config.site!).host)
        return reply(200, { png: png.toString("base64"), fit: await fitTitle(content.site.title, "") })
      }
      case "/api/site/project/create":
        return reply(200, createProject(root, text(input.name), text(input.slug)))
      case "/api/site/project/save":
        return reply(200, saveProject(root, text(input.slug), input))
      case "/api/site/project/duplicate":
        return reply(200, duplicateProject(root, text(input.slug)))
      case "/api/site/project/remove":
        if (input.confirm !== true) return reply(400, { error: "removing needs your confirmation" })
        return reply(200, removeDraft(root, text(input.slug)))
      case "/api/site/project/plan": {
        const { review, token } = planProject(root, text(input.slug), action(input.action))
        return reply(200, { review, token })
      }
      case "/api/site/project/run": {
        if (input.confirm !== true) return reply(400, { error: "this needs your confirmation" })
        const work = planProject(root, text(input.slug), action(input.action))
        if (work.review.errors.length) throw new Invalid(`fix these first: ${work.review.errors.join("; ")}`)
        if (work.token !== text(input.token)) throw new Conflict("files changed since the review. look at it again")
        const title = `${work.review.action} ${work.review.name}`
        return reply(200, await exclusive(() => applyChanges({ root, backupDir, changes: work.changes, token: work.token, title, now: now(), build })))
      }
      case "/api/site/preview/theme":
        previews.setTheme(text(input.theme))
        return reply(200, {})
      case "/api/site/preview/build": {
        const drafts = input.drafts === true
        previews.start("current", new Map())
        const overlay = overlayOf("proposed", drafts)
        previews.start("proposed", overlay, drafts ? privateIn(overlay) : 0)
        return reply(200, previewState(drafts))
      }
      case "/api/site/online":
        return reply(200, await online())
      default:
        return notFound()
    }
  }

  return { handle, previews }
}
