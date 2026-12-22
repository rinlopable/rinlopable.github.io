/*
  Studio does not read documents itself. A separate program on this computer does,
  outside this repository, and Studio talks to it: one JSON request on stdin, one
  JSON answer on stdout, progress on stderr. README.md next to this file has all
  of it. Without that program everything but the import center works as usual.
*/
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { Invalid } from "../backup"

export const PROTOCOL = 1

export class ConverterMissing extends Invalid {}
export class Stopped extends Error {}

/** STUDIO_IMPORTER_DIR, then .studio/settings.json, then Documents */
export function converterDir(root: string): { dir: string; from: "environment" | "settings" | "default" } {
  if (process.env.STUDIO_IMPORTER_DIR) return { dir: process.env.STUDIO_IMPORTER_DIR, from: "environment" }
  const settings = join(root, ".studio", "settings.json")
  if (existsSync(settings)) {
    const { importerDir } = JSON.parse(readFileSync(settings, "utf8")) as { importerDir?: unknown }
    if (typeof importerDir === "string" && importerDir) return { dir: importerDir, from: "settings" }
  }
  return { dir: join(process.env.USERPROFILE ?? homedir(), "Documents", "rinverse-tools", "importer"), from: "default" }
}

type Manifest = { name: string; protocol: number; command: string[] }

function manifest(dir: string): Manifest | undefined {
  try {
    const data = JSON.parse(readFileSync(join(dir, "converter.json"), "utf8")) as Partial<Manifest>
    if (!Array.isArray(data.command) || !data.command.length || !data.command.every((c) => typeof c === "string")) return undefined
    return { name: String(data.name ?? "converter"), protocol: Number(data.protocol), command: data.command }
  } catch {
    return undefined
  }
}

/** a program inside the converter's folder, or one named by its full path. never something from PATH */
function program(dir: string, name: string) {
  const path = isAbsolute(name) ? name : resolve(dir, name)
  return existsSync(path) ? path : undefined
}

// what a program needs to start on Windows, and nothing else of your environment
const PASS = ["SYSTEMROOT", "TEMP", "TMP", "PATH", "LOCALAPPDATA", "USERPROFILE", "HOME"]
const MAX_ANSWER = 80 * 1024 * 1024

type Run = { seconds?: number; signal?: AbortSignal; onProgress?: (step: string, done: number, total: number) => void }

/** one question to the converter */
export async function ask<T>(root: string, request: { action: string; workspace?: string } & Record<string, unknown>, { seconds = 30, signal, onProgress }: Run = {}): Promise<T> {
  const { dir } = converterDir(root)
  const about = manifest(dir)
  const exe = about && program(dir, about.command[0])
  if (!about || !exe) throw new ConverterMissing("the converter is not set up on this computer")
  if (about.protocol !== PROTOCOL) throw new ConverterMissing(`the converter speaks version ${about.protocol} and studio needs version ${PROTOCOL}`)
  if (signal?.aborted) throw new Stopped("cancelled")

  const args = about.command.slice(1).map((part) => (!part.startsWith("-") && existsSync(join(dir, part)) ? join(dir, part) : part))
  const child = Bun.spawn([exe, ...args], {
    stdin: new Blob([JSON.stringify(request)]),
    stdout: "pipe",
    stderr: "pipe",
    env: Object.fromEntries(PASS.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))),
    cwd: request.workspace ?? dir,
    windowsHide: true,
  })
  let late = false
  const stop = () => child.kill()
  const timer = setTimeout(() => {
    late = true
    stop()
  }, seconds * 1000)
  signal?.addEventListener("abort", stop, { once: true })

  const progress = (async () => {
    let rest = ""
    const decoder = new TextDecoder()
    for await (const chunk of child.stderr) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split(/\r?\n/)
      rest = lines.pop()!.slice(-1000)
      for (const line of lines) {
        const m = line.match(/^progress ([a-z]+) (\d+) (\d+)$/)
        if (m) onProgress?.(m[1], Number(m[2]), Number(m[3]))
      }
    }
  })()
  try {
    const [text] = await Promise.all([new Response(child.stdout).text(), progress, child.exited])
    if (signal?.aborted) throw new Stopped("cancelled")
    if (late) throw new Invalid(`this took longer than ${seconds} seconds, so studio stopped it`)
    let answer: { ok: boolean; error?: string; result?: T }
    try {
      if (text.length > MAX_ANSWER) throw new Error()
      answer = JSON.parse(text)
    } catch {
      throw new Invalid("the converter stopped unexpectedly. the document may be damaged, or need more memory than allowed")
    }
    if (!answer.ok) throw new Invalid(String(answer.error ?? "this document could not be read"))
    return answer.result as T
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", stop)
  }
}

export type Status =
  | { ready: true; dir: string; from: string; name: string; versions: Record<string, string> }
  | { ready: false; dir: string; from: string; reason: "missing" | "incomplete" | "broken"; message: string }

/** is it there, and does it answer? */
export async function converterStatus(root: string): Promise<Status> {
  const { dir, from } = converterDir(root)
  const about = manifest(dir)
  const no = (reason: "missing" | "incomplete" | "broken", message: string): Status => ({ ready: false, dir, from, reason, message })
  if (!existsSync(dir)) return no("missing", "there is no such folder")
  if (!about) return no("missing", "the folder has no converter.json that studio can read")
  if (!program(dir, about.command[0])) return no("incomplete", `it needs its setup: ${about.command[0]} is not there yet`)
  try {
    const found = await ask<{ versions: Record<string, string>; missing: string[]; unwanted?: string[] }>(root, { action: "check" })
    if (found.missing.length) return no("incomplete", `parts of it are missing: ${found.missing.join(", ")}`)
    if (found.unwanted?.length) return no("broken", `it has something it must not have: ${found.unwanted.join(", ")}. run its setup again`)
    return { ready: true, dir, from, name: about.name, versions: found.versions }
  } catch (error) {
    return no("broken", (error as Error).message)
  }
}
