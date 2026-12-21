import { SITE } from "@/consts"

const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: SITE.timeZone,
    ...options,
  }).format(date)

export const formatDate = (date: Date) =>
  format(date, { year: "numeric", month: "short", day: "numeric" })

export const formatShortDate = (date: Date) =>
  format(date, { month: "short", day: "2-digit" })

/** YYYY-MM-DD */
export const dayOf = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: SITE.timeZone }).format(date)

export const normalizePath = (pathname: string) => {
  try {
    return decodeURIComponent(pathname).replace(/\/+$/, "")
  } catch {
    return pathname.replace(/\/+$/, "")
  }
}

export const hashId = (hash: string) => decodeURIComponent(hash.slice(1))
