/*
  The server side of the desktop launcher. The Windows program (host.cs) owns
  the window, this owns studio. They talk over this process's own pipes.

    reads   open | stop
    writes  @ready <port> | @open | @signed-in | @busy <n> | @error <code> <text>

  The one-time login link goes into run/start.html only, which the window opens.
  It is never said, logged or put on a command line, and the file is removed as
  soon as the link is used. When the pipe closes, the window's owner is gone and
  studio ends, after whatever it is writing.
*/
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { startStudio } from "../server/app"
import { backupDirSetting } from "../services/backup"
import { sweepTemp } from "../services/temp"

const LINK_MS = 2 * 60_000

export type Launch = {
  root: string
  backupDir: string
  /** where start.html goes. private to this Windows account */
  runDir: string
  port: number
  icon?: string
  input: AsyncIterable<string>
  say: (line: string) => void
}

const isStudio = async (port: number) => {
  try {
    const page = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000) })
    return (await page.text()).includes("<title>rinverse studio</title>")
  } catch {
    return false
  }
}

export async function runLauncher({ root, backupDir, runDir, port, icon, input, say }: Launch): Promise<number> {
  const page = join(runDir, "start.html")
  let expiry: ReturnType<typeof setTimeout> | undefined
  const forget = () => {
    clearTimeout(expiry)
    rmSync(page, { force: true })
  }
  const options = {
    root,
    backupDir,
    icon,
    secrets: Bun.secrets,
    onSignIn: () => {
      forget()
      say("@signed-in")
    },
  }

  let studio: ReturnType<typeof startStudio>
  try {
    try {
      studio = startStudio({ ...options, port })
    } catch (error) {
      if ((error as { code?: string }).code !== "EADDRINUSE") throw error
      // a second studio on one project is what this avoids. a stranger's port is just taken
      if (await isStudio(port)) {
        say("@error studio-running studio is already running")
        return 2
      }
      studio = startStudio({ ...options, port: 0 })
    }
  } catch (error) {
    say(`@error start ${(error as Error).message.replaceAll("\n", " ")}`)
    return 1
  }

  forget()
  mkdirSync(runDir, { recursive: true })
  sweepTemp(root)

  let busy = 0
  const watch = setInterval(() => {
    if (studio.busy() !== busy) say(`@busy ${(busy = studio.busy())}`)
  }, 100)
  say(`@ready ${studio.server.port}`)

  return new Promise((done) => {
    let stopping = 0
    let over = false
    const end = () => {
      over = true
      clearInterval(watch)
      forget()
      studio.server.stop(true)
      done(0)
    }
    // waits for saves, publishing and backups. a reopen in between calls it off
    const stop = async () => {
      const mine = ++stopping
      while (studio.busy() && mine === stopping) await Bun.sleep(100)
      if (mine === stopping && !over) end()
    }
    const open = () => {
      stopping++
      forget()
      writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>rinverse Studio</title><body style="background:#111111"><script>location.replace(${JSON.stringify(studio.link())})</script>\n`)
      expiry = setTimeout(forget, LINK_MS)
      say("@open")
    }
    ;(async () => {
      for await (const line of input) {
        if (over) return
        if (line.trim() === "open") open()
        if (line.trim() === "stop") stop()
      }
      stop()
    })()
  })
}

if (import.meta.main) {
  const root = join(import.meta.dirname, "../..")
  const [runDir, icon] = process.argv.slice(2)
  // the window's owner may be gone while we finish: a broken pipe is not a failure
  process.stdout.on("error", () => {})
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(signal, () => {})
  const code = await runLauncher({
    root,
    backupDir: backupDirSetting(root),
    runDir,
    port: Number(process.env.STUDIO_PORT ?? 4310),
    icon,
    input: console,
    say: (line) => process.stdout.write(`${line}\n`),
  })
  // exit() is what clears the previews and temporary folders
  process.exit(code)
}
