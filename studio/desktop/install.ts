/*
  install.cmd and uninstall.cmd run this. Running it again repairs the install.

  Everything it makes is in one folder, %LOCALAPPDATA%\rinverse-studio, plus
  two shortcuts. Your project, drafts and backups are never touched.

  RINVERSE_STUDIO_HOME and RINVERSE_STUDIO_SHORTCUTS put both somewhere else,
  which is how this is tried out without installing anything.
*/
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { catAt, catPixels, ico } from "./icon"

const MARKER = "# rinverse Studio launcher"
const EXE = "rinverse-studio.exe"
/** everything this program or the launcher puts in its folder. nothing else is removed */
const OURS = [EXE, "config.txt", "cat.ico", "cat.png", "studio.log", "window.txt", "run", "profile"]

const root = join(import.meta.dirname, "../..")
const local = process.env.LOCALAPPDATA
const home = resolve(process.env.RINVERSE_STUDIO_HOME ?? join(local ?? "", "rinverse-studio"))
const shortcutsAt = process.env.RINVERSE_STUDIO_SHORTCUTS ? [resolve(process.env.RINVERSE_STUDIO_SHORTCUTS)] : []
const exe = join(home, EXE)

const stop = (message: string): never => {
  console.error(`\n  ${message}\n`)
  process.exit(1)
}

const run = (command: string[]) => {
  const done = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" })
  return { code: done.exitCode, out: done.stdout.toString() + done.stderr.toString() }
}

const ours = () => existsSync(join(home, "config.txt")) && readFileSync(join(home, "config.txt"), "utf8").startsWith(MARKER)
const notRunning = () => {
  if (existsSync(exe) && run([exe, "--running"]).code !== 0) stop("rinverse Studio is open. close its window first, then run this again.")
}

/** removes a file or folder without ever going through a link */
function remove(path: string) {
  let found: ReturnType<typeof lstatSync>
  try {
    found = lstatSync(path)
  } catch {
    return
  }
  if (found.isDirectory() && !found.isSymbolicLink()) {
    for (const name of readdirSync(path)) remove(join(path, name))
    rmdirSync(path)
  } else {
    try {
      unlinkSync(path)
    } catch {
      rmdirSync(path) // a junction
    }
  }
}

async function install() {
  if (process.platform !== "win32") stop("the desktop launcher is for windows only.")
  if (!process.env.RINVERSE_STUDIO_HOME && !local) stop("LOCALAPPDATA is not set, so there is nowhere to install to.")
  if (!existsSync(join(root, "node_modules/sharp"))) stop("the project's packages are missing. run: bun install")
  const compiler = ["Framework64", "Framework"].map((f) => join(process.env.WINDIR ?? "C:/Windows", "Microsoft.NET", f, "v4.0.30319/csc.exe")).find(existsSync)
  if (!compiler) stop("the .net framework compiler that comes with windows was not found.")
  if (existsSync(home) && readdirSync(home).length && !ours()) stop(`${home} exists and was not made by this installer, so it is left alone.`)
  notRunning()

  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, "config.txt"), `${MARKER}\nproject=${root}\nbun=${process.execPath}\n`)
  const cat = await catPixels(readFileSync(join(root, "src/components/CatArt.astro"), "utf8"))
  writeFileSync(join(home, "cat.ico"), await ico(cat))
  writeFileSync(join(home, "cat.png"), await catAt(cat, 256))

  const built = run([
    compiler!, "/nologo", "/target:winexe", "/optimize+", `/win32icon:${join(home, "cat.ico")}`,
    "/r:System.dll", "/r:System.Drawing.dll", "/r:System.Windows.Forms.dll", `/out:${exe}`,
    join(import.meta.dirname, "host.cs"),
  ])
  if (built.code !== 0) stop(`the launcher could not be built:\n${built.out}`)

  const made = run([exe, "--shortcuts", ...shortcutsAt])
  if (made.code !== 0) stop(`the shortcuts could not be made:\n${made.out}`)
  console.log(`\nrinverse Studio is installed ✦\n  ${home}\n  shortcuts: desktop and start menu\n\ndouble-click "rinverse Studio" to open it.`)
}

function uninstall() {
  if (!existsSync(home)) return console.log("\nnothing to remove: rinverse Studio is not installed.")
  if (!ours()) stop(`${home} was not made by this installer, so it is left alone.`)
  notRunning()
  if (existsSync(exe)) run([exe, "--unshortcut", ...shortcutsAt])
  for (const name of OURS) {
    // edge can take a second to let go of its profile
    for (let tries = 0; ; tries++) {
      try {
        remove(join(home, name))
        break
      } catch (error) {
        if (tries === 20) stop(`${join(home, name)} is still in use. close rinverse Studio and try again. ${(error as Error).message}`)
        Bun.sleepSync(250)
      }
    }
  }
  if (!readdirSync(home).length) rmdirSync(home)
  console.log("\nrinverse Studio is uninstalled. your project, drafts and backups are where they were.")
}

if (process.argv[2] === "uninstall") uninstall()
else await install()
