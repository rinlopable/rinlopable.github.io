// What you chose under settings, read once when studio opens and again after each save.
import { TIME_ZONE, useTimeZone, zoneLabel } from "../../src/lib/time.ts"
import { DEFAULTS } from "../services/settings/preferences.ts"

export const prefs = structuredClone(DEFAULTS)
/** `site.changed`: solves were counted in another zone before, so an old clock time may be from there */
export const known = { hash: null, wrong: [], problem: undefined, site: { zone: TIME_ZONE, label: zoneLabel(), changed: false } }

export function take(start) {
  Object.assign(prefs, start.prefs)
  Object.assign(known, { hash: start.hash, wrong: start.wrong, problem: start.problem, site: start.site })
  useTimeZone(start.site.zone)
}

/* moments: files, backups, checks. shown where you are, or where you chose. a solved day is never moved */

const zone = () => ({ computer: undefined, site: TIME_ZONE })[prefs.general.displayZone] ?? (prefs.general.displayZone === "computer" ? undefined : prefs.general.displayZone)
/** the zone times are shown in, by name */
export const shownZone = () => zone() ?? Intl.DateTimeFormat().resolvedOptions().timeZone
const clock = () => ({ hour12: prefs.general.clock === "12" })
export function showDate(iso) {
  const timeZone = zone()
  const date = new Date(iso)
  if (prefs.general.dateFormat === "iso") return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
  if (prefs.general.dateFormat === "dmy") return new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium" }).format(date).toLowerCase()
}
export const showTime = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: zone(), timeStyle: "short", ...clock() }).format(new Date(iso)).toLowerCase()
/** a clock time that was written down, like 14:05. only its looks change */
export const showClock = (text) => (/^\d\d:\d\d$/.test(text ?? "") && prefs.general.clock === "12" ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", timeStyle: "short", hour12: true }).format(new Date(`2000-01-01T${text}:00Z`)).toLowerCase() : text)
/** with its zone, unless it may be from before the zone changed */
export const solvedClock = (text) => `${showClock(text)}${known.site.changed ? "" : ` ${known.site.label}`}`
export const weekStart = () => (prefs.general.weekStart === "monday" ? 1 : 0)
