/*
  Studio's local server.

  - listens on 127.0.0.1 only, and answers only to that exact Host
  - a login link carries a one-time code that lives two minutes
  - the session is a token the page keeps in its own tab storage and sends by
    hand. no cookie: the browser would send one to every server on 127.0.0.1
  - sessions end after 4 idle hours, or sooner if you chose so, 12 hours at most, on lock, or with this process
  - every change needs the same Origin and a CSRF token
  - serves a fixed list of its own files: no path from a request touches disk
*/
import { randomBytes, timingSafeEqual } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { catScript, catStyles, loadArt } from "../services/art"
import { createBackup, dailyBackup, Invalid, listBackups, pendingRecovery, planRestore, recover, resolveBackupDir, restore } from "../services/backup"
import { loadHome } from "../services/home"
import { checkLive, markPushed, publishingState, publishingView } from "../services/publishing"
import { searchIndex } from "../services/search"
import { previewExtras, previewStyles, renderArticle } from "../services/render"
import {
  addImage, createWriteup, currentHash, duplicateWriteup, eventList, listTrash, listWriteups, MAX_IMAGE, moveWriteup,
  openWriteup, readAsset, removeImage, removeWriteup, restoreTrash, saveWriteup, solveList,
} from "../services/writeups"
import { NotAllowed } from "./paths"
import { createSafeFs } from "./safe-fs"
import { Conflict, isHeld } from "./store"
import { listVersions, readVersion, restoreVersion, saveVersion } from "../services/history"
import { previewOg } from "../services/og"
import { competitionRoutes } from "../services/competitions/routes"
import { practiceRoutes } from "../services/practice/routes"
import { planUndo, recentUndo, saveUndo } from "../services/undo"
import { calendarRoutes } from "../services/calendar/routes"
import { createGoogle, googleRoutes } from "../services/calendar/google"
import type { SecretStore } from "../services/calendar/vault"
import { createHold } from "../services/media/hold"
import { mediaRoutes } from "../services/media/routes"
import { createCtfd } from "../services/sync/ctfd"
import { syncRoutes } from "../services/sync/routes"
import { createSync, type Net } from "../services/sync/service"
import { applyZone } from "../services/settings/connections"
import { prefsOf } from "../services/settings/preferences"
import { settingsRoutes } from "../services/settings/routes"
import { readSettings } from "../services/settings/store"
import { importRoutes } from "../services/import/routes"
import { statisticsView } from "../services/statistics/routes"
import { upcomingRoutes } from "../services/upcoming/routes"
import { siteRoutes } from "../services/site/routes"
import { type Ask, bindCapture, finishCapture, type How, listCaptures, placeCapture, startCapture, suggestPlace } from "../services/capture"
import { batchOf, planBatch, publishBatch } from "../services/batch"
import { pendingPublish, plan, publish, quickSiteBuild, recoverPublish, siteBuild, type Build } from "../services/publish"
import { type Git, realGit } from "../services/autopublish/git"
import { createAutopublish } from "../services/autopublish/job"
import { autopublishRoutes } from "../services/autopublish/routes"
import { snapshot } from "./snapshot"

const HERE = join(import.meta.dirname, "..")
const FONT = join(HERE, "..", "node_modules", "@fontsource")

