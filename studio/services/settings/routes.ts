/* What the settings page may ask for. */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { zoneLabel } from "../../../src/lib/time"
import { Conflict } from "../../server/store"
import { backupDirSetting, backupStatus, Invalid, resolveBackupDir } from "../backup"
import { loadDashboard } from "../dashboard"
import { pendingSave } from "../competitions/service"
import { ctfEvents, listWriteups } from "../writeups"
import { eventId } from "../../../src/lib/ctfd"
import type { Sync } from "../sync/service"
import { baseOf, connectionsOf, type Op, planConnection, saveConnection, siteZone } from "./connections"
import { checkHealth, lastHealth, storageOf } from "./health"
import { cleared, isOwn, prefsOf, problemsOf, sameValue, type Section, SECTIONS, stored } from "./preferences"
import { changeSettings, earlier, earlierSettings, isObject, type Raw, readSettings, repairSettings } from "./store"

const EXPORT = "rinverse studio preferences"

/** what studio needs before it draws anything */
export function startOf(root: string) {
  const { data, hash, problem } = readSettings(root)
  const { prefs, wrong } = prefsOf(data)
  const { zone, changed, problem: zoneProblem } = siteZone(root)
  return { prefs, hash, wrong, problem, site: { zone, label: zoneLabel(zone), changed, problem: zoneProblem } }
}

