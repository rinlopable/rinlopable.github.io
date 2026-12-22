/*
  The time zone solves are counted in: what "today" is, and on which day a new
  solve with a clock time lands. It is chosen in data/site.json, and without that
  file it is Makassar. A saved day is text and is never worked out again.

  Whoever starts (the site, a command, studio) reads the file and calls useTimeZone.
*/
export const DEFAULT_ZONE = "Asia/Makassar"
export let TIME_ZONE: string = DEFAULT_ZONE

export function isTimeZone(zone: unknown): zone is string {
  // "+07:00" works in Intl too, but is no place and knows no summer time
  if (typeof zone !== "string" || !/^[A-Za-z][\w+/-]*$/.test(zone)) return false
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export function useTimeZone(zone: unknown = DEFAULT_ZONE) {
  if (!isTimeZone(zone)) throw new Error(`data/site.json: ${JSON.stringify(zone)} is not a time zone`)
  TIME_ZONE = zone
}

const SHORT: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Pontianak": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT", UTC: "UTC" }
/** in a word: WITA, or the city */
export const zoneLabel = (zone = TIME_ZONE) => SHORT[zone] ?? zone.split("/").at(-1)!.replaceAll("_", " ")

/** a date without a time, as front matter gives it, is that day everywhere */
export const isDateOnly = (date: Date) => date.getTime() % 86_400_000 === 0