const FILES: Record<string, [path: string, type: string]> = {
  "/": [join(HERE, "app/index.html"), "text/html; charset=utf-8"],
  "/favicon.svg": [join(HERE, "..", "public/favicon.svg"), "image/svg+xml"],
  "/preview.js": [join(HERE, "app/preview.js"), "text/javascript; charset=utf-8"],
  "/theme.js": [join(HERE, "app/theme.js"), "text/javascript; charset=utf-8"],
  "/app.css": [join(HERE, "app/app.css"), "text/css; charset=utf-8"],
  "/import.css": [join(HERE, "app/import.css"), "text/css; charset=utf-8"],
  "/competitions.css": [join(HERE, "app/competitions.css"), "text/css; charset=utf-8"],
  "/media.css": [join(HERE, "app/media.css"), "text/css; charset=utf-8"],
  "/settings.css": [join(HERE, "app/settings.css"), "text/css; charset=utf-8"],
  "/calendar.css": [join(HERE, "app/calendar.css"), "text/css; charset=utf-8"],
  "/cal.css": [join(HERE, "app/cal.css"), "text/css; charset=utf-8"],
  "/upcoming.css": [join(HERE, "app/upcoming.css"), "text/css; charset=utf-8"],
  "/statistics.css": [join(HERE, "app/statistics.css"), "text/css; charset=utf-8"],
  "/site.css": [join(HERE, "app/site.css"), "text/css; charset=utf-8"],
  "/motion.css": [join(HERE, "app/motion.css"), "text/css; charset=utf-8"],
  ...Object.fromEntries(
    [["sans", 400], ["sans", 500], ["sans", 600], ["mono", 400], ["mono", 500]].map(([family, weight]) => [
      `/fonts/${family}-${weight}.woff2`,
      [join(FONT, `ibm-plex-${family}/files/ibm-plex-${family}-latin-${weight}-normal.woff2`), "font/woff2"],
    ]),
  ),
}

const SECURITY = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
  "cache-control": "no-store",
}

const FONT_DIR = join(HERE, "..", "src/assets/fonts")
for (const name of readdirSync(FONT_DIR)) {
  if (name.endsWith(".woff2")) FILES[`/preview/fonts/${name}`] = [join(FONT_DIR, name), "font/woff2"]
}

let bundle: Promise<string> | undefined
/** the studio interface and codemirror in one file, built in memory */
const appScript = () =>
  (bundle ??= Bun.build({ entrypoints: [join(HERE, "app/app.js")], target: "browser", minify: true }).then(async (result) => {
    if (!result.success) throw new Error(result.logs.join("\n"))
    return result.outputs[0].text()
  }))

/* the preview frame: sandboxed by header too, no network, nothing but its own files */
const PREVIEW_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"

/** what may go on while a publish builds: your other drafts. store.ts guards which files */
const WHILE_PUBLISHING = /^\/api\/(render|history\/save|capture\/start|writeups(\/(save|duplicate|image|image\/remove))?)$/
const CODE_MS = 2 * 60_000
const MAX_MS = 12 * 3_600_000
const token = () => randomBytes(32).toString("base64url")
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export type Options = {
  root: string; backupDir: string; port: number; now?: () => Date; build?: Build; net?: Net; previewBuild?: Build
  /** a png to use as the tab icon instead of the site's: the desktop launcher's cat */
  icon?: string
  onSignIn?: () => void
  /** where the google calendar address is kept. without one, google calendar is off:
      only the real start passes Windows Credential Manager, so tests can never reach it */
  secrets?: SecretStore
  /** how the calendar is fetched. tests give a pretend one */
  feed?: typeof fetch
  /** publishing from studio. tests give a pretend one */
  git?: Git
  quickBuild?: Build
}

