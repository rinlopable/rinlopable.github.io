import { isDateOnly, TIME_ZONE } from "./time"

/** a day from front matter has no time, so no zone may move it */
const zoneOf = (date: Date) => (isDateOnly(date) ? "UTC" : TIME_ZONE)

const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: zoneOf(date),
    ...options,
  }).format(date)

export const formatDate = (date: Date) =>
  format(date, { year: "numeric", month: "short", day: "numeric" })

export const formatShortDate = (date: Date) =>
  format(date, { month: "short", day: "2-digit" })

/** YYYY-MM-DD */
export const dayOf = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zoneOf(date) }).format(date)

export const normalizePath = (pathname: string) => {
  try {
    return decodeURIComponent(pathname).replace(/\/+$/, "")
  } catch {
    return pathname.replace(/\/+$/, "")
  }
}

export const hashId = (hash: string) => decodeURIComponent(hash.slice(1))
