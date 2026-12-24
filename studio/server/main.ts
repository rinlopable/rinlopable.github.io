/*
  bun run studio     starts rinverse studio on this computer only. ctrl+c stops it.
*/
import { createInterface } from "node:readline"
import { join } from "node:path"
import { backupDirSetting } from "../services/backup"
import { sweepTemp } from "../services/temp"
import { startStudio } from "./app"

const port = Number(process.env.STUDIO_PORT ?? 4310)

try {
  const root = join(import.meta.dirname, "../..")
  // preview folders from a run that was cut off
  const swept = sweepTemp(root).length
  if (swept) console.log(`cleared ${swept} temporary folder${swept > 1 ? "s" : ""} from an earlier run.`)
  // leaving through exit() is what clears the previews
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(signal, () => process.exit(0))
  // the one secret studio keeps, the google calendar address, goes to Windows Credential Manager
  const studio = startStudio({ root, backupDir: backupDirSetting(root), port, secrets: Bun.secrets })
  const show = () =>
    console.log(`\nrinverse studio ✦\n  open (works once, within 2 minutes):\n  ${studio.link()}\n\n  enter = a new link · ctrl+c = stop`)
  show()
  createInterface({ input: process.stdin }).on("line", show).on("SIGINT", () => process.exit(0))
} catch (error) {
  console.error(`studio could not start on port ${port}: ${(error as Error).message}`)
  if ((error as { code?: string }).code === "EADDRINUSE") console.error("is studio already running? or set STUDIO_PORT to another number.")
  process.exitCode = 1
}
