/* What a day of the calendar says. The website and studio's public preview use the same words. */
import type { Activity } from "./activity"
import { CATEGORIES, type Category } from "./categories"

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`

/** one line per named activity; unnamed ones are added up per platform and type */
export function rowsOf(list: Activity[]) {
  const unnamed = new Map<string, Activity>()
  const named: Activity[] = []
  for (const record of list) {
    if (record.title) {
      named.push(record)
      continue
    }
    const key = [record.source, record.kind, record.category, record.event].join("|")
    const sum = unnamed.get(key)
    if (sum) sum.count += record.count
    else unnamed.set(key, { ...record })
  }
  return [...named, ...unnamed.values()]
}

export const VERB = { solve: "solved", room: "completed", event: "competed in", published: "published" }

export const countText = ({ source, kind, count, event }: Activity) => {
  if (kind === "event") return event ? `competed in ${event}` : plural(count, "competition")
  if (kind === "room") return plural(count, "room")
  // picoCTF's heatmap counts "activities", which need not all be solves
  if (source === "picoctf") return plural(count, "activity", "activities")
  return plural(count, "solve")
}

/** the category and the competition, in small letters after the name */
export const smallOf = (r: Activity) =>
  [r.category && (CATEGORIES[r.category as Category] ?? r.category), r.kind !== "event" && r.event]
    .filter(Boolean)
    .join(" · ")
