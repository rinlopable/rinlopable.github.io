/*
  The website built somewhere else. A preview copies the public source into a
  temporary folder, puts the proposed changes there, builds it, and serves the
  result on this computer only. Nothing it makes is ever inside the project.
*/
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, readFileSync } from "node:fs"
import { dirname, join, resolve, sep } from "node:path"
import { sha256 } from "../../server/store"
import { tidyLog } from "../failure"
import type { Build } from "../publish"
import { beforeClearing, makeTemp, removeTemp } from "../temp"

export type Which = "current" | "proposed"
export type Overlay = Map<string, Buffer | null>

const PREFIX = "rinverse-preview-"
const COPIED = ["src", "public", "data", "astro.config.ts", "tsconfig.json", "package.json"]
const BUILD_MINUTES = 5

/** its own caches, so nothing made here is ever seen by a real build */
export const PREVIEW_CONFIG = `import base from "./astro.config"
export default { ...base, cacheDir: "./.cache", outDir: "./dist", vite: { ...base.vite, cacheDir: "./.vite" } }
`

export const astroBuild: Build = async (copy) => {
  const node = Bun.which("node") ?? process.execPath
  const child = Bun.spawn([node, join(copy, "node_modules/astro/bin/astro.mjs"), "build", "--config", "preview.config.mjs"], {
    cwd: copy, stdout: "pipe", stderr: "pipe", env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", ASTRO_TELEMETRY_DISABLED: "1" },
  })
  const timer = setTimeout(() => child.kill(), BUILD_MINUTES * 60_000)
  // closing studio stops the build, so its folder can be cleared
  const done = beforeClearing(() => child.kill())
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  done()
  return { ok: code === 0, log: `${out}\n${errors}`.trim().slice(-20_000) }
}

export function assemble(root: string, overlay: Overlay) {
  const copy = makeTemp(PREFIX, root)
  try {
    fill(root, overlay, copy)
  } catch (error) {
    removeTemp(copy)
    throw error
  }
  return copy
}

function fill(root: string, overlay: Overlay, copy: string) {
  const privateData = join(resolve(root), "data", "activity", "private")
  for (const name of COPIED) {
    const from = join(root, name)
    if (existsSync(from)) cpSync(from, join(copy, name), { recursive: true, filter: (at) => resolve(at) !== privateData && !lstatSync(at).isSymbolicLink() })
  }
  for (const [path, data] of overlay) {
    const at = join(copy, path)
    if (data === null) rmSync(at, { force: true })
    else {
      mkdirSync(dirname(at), { recursive: true })
      writeFileSync(at, data)
    }
  }
  writeFileSync(join(copy, "preview.config.mjs"), PREVIEW_CONFIG)
  symlinkSync(join(resolve(root), "node_modules"), join(copy, "node_modules"), "junction")
}

/** every file the preview is made from, to know when it is out of date */
export function fingerprint(root: string, overlay: Overlay) {
  const seen: string[] = []
  const walk = (path: string) => {
    const at = join(root, path)
    if (!existsSync(at) || path === "data/activity/private") return
    const info = statSync(at)
    if (info.isDirectory()) for (const name of readdirSync(at).sort()) walk(`${path}/${name}`)
    else seen.push(`${path}:${info.size}:${info.mtimeMs}`)
  }
  for (const name of COPIED) walk(name)
  return sha256(JSON.stringify([seen, [...overlay].map(([p, d]) => [p, d && sha256(d)]).sort()])).slice(0, 16)
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", json: "application/json",
  xml: "application/xml", txt: "text/plain; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", woff2: "font/woff2", woff: "font/woff", ico: "image/x-icon", pdf: "application/pdf",
}

/*
  the two previews are on other ports than studio, so it cannot reach into them.
  each tells studio how far down it is, and goes where studio says
*/
const scrollShare = (studio: string) => `<script>(()=>{let quiet=0
const room=()=>Math.max(1,document.documentElement.scrollHeight-innerHeight)
addEventListener("scroll",()=>{if(Date.now()>quiet)parent.postMessage({rinScroll:scrollY/room()},"${studio}")},{passive:true})
addEventListener("message",(e)=>{if(e.origin!=="${studio}")return
if(e.data&&e.data.rinStill){const s=document.createElement("style");s.textContent="*,::before,::after{animation:none!important;transition:none!important}@view-transition{navigation:none}";document.head.append(s)}
const to=e.data&&e.data.rinScrollTo
if(typeof to!=="number")return
quiet=Date.now()+150
scrollTo({top:to*room(),behavior:"instant"})})})()</script>`

