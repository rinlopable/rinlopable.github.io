import { SITE } from "@/consts"
import { collect, dayIn, parseEntries } from "@/lib/activity"
import type { Category } from "@/lib/categories"
import { useTimeZone } from "@/lib/time"
import { dayOf } from "@/lib/utils"
import { getCollection, type CollectionEntry } from "astro:content"

// chosen in studio. without the file it is the default
const site = import.meta.glob<{ timeZone?: string }>("../../data/site.json", { eager: true, import: "default" })
for (const { timeZone } of Object.values(site)) useTimeZone(timeZone)

export const pageTitle = (title: string) => `${title} | ${SITE.title}`

export type Group = {
  slug: string
  name: string
  kind: "competition" | "platform" | "independent"
  start?: Date
  url?: string
  team?: string
  order?: string[]
}

export type Writeup = {
  id: string
  href: string
  entry: CollectionEntry<"writeups">
  group: Group
  title: string
  categories: Category[]
  tags: string[]
  /** independent of each other; an old import may have neither */
  published?: Date
  solved?: Date
  minutes: number
}

const slugOf = (id: string) => id.split("/")[0]

/**
 * Published write-ups only, newest first. Everything public goes through here.
 * `drafts` adds drafts while running locally, for previewing their own pages.
 */
export async function getWriteups({ drafts = false } = {}): Promise<Writeup[]> {
  const events = new Map(
    (await getCollection("events")).map((e) => [slugOf(e.id), e.data]),
  )
  const entries = await getCollection(
    "writeups",
    ({ data }) => !data.draft || (drafts && import.meta.env.DEV),
  )

  return entries
    .map((entry): Writeup => {
      const { data, id } = entry
      const slug = slugOf(id)
      const event = events.get(slug)
      const group: Group = event
        ? { slug, ...event }
        : { slug, name: slug.replaceAll("-", " "), kind: "independent" }

      return {
        id,
        href: `/writeups/${id}/`,
        entry,
        group,
        title: data.title,
        categories: [...new Set([data.category, ...(data.also ?? [])])],
        tags: data.tags ?? [],
        published: data.date,
        solved: data.solved,
        minutes: Math.max(
          1,
          Math.ceil((entry.body ?? "").split(/\s+/).filter(Boolean).length / 200),
        ),
      }
    })
    .sort(
      (a, b) =>
        // by publication date; write-ups without one go last
        (b.published?.getTime() ?? -Infinity) - (a.published?.getTime() ?? -Infinity) ||
        a.title.localeCompare(b.title),
    )
}

/** when it happened, for event listings */
export const happened = (item: Writeup) => item.solved ?? item.published

/** 0 means unknown; the import date is never passed off as the real one */
export const yearOf = (date?: Date) =>
  date ? Number(dayOf(date).slice(0, 4)) : 0

export const byHappened = (a: Writeup, b: Writeup) =>
  (happened(b)?.getTime() ?? -Infinity) - (happened(a)?.getTime() ?? -Infinity)

/** the order given in event.yaml; anything it does not name goes after, by date */
export const inEventOrder = (a: Writeup, b: Writeup) => {
  const at = (item: Writeup) => {
    const i = item.group.order?.indexOf(item.id.split("/")[1]) ?? -1
    return i < 0 ? Infinity : i
  }
  return at(a) === at(b) ? byHappened(a, b) : at(a) - at(b)
}

const groupTime = (list: Writeup[]) =>
  (list[0].group.kind === "competition" && list[0].group.start) ||
  happened(list[0])

/**
 * Year, then group. A competition is placed by the date it was held; platform
 * and personal groups appear under every year they have write-ups in.
 */
export function groupByYear(items: Writeup[]) {
  const years = Map.groupBy([...items].sort(byHappened), (item) =>
    yearOf(
      (item.group.kind === "competition" && item.group.start) || happened(item),
    ),
  )
  return [...years]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => ({
      year,
      groups: [...Map.groupBy(list, (item) => item.group.slug).values()].sort(
        (a, b) =>
          (groupTime(b)?.getTime() ?? 0) - (groupTime(a)?.getTime() ?? 0),
      ),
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

/**
 * Write-ups plus the hand-logged file, each activity counted once. Drafts never
 * get here, and import dates are deliberately ignored.
 */
export async function getActivities() {
  const writeups = (await getWriteups()).map(({ id, href, title, group, entry }) => ({
    id,
    href,
    title,
    group,
    category: entry.data.category,
    uid: entry.data.uid,
    archive: entry.data.archive,
    solved: entry.data.solved && dayOf(entry.data.solved),
    published: entry.data.date && dayOf(entry.data.date),
  }))
  // the hand-written file and one per synced platform; private/ is not matched
  const files = import.meta.glob("../../data/activity/*.json", { eager: true, import: "default" })
  return collect(Object.values(files).flatMap(parseEntries), writeups, dayIn(new Date()))
}
