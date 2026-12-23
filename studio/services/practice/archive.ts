/*
  The CTF archive: challenges from events that were over when you solved them.

  An archived event is a platform of your own with a little more to say about it,
  so its challenges, backlog, write-up links, duplicate checks and backups are the
  ones practice has already. What differs is what the website may learn: never an
  event or a challenge name. The events you count there become one line together,
  "ctf archive", with numbers per category and the days without names.
*/
import type { OwnPlatform } from "../../../src/lib/solved-page"
import { ownDays } from "./files"
import type { Item, Own } from "./service"

export const ARCHIVE_ROW = "ctf archive"
/** the public calendar ids say this, never which event */
export const ARCHIVE_ID = "ctf-archive"
/** platform ids of archived events start like this */
export const ARCHIVE_PREFIX = "archive-"

export type ArchiveMeta = { event: string; year?: number; repo?: string }

const archivedOf = (own: Own) => Object.entries(own.platforms).filter(([, p]) => p.custom && p.archive)

const tally = (items: Item[]) =>
  [...Map.groupBy(items, (i) => i.category)].map(([name, list]): [string, number] => [name, list.length]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))

/** every archived solve you let the website count */
export const countedItems = (own: Own) => archivedOf(own).flatMap(([, p]) => (p.public ? (p.items ?? []) : []))
/** and those you do not: studio counts them, the website knows nothing of them */
export const keptSolves = (own: Own) => archivedOf(own).reduce((n, [, p]) => n + (p.public ? 0 : (p.items?.length ?? 0)), 0)

/** the days those private solves happened: on studio's calendar only, one entry per solve */
export const keptDays = (own: Own) => archivedOf(own).flatMap(([, p]) => (p.public ? [] : (p.items ?? []).flatMap((i) => i.day ?? [])))

/** the archive's share of the public files: one line of numbers, and days without names */
export function publicArchive(own: Own, live: Set<string>) {
  const items = countedItems(own)
  return {
    rows: items.length ? [{ name: ARCHIVE_ROW, icon: "misc", total: items.length, categories: tally(items) } satisfies OwnPlatform] : [],
    days: ownDays(ARCHIVE_ID, items, live),
  }
}