/** serves one built folder on its own port: another origin than studio, with no session and nothing to write */
function serve(dist: string, studio: string, theme: () => string) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (request.method !== "GET" || request.headers.get("host") !== `127.0.0.1:${server.port}`) return new Response("no", { status: 403 })
      let path: string
      try {
        path = decodeURIComponent(new URL(request.url).pathname)
      } catch {
        return new Response("no", { status: 400 })
      }
      let file = resolve(dist, `.${path}`)
      if (file !== dist && !file.startsWith(dist + sep)) return new Response("no", { status: 404 })
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html")
      let status = 200
      if (!existsSync(file)) [file, status] = [join(dist, "404.html"), 404]
      if (!existsSync(file)) return new Response("not found", { status: 404 })
      const type = TYPES[file.split(".").pop()!.toLowerCase()] ?? "application/octet-stream"
      let body: string | Buffer<ArrayBuffer> = readFileSync(file) as Buffer<ArrayBuffer>
      if (type.startsWith("text/html")) {
        const pick = theme()
        const set = (pick ? `<script>try{localStorage.theme="${pick}"}catch(e){}</script>` : `<script>try{localStorage.removeItem("theme")}catch(e){}</script>`) + scrollShare(studio)
        body = body.toString("utf8").replace(/<head[^>]*>/i, (head) => head + set)
      }
      return new Response(body, {
        status,
        headers: {
          "content-type": type,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy":
            "default-src 'self' 'unsafe-inline' data:; img-src 'self' data: https://github.com https://avatars.githubusercontent.com; " +
            `base-uri 'none'; form-action 'none'; frame-ancestors ${studio}`,
        },
      })
    },
  })
  return server
}

type Job = { private: number; key: string; state: "building" | "ready" | "failed"; log: string; folder?: string; server?: ReturnType<typeof serve>; pages: string[] }

export function createPreviews(root: string, studio: () => string, build: Build = astroBuild) {
  const jobs = new Map<Which, Job>()
  let theme = ""
  let queue: Promise<unknown> = Promise.resolve()

  const drop = (which: Which) => {
    const job = jobs.get(which)
    jobs.delete(which)
    job?.server?.stop(true)
    if (job?.folder && job.state !== "building") removeTemp(job.folder)
  }

  function pagesIn(dist: string, at = ""): string[] {
    return readdirSync(join(dist, at), { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? pagesIn(dist, `${at}/${d.name}`) : d.name === "index.html" ? [at || "/"] : [])
  }

  return {
    setTheme: (next: string) => { theme = next === "light" || next === "dark" ? next : "" },

    start(which: Which, overlay: Overlay, privateDrafts = 0) {
      const key = fingerprint(root, overlay)
      const old = jobs.get(which)
      if (old && old.key === key && old.state !== "failed") {
        old.private = privateDrafts
        return
      }
      drop(which)
      const job: Job = { key, private: privateDrafts, state: "building", log: "", pages: [] }
      jobs.set(which, job)
      // one build at a time, so your computer stays usable
      queue = queue.then(async () => {
        if (jobs.get(which) !== job) return
        try {
          job.folder = assemble(root, overlay)
          const result = await build(job.folder)
          if (jobs.get(which) !== job) return void removeTemp(job.folder)
          const dist = join(job.folder, "dist")
          if (!result.ok || !existsSync(join(dist, "index.html"))) {
            job.state = "failed"
            job.log = tidyLog(result.log, job.folder).slice(-4000)
            removeTemp(job.folder)
            return
          }
          job.server = serve(dist, studio(), () => theme)
          job.pages = pagesIn(dist).sort()
          job.state = "ready"
        } catch (error) {
          job.state = "failed"
          job.log = (error as Error).message
          if (job.folder) removeTemp(job.folder)
        }
      })
    },

    status(which: Which, overlay: Overlay) {
      const job = jobs.get(which)
      if (!job) return { state: "none" as const, stale: false, pages: [] as string[] }
      return {
        state: job.state,
        stale: job.key !== fingerprint(root, overlay),
        url: job.server && `http://127.0.0.1:${job.server.port}`,
        pages: job.pages,
        private: job.private,
        log: job.log || undefined,
      }
    },

    idle: () => queue,
    close: () => { for (const which of [...jobs.keys()]) drop(which) },
  }
}