export function settingsRoutes(root: string, backupDir: string, now: () => Date, reply: (status: number, body: unknown) => Response, sync: Sync) {
  const attempt = <T>(run: () => T): T | { problem: string } => {
    try {
      return run()
    } catch (error) {
      return { problem: (error as Error).message }
    }
  }
  const hashOf = (value: unknown) => {
    if (value !== null && typeof value !== "string") throw new Invalid("something is missing in that request")
    return value
  }
  const sectionOf = (value: unknown): Section => {
    if (!SECTIONS.includes(value as Section)) throw new Invalid("there is no such section")
    return value as Section
  }

  function page() {
    const next = backupDirSetting(root)
    return {
      ...startOf(root),
      base: baseOf(root),
      canGoBack: earlier(root).length > 0,
      connections: attempt(() => connectionsOf(root)),
      sync: attempt(() => { const { startup, platforms } = sync.view(); return { startup, platforms } }),
      competitions: attempt(() => ({ pending: Boolean(pendingSave(root)), list: ctfEvents(root).map((e) => ({ id: eventId(e), name: e.name, solves: e.solves.length, names: Boolean(e.showNames) })) })),
      backup: { dir: backupDir, next: next === backupDir ? undefined : next, fixed: Boolean(process.env.STUDIO_BACKUP_DIR), status: attempt(() => backupStatus(root, resolveBackupDir(root, backupDir))), storage: attempt(() => storageOf(root, backupDir)) },
      health: lastHealth(root),
    }
  }

  function about() {
    const version = (file: string) => existsSync(join(root, file)) ? (JSON.parse(readFileSync(join(root, file), "utf8")) as { version?: string }).version : undefined
    const { totals } = loadDashboard({ root, backupDir, now: now() })
    const writeups = listWriteups(root)
    return {
      studio: version("package.json"), astro: version("node_modules/astro/package.json"), bun: Bun.version,
      counts: { solves: totals.all, practice: totals.practice, competitions: totals.competitions, drafts: writeups.filter((w) => w.status === "draft").length, published: writeups.filter((w) => w.status === "published").length },
      storage: storageOf(root, backupDir),
      health: lastHealth(root),
    }
  }

  /** a file from an export, read with care */
  function incoming(text: unknown) {
    if (typeof text !== "string" || text.length > 64 * 1024) throw new Invalid("that file is too large for preferences")
    let file: unknown
    try {
      file = JSON.parse(text.replace(/^\uFEFF/, ""))
    } catch {
      throw new Invalid("that is not json")
    }
    if (!isObject(file) || file.what !== EXPORT) throw new Invalid("that is not a file with studio preferences")
    if (file.version !== 1) throw new Invalid("that file is from a newer studio")
    const ignored: string[] = []
    const values: Partial<Record<Section, Raw>> = {}
    for (const [section, given] of Object.entries(file)) {
      if (section === "what" || section === "version") continue
      if (!SECTIONS.includes(section as Section) || !isObject(given)) {
        ignored.push(section)
        continue
      }
      const good: Raw = {}
      for (const [key, value] of Object.entries(given)) {
        if (isOwn(section, key) || problemsOf(section as Section, { [key]: value }).length) ignored.push(`${section}.${key}`)
        else good[key] = value
      }
      values[section as Section] = good
    }
    const { prefs } = prefsOf(readSettings(root).data)
    const changes = Object.entries(values).flatMap(([section, given]) => Object.entries(given).flatMap(([key, value]) => {
      const before = (prefs[section as Section] as Record<string, unknown>)[key]
      return sameValue(before, value) ? [] : [{ section, key, before, after: value }]
    }))
    return { values, changes, ignored }
  }

  return async (request: Request, { pathname }: URL) => {
    if (request.method === "GET") {
      if (pathname === "/api/settings/start") return reply(200, startOf(root))
      if (pathname === "/api/settings") return reply(200, page())
      if (pathname === "/api/settings/about") return reply(200, about())
      if (pathname === "/api/settings/export") {
        const { prefs } = prefsOf(readSettings(root).data)
        return reply(200, { what: EXPORT, version: 1, ...Object.fromEntries(SECTIONS.map((s) => [s, Object.fromEntries(Object.entries(prefs[s]).filter(([key]) => !isOwn(s, key)))])) })
      }
      return reply(404, { error: "not found" })
    }
    const input = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const saved = (done: { undo: string }) => reply(200, { ...startOf(root), undo: done.undo })
    const change = () => {
      if (!isObject(input.op) || typeof input.base !== "string") throw new Invalid("something is missing in that request")
      return { op: input.op as unknown as Op, base: input.base }
    }
    switch (pathname) {
      case "/api/settings/prefs": {
        const section = sectionOf(input.section)
        if (!isObject(input.values)) throw new Invalid("something is missing in that request")
        const { values } = input
        const [wrong] = problemsOf(section, values)
        if (wrong) throw new Invalid(wrong)
        return saved(changeSettings(root, hashOf(input.hash), (data) => ({ ...data, [section]: stored(section, data[section], values) }), now()))
      }
      case "/api/settings/reset": {
        const section = sectionOf(input.section)
        return saved(changeSettings(root, hashOf(input.hash), (data) => ({ ...data, [section]: cleared(section, data[section]) }), now()))
      }
      case "/api/settings/undo": {
        if (typeof input.version !== "string") throw new Invalid("something is missing in that request")
        const before = earlierSettings(root, input.version)
        return saved(changeSettings(root, hashOf(input.hash), () => before, now()))
      }
      case "/api/settings/repair":
        if (input.how !== "earlier" && input.how !== "fresh") throw new Invalid("choose what to go on with")
        return reply(200, { ...repairSettings(root, input.how, now()), ...startOf(root) })
      case "/api/settings/import/plan": {
        const { changes, ignored } = incoming(input.text)
        return reply(200, { changes, ignored, hash: readSettings(root).hash })
      }
      case "/api/settings/import": {
        if (input.confirm !== true) return reply(400, { error: "an import needs your confirmation" })
        const { values } = incoming(input.text)
        return saved(changeSettings(root, hashOf(input.hash), (data) => ({ ...data, ...Object.fromEntries(Object.entries(values).map(([s, v]) => [s, stored(s as Section, data[s], v)])) }), now()))
      }
      case "/api/settings/folder": {
        const dir = typeof input.dir === "string" ? input.dir.trim() : ""
        if (process.env.STUDIO_BACKUP_DIR) throw new Conflict("STUDIO_BACKUP_DIR decides this folder, so it cannot be changed here")
        const next = dir && resolveBackupDir(root, dir)
        return saved(changeSettings(root, hashOf(input.hash), ({ backupDir: _, ...data }) => ({ ...data, ...(next && { backupDir: next }) }), now()))
      }
      case "/api/settings/plan": {
        const { op, base } = change()
        const { preview, token, empty } = planConnection(root, op, base, now())
        return reply(200, { preview, token, empty })
      }
      case "/api/settings/save":
        if (input.confirm !== true || typeof input.token !== "string") return reply(400, { error: "saving needs your confirmation" })
        return reply(200, saveConnection({ root, backupDir, ...change(), token: input.token, now: now() }))
      case "/api/settings/test":
        return reply(200, await sync.test(input))
      case "/api/settings/check":
        return reply(200, checkHealth(root, backupDir, now()))
      default:
        return reply(404, { error: "not found" })
    }
  }
}