export function createApp({ root, backupDir, port, now = () => new Date(), build = siteBuild, net, previewBuild, icon, onSignIn, git = realGit(root), quickBuild = quickSiteBuild, secrets, feed }: Options) {
  /** requests that may be writing, so whoever owns this process knows when it can end */
  let writing = 0
  /** while the site is being built with new files in place, nothing else changes them */
  let publishing = false
  const codes = new Map<string, number>()
  const sessions = new Map<string, { csrf: string; created: number; seen: number }>()

  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...SECURITY, "content-type": "application/json; charset=utf-8" },
    })

  // from the first start on, studio knows what has changed since
  try {
    publishingState(root, now())
  } catch {}
  const imports = importRoutes(root, backupDir, now, reply)
  const ctfd = createCtfd(root, now, net)
  const syncs = createSync(root, backupDir, now, net)
  const sync = syncRoutes(syncs, ctfd, reply)
  const settings = settingsRoutes(root, backupDir, now, reply, syncs)
  const prefs = () => prefsOf(readSettings(root).data).prefs
  const competitions = competitionRoutes(root, backupDir, now, reply, ctfd.saved)
  const practice = practiceRoutes(root, backupDir, now, reply)
  const calendar = calendarRoutes(root, backupDir, now, reply)
  const google = createGoogle(root, now, { store: secrets, fetcher: feed })
  const googleApi = googleRoutes(google, reply)
  const upcoming = upcomingRoutes(root, now, reply, { get: net?.get, base: net?.bases?.ctftime, timeout: net?.timeout }, google.hide)
  const hold = createHold(now)
  const media = mediaRoutes(root, backupDir, now, reply, hold)
  /** the site page's builds: nothing else writes while one runs on your real files */
  async function exclusive<T>(task: () => Promise<T>) {
    if (publishing) throw new Conflict("publishing is already running")
    publishing = true
    try {
      return await task()
    } finally {
      publishing = false
    }
  }
  /** one publish at a time, and none while an earlier one is still on its way to github */
  function alone<T>(task: () => Promise<T>) {
    if (auto.running()) throw new Conflict("a publish is still being sent. wait for it to finish")
    return exclusive(task)
  }
  const siteApi = siteRoutes({ root, backupDir, now, reply, hold, build, previewBuild, get: net?.get, exclusive, studio: () => `http://127.0.0.1:${app.port}` })
  const auto = createAutopublish({ root, backupDir, now, git, get: net?.get ?? fetch, build, quickBuild })
  const autoApi = autopublishRoutes(auto, reply, exclusive)
  const nonce = token()
  const serve = (content: string | Uint8Array<ArrayBuffer>, type: string, extra: Record<string, string> = {}) =>
    new Response(content, { headers: { ...SECURITY, "content-type": type, "x-dns-prefetch-control": "off", ...extra } })

  /** the preview frame has an opaque origin, so its own files must be loadable from there */
  const FRAME = { "cross-origin-resource-policy": "cross-origin", "access-control-allow-origin": "*" }

  async function asset(pathname: string) {
    const js = "text/javascript; charset=utf-8"
    const css = "text/css; charset=utf-8"
    if (pathname === "/") {
      const html = readFileSync(join(HERE, "app/index.html"), "utf8").replaceAll("__NONCE__", nonce)
      // an icon is only ever given by the desktop launcher
      const page = icon ? html.replace("<html ", "<html data-desktop ") : html
      return serve(page, "text/html; charset=utf-8", {
        // the site page shows its previews from their own ports on this machine
        "content-security-policy": SECURITY["content-security-policy"].replace("style-src 'self'", `style-src 'self' 'nonce-${nonce}'`).replace("frame-src 'self'", "frame-src 'self' http://127.0.0.1:*"),
      })
    }
    if (pathname === "/preview.html") {
      return serve(readFileSync(join(HERE, "app/preview.html")), "text/html; charset=utf-8", { "content-security-policy": PREVIEW_CSP, ...FRAME })
    }
    if (pathname === "/app.js") return serve(await appScript(), js)
    if (pathname === "/cat.css") return serve(catStyles(createSafeFs(root)), css)
    if (pathname === "/cat.js") return serve(catScript(createSafeFs(root)), js)
    if (pathname === "/preview.css") return serve(await previewStyles(createSafeFs(root)), css, FRAME)
    if (pathname === "/preview-extras.js") return serve(await previewExtras(createSafeFs(root)), js, FRAME)
    if (icon && pathname === "/favicon.svg") return serve(readFileSync(icon), "image/png")
    const file = Object.hasOwn(FILES, pathname) ? FILES[pathname] : undefined
    if (!file) return reply(404, { error: "not found" })
    const framed = pathname === "/preview.js" || pathname.startsWith("/preview/")
    return serve(readFileSync(file[0]), file[1], framed ? FRAME : {})
  }

  const text = (value: unknown) => {
    if (typeof value !== "string") throw new Invalid("something is missing in that request")
    return value
  }

  /** quick capture: the draft here, its solve through the practice and competition routes */
  async function captures(request: Request, url: URL) {
    const { pathname } = url
    const input = await body(request)
    switch (pathname) {
      case "/api/capture/start":
        return reply(200, startCapture(root, input as Ask, now()))
      case "/api/capture/where":
        return reply(200, suggestPlace(root, text(input.id)))
      case "/api/capture/place":
        return reply(200, { id: placeCapture(root, text(input.id), { event: text(input.event), slug: text(input.slug), how: (input.how || undefined) as How | undefined }) })
      case "/api/capture/bind":
        bindCapture(root, text(input.key), text(input.uid))
        return reply(200, {})
      case "/api/capture/state":
        finishCapture(root, text(input.key), text(input.state) as Ask["state"])
        return reply(200, {})
      default:
        return reply(404, { error: "not found" })
    }
  }

  /** write-ups and their preview */
  async function writeups(request: Request, url: URL) {
    const { pathname } = url
    const id = url.searchParams.get("id") ?? ""
    if (request.method === "GET") {
      if (pathname === "/api/writeups") {
        return reply(200, snapshot(() => ({ writeups: listWriteups(root), events: eventList(root), solves: solveList(root), trash: listTrash(root) })))
      }
      if (pathname === "/api/writeups/doc") return reply(200, openWriteup(root, id))
      if (pathname === "/api/writeups/version") return reply(200, { hash: currentHash(root, id) })
      if (pathname === "/api/writeups/asset") return reply(200, readAsset(root, id, url.searchParams.get("ref") ?? ""))
      return reply(404, { error: "not found" })
    }

    const input = await body(request)
    const change = input as Parameters<typeof saveWriteup>[2]
    switch (pathname) {
      case "/api/writeups":
        return reply(200, { id: createWriteup(root, input as Parameters<typeof createWriteup>[1], prefs().editor.template) })
      case "/api/writeups/save":
        text(change.hash)
        return reply(200, saveWriteup(root, text(input.id), change, now()))
      case "/api/writeups/duplicate":
        return reply(200, { id: duplicateWriteup(root, text(input.id)) })
      case "/api/writeups/move":
        return reply(200, { id: moveWriteup(root, text(input.id), input as { slug?: string; event?: string; hash: string }) })
      case "/api/writeups/delete":
        if (input.confirm !== true) return reply(400, { error: "a delete needs your confirmation" })
        return reply(200, { trash: removeWriteup(root, backupDir, text(input.id), now()) })
      case "/api/writeups/trash/restore":
        restoreTrash(root, text(input.trash))
        return reply(200, {})
      case "/api/writeups/image": {
        const data = text(input.data)
        if (data.length > MAX_IMAGE * 1.4) throw new Invalid("images can be 10 MB at most")
        return reply(200, addImage(root, text(input.id), text(input.name), Uint8Array.from(Buffer.from(data, "base64"))))
      }
      case "/api/writeups/image/remove":
        removeImage(root, text(input.id), text(input.name))
        return reply(200, {})
      case "/api/render": {
        const meta = (input.meta ?? {}) as Record<string, unknown>
        return reply(200, await renderArticle({ body: text(input.body), meta, group: String(input.group ?? ""), draft: input.draft !== false }))
      }
      default:
        return reply(404, { error: "not found" })
    }
  }

  /** earlier versions, the social card, and publishing */
  async function workflow(request: Request, url: URL) {
    const { pathname } = url
    const id = url.searchParams.get("id") ?? ""
    if (request.method === "GET") {
      if (pathname === "/api/history") return reply(200, { versions: listVersions(root, id) })
      if (pathname === "/api/history/version") return reply(200, readVersion(root, id, url.searchParams.get("v") ?? ""))
      if (pathname === "/api/publish/pending") return reply(200, { pending: pendingPublish(root), running: publishing })
      return reply(404, { error: "not found" })
    }
    const input = await body(request)
    const action = () => {
      if (input.action !== "publish" && input.action !== "update" && input.action !== "unpublish") throw new Invalid("unknown action")
      return {
        id: text(input.id),
        action: input.action,
        date: typeof input.date === "string" ? input.date : undefined,
        slug: typeof input.slug === "string" ? input.slug : undefined,
        markUpdated: input.markUpdated === true,
        solve: typeof input.solve === "string" ? input.solve : undefined,
      } as const
    }
    switch (pathname) {
      case "/api/og":
        return reply(200, await previewOg(input))
      case "/api/history/save":
        saveVersion(root, text(input.id), now())
        return reply(200, {})
      case "/api/history/restore":
        if (input.confirm !== true) return reply(400, { error: "a restore needs your confirmation" })
        return reply(200, restoreVersion(root, text(input.id), { version: text(input.version), hash: text(input.hash) }, now()))
      case "/api/publish/batch/plan": {
        const { review, token } = planBatch(root, batchOf(input), now())
        return reply(200, { review, token })
      }
      case "/api/publish/batch/run": {
        if (input.confirm !== true) return reply(400, { error: "publishing needs your confirmation" })
        const items = batchOf(input)
        return reply(200, await alone(() => publishBatch({ root, backupDir, now: now(), build, items, token: text(input.token) })))
      }
      case "/api/publish/plan": {
        const { review, token } = plan(root, action(), now())
        return reply(200, { review, token })
      }
      case "/api/publish/run":
      case "/api/publish/recover": {
        const run = pathname.endsWith("run")
        if (run && input.confirm !== true) return reply(400, { error: "publishing needs your confirmation" })
        if (!run && input.direction !== "finish" && input.direction !== "undo") return reply(400, { error: "choose finish or undo" })
        const request_ = run ? action() : undefined
        return reply(200, await alone(async () => request_
          ? await publish({ ...request_, root, backupDir, token: text(input.token), now: now(), build })
          : await recoverPublish(root, input.direction as "finish" | "undo", build)))
      }
      default:
        return reply(404, { error: "not found" })
    }
  }

  function sessionOf(request: Request) {
    const id = request.headers.get("authorization")?.match(/^Bearer ([\w-]+)$/)?.[1]
    const session = id ? sessions.get(id) : undefined
    if (!session) return undefined
    const time = now().getTime()
    if (time - session.seen > prefs().privacy.lockMinutes * 60_000 || time - session.created > MAX_MS) {
      sessions.delete(id!)
      ctfd.forget(id!)
      return undefined
    }
    session.seen = time
    return { id: id!, ...session }
  }

  /** taking back a save that touched more than one kind of file */
  async function undo(request: Request, pathname: string) {
    const input = await body(request)
    const id = text((input.op as { id?: unknown } | undefined)?.id)
    if (pathname.endsWith("plan")) {
      const { preview, token, empty } = planUndo(root, id, now())
      return reply(200, { preview, token, empty })
    }
    if (input.confirm !== true) return reply(400, { error: "saving needs your confirmation" })
    return reply(200, saveUndo(root, id, text(input.token), now()))
  }

  const body = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>

  /** what you say you pushed, and what the live website has. neither touches your content */
  async function standing(request: Request, pathname: string) {
    const input = await body(request)
    const word = (value: unknown) => {
      if (typeof value !== "string") throw new Invalid("something is missing in that request")
      return value
    }
    if (pathname === "/api/publishing/pushed") {
      if (input.confirm !== true || !Array.isArray(input.files)) return reply(400, { error: "say which files you pushed" })
      const files = input.files.map((f) => {
        const { path, sha } = (f ?? {}) as { path?: unknown; sha?: unknown }
        return { path: word(path), sha: typeof sha === "string" ? sha : null }
      })
      return reply(200, markPushed(root, now(), files))
    }
    if (pathname === "/api/publishing/check") {
      if (!Array.isArray(input.ids)) return reply(400, { error: "say which write-ups to look for" })
      return reply(200, { results: await checkLive(root, now(), input.ids.slice(0, 500).map(word), net?.get ?? fetch) })
    }
    return reply(404, { error: "not found" })
  }

  /** backups, restore and recovery */
  async function backups(request: Request, pathname: string) {
    const dir = resolveBackupDir(root, backupDir)
    const [id, action] = pathname.slice("/api/backups/".length).split("/")
    const reading = request.method === "GET"
    if (pathname === "/api/backups") {
      if (reading) return reply(200, { dir, backups: listBackups(dir), interrupted: pendingRecovery(root) })
      const { count, id } = createBackup({ root, dir, kind: "manual", now: now() })
      return reply(200, { id, count })
    }
    if (pathname === "/api/recovery" && !reading) {
      const { action } = await body(request)
      if (action !== "finish" && action !== "undo") return reply(400, { error: "choose finish or undo" })
      return reply(200, recover(root, dir, action))
    }
    if (!pathname.startsWith("/api/backups/")) return reply(404, { error: "not found" })
    if (reading && !action) return reply(200, planRestore(root, dir, id))
    if (!reading && action === "restore") {
      const { token, confirm } = await body(request)
      if (confirm !== true || typeof token !== "string") return reply(400, { error: "a restore needs your confirmation" })
      return reply(200, restore({ root, dir, id, token, now: now() }))
    }
    return reply(404, { error: "not found" })
  }

  async function handle(request: Request): Promise<Response> {
    const host = `127.0.0.1:${app.port}`
    const origin = `http://${host}`
    // another name for this machine is how DNS rebinding gets in
    if (request.headers.get("host") !== host) return reply(403, { error: "wrong host" })
    const url = new URL(request.url)
    const { pathname } = url
    const reading = request.method === "GET"

    if (!pathname.startsWith("/api/")) return reading ? asset(pathname) : reply(404, { error: "not found" })

    const from = request.headers.get("origin")
    const site = request.headers.get("sec-fetch-site")
    // other ports on this machine count as the "same site", so ask for the same origin
    if ((from !== null && from !== origin) || (site !== null && site !== "same-origin")) {
      return reply(403, { error: "wrong origin" })
    }
    if (!reading && from !== origin) return reply(403, { error: "wrong origin" })

    if (pathname === "/api/session" && request.method === "POST") {
      const { code } = await body(request)
      const expires = typeof code === "string" ? codes.get(code) : undefined
      if (typeof code === "string") codes.delete(code)
      if (!expires || expires < now().getTime()) return reply(401, { error: "this link was already used or is too old" })
      const id = token()
      const csrf = token()
      sessions.set(id, { csrf, created: now().getTime(), seen: now().getTime() })
      onSignIn?.()
      // a failed automatic backup is said, and never keeps you out
      let backupError: string | undefined
      try {
        dailyBackup({ root, dir: resolveBackupDir(root, backupDir), now: now() })
      } catch (error) {
        backupError = (error as Error).message
      }
      return reply(200, { token: id, csrf, ...(backupError && { backupError }) })
    }

    // also after a restore, or an edit outside of studio
    applyZone(root)
    const session = sessionOf(request)
    if (!session) return reply(401, { error: "not signed in" })

    if (!reading) {
      if (request.method !== "POST") return reply(405, { error: "not allowed" })
      if (!same(request.headers.get("x-studio-csrf") ?? "", session.csrf)) return reply(403, { error: "missing token" })
      if (pathname === "/api/session/end") {
        sessions.delete(session.id)
        ctfd.forget(session.id)
        hold.clear()
        return reply(200, {})
      }
      // a site preview holds nothing, so there only the renderer goes on
      if (publishing && !(isHeld(root) ? WHILE_PUBLISHING.test(pathname) : pathname === "/api/render")) return reply(409, { error: "publishing is running. try again in a moment" })
      if (pathname === "/api/undo/plan" || pathname === "/api/undo/save") return undo(request, pathname)
      if (/^\/api\/auto\//.test(pathname)) return autoApi(request, pathname)
      // before "publish", which would take these too
      if (/^\/api\/publishing\//.test(pathname)) return standing(request, pathname)
      if (/^\/api\/(history|publish|og)/.test(pathname)) return workflow(request, url)
      if (/^\/api\/import(\/|$)/.test(pathname)) return imports(request, url)
      if (/^\/api\/competitions(\/|$)/.test(pathname)) return competitions(request, url)
      if (/^\/api\/practice(\/|$)/.test(pathname)) return practice(request, url)
      if (/^\/api\/calendar(\/|$)/.test(pathname)) return calendar(request, url)
      if (/^\/api\/upcoming(\/|$)/.test(pathname)) return upcoming(request, url)
      if (/^\/api\/google(\/|$)/.test(pathname)) return googleApi(request, url)
      if (/^\/api\/capture(\/|$)/.test(pathname)) return captures(request, url)
      if (/^\/api\/media(\/|$)/.test(pathname)) return media(request, url)
      if (/^\/api\/settings(\/|$)/.test(pathname)) return settings(request, url)
      if (/^\/api\/sync(\/|$)/.test(pathname)) return sync(request, url, session.id)
      if (/^\/api\/site(\/|$)/.test(pathname)) return siteApi.handle(request, url)
      return /^\/api\/(writeups|render)/.test(pathname) ? writeups(request, url) : backups(request, pathname)
    }

    if (pathname === "/api/session") return reply(200, {})
    if (pathname === "/api/auto") return autoApi(request, pathname)
    if (pathname === "/api/capture") return reply(200, { captures: listCaptures(root) })
    if (pathname === "/api/undo") return reply(200, { changes: recentUndo(root) })
    if (pathname === "/api/publishing") return reply(200, publishingView(root, now()))
    if (pathname === "/api/dashboard") return reply(200, loadHome({ root, backupDir, now: now(), imports: imports.list }))
    if (pathname === "/api/search" && request.method === "GET") return reply(200, searchIndex(root, now()))
    // read only: there is nothing to post to
    if (pathname === "/api/statistics") return reply(200, statisticsView(root, now(), url.searchParams))
    if (pathname === "/api/art") return reply(200, loadArt(createSafeFs(root)))
    if (pathname.startsWith("/api/writeups")) return writeups(request, url)
    if (/^\/api\/(history|publish)/.test(pathname)) return workflow(request, url)
    if (/^\/api\/import(\/|$)/.test(pathname)) return imports(request, url)
    if (/^\/api\/competitions(\/|$)/.test(pathname)) return competitions(request, url)
    if (/^\/api\/practice(\/|$)/.test(pathname)) return practice(request, url)
    if (/^\/api\/calendar(\/|$)/.test(pathname)) return calendar(request, url)
    if (/^\/api\/upcoming(\/|$)/.test(pathname)) return upcoming(request, url)
    if (/^\/api\/google(\/|$)/.test(pathname)) return googleApi(request, url)
    if (/^\/api\/media(\/|$)/.test(pathname)) return media(request, url)
    if (/^\/api\/settings(\/|$)/.test(pathname)) return settings(request, url)
    if (/^\/api\/sync(\/|$)/.test(pathname)) return sync(request, url, session.id)
    if (/^\/api\/site(\/|$)/.test(pathname)) return siteApi.handle(request, url)
    return backups(request, pathname)
  }

  const app = {
    port,
    previews: siteApi.previews,
    newCode() {
      const code = token()
      codes.set(code, now().getTime() + CODE_MS)
      return code
    },
    busy: () => writing + (auto.running() ? 1 : 0),
    fetch: (request: Request) => {
      const writes = request.method !== "GET" ? 1 : 0
      writing += writes
      return handle(request)
        .catch((error: Error) => {
          const status = error instanceof Conflict ? 409 : error instanceof NotAllowed ? 403 : error instanceof Invalid ? 400 : 500
          const { detail, backups } = error as { detail?: string; backups?: true }
          return reply(status, { error: error.message, ...(error instanceof Invalid && detail && { detail }), ...(backups && { backups }) })
        })
        .finally(() => (writing -= writes))
    },
  }
  return app
}

export function startStudio(options: Options) {
  const app = createApp(options)
  const server = Bun.serve({ hostname: "127.0.0.1", port: options.port, fetch: app.fetch, idleTimeout: 240 })
  // port 0 means "any free one"
  app.port = server.port!
  const url = `http://127.0.0.1:${server.port}/`
  // previews are servers and temporary folders of their own: they end with studio
  const stop = server.stop.bind(server)
  server.stop = (force?: boolean) => {
    app.previews.close()
    return stop(force)
  }
  process.once("exit", () => app.previews.close())
  return { server, url, link: () => `${url}#code=${app.newCode()}`, busy: app.busy }
}
