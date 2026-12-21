import { SITE } from "@/consts"
import type { Category } from "@/lib/categories"
import { dayOf } from "@/lib/utils"
import { getCollection, type CollectionEntry } from "astro:content"

export const pageTitle = (title: string) => `${title} | ${SITE.title}`

export type Group = {
  slug: string
  name: string
  kind: "competition" | "platform" | "independent"
  start?: Date
  url?: string
}

export type Writeup = {
  id: string
  href: string
  entry: CollectionEntry<"writeups">
  group: Group
  title: string
  categories: Category[]
  tags: string[]
  /** solved, else published, else imported. Not shown when only imported. */
  date: Date
  dateKind: "solved" | "published" | "imported"
  minutes: number
}

const slugOf = (id: string) => id.split("/")[0]

/** Published write-ups only, newest first. Everything public goes through here. */
export async function getWriteups(): Promise<Writeup[]> {
  const events = new Map(
    (await getCollection("events")).map((e) => [slugOf(e.id), e.data]),
  )
  const entries = await getCollection("writeups", ({ data }) => !data.draft)

  return entries
    .map((entry): Writeup => {
      const { data, id } = entry
      const slug = slugOf(id)
      const event = events.get(slug)
      const group: Group = event
        ? { slug, ...event }
        : { slug, name: slug.replaceAll("-", " "), kind: "independent" }
      const date = (data.solved ?? data.date ?? data.imported)!

      return {
        id,
        href: `/writeups/${id}`,
        entry,
        group,
        title: data.title,
        categories: [...new Set([data.category, ...(data.also ?? [])])],
        tags: data.tags ?? [],
        date,
        dateKind: data.solved ? "solved" : data.date ? "published" : "imported",
        minutes: Math.max(
          1,
          Math.ceil((entry.body ?? "").split(/\s+/).filter(Boolean).length / 200),
        ),
      }
    })
    .sort(
      (a, b) =>
        // write-ups with no known date go last
        Number(a.dateKind === "imported") - Number(b.dateKind === "imported") ||
        b.date.getTime() - a.date.getTime() ||
        a.title.localeCompare(b.title),
    )
}

/** 0 means the original date is unknown; the import date is never passed off */
export const yearOf = ({ date, dateKind }: Writeup) =>
  dateKind === "imported" ? 0 : Number(dayOf(date).slice(0, 4))

/**
 * Year, then group. A competition stays under the year it was held; platform
 * and personal groups appear under every year they have write-ups in.
 */
export function groupByYear(items: Writeup[]) {
  const years = Map.groupBy(items, (item) =>
    item.group.kind === "competition" && item.group.start
      ? Number(dayOf(item.group.start).slice(0, 4))
      : yearOf(item),
  )
  return [...years]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => ({
      year,
      groups: [...Map.groupBy(list, (item) => item.group.slug).values()],
    }))
}

export async function getTags(): Promise<Map<string, Writeup[]>> {
  const tags = new Map<string, Writeup[]>()
  for (const item of await getWriteups()) {
    for (const tag of new Set(item.tags)) {
      tags.set(tag, [...(tags.get(tag) ?? []), item])
    }
  }
  return new Map(
    [...tags].sort(
      ([a, listA], [b, listB]) =>
        listB.length - listA.length || a.localeCompare(b),
    ),
  )
}

export type Activity = {
  /** stable key for deduplication */
  id: string
  type: "solved" | "published"
  /** YYYY-MM-DD in SITE.timeZone */
  day: string
  href: string
}

/** Groundwork for the activity calendar. Import dates are deliberately ignored. */
export async function getActivities(): Promise<Activity[]> {
  return (await getWriteups()).flatMap(({ id, href, entry }) =>
    (
      [
        ["solved", entry.data.solved],
        ["published", entry.data.date],
      ] as const
    ).flatMap(([type, date]) =>
      date
        ? [{ id: `${entry.data.uid ?? id}:${type}`, type, day: dayOf(date), href }]
        : [],
    ),
  )
}
