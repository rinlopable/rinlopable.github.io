/*
  The solves the website shows, read from the public files only. /solved and the
  optional charts on the home page both start here, so they can never disagree.
*/
import type { Platform } from "@/components/SolvedIndex.astro"
import { parseEntries } from "./activity"
import { competitions } from "./competitions"
import { getWriteups } from "./content"
import type { PublicEvent } from "./ctfd"
import type { Stats } from "./solved"
import { eventRow, practicePlatforms, type OwnPlatform } from "./solved-page"
import { dayOf } from "./utils"

// globs, so the site still builds when a platform has no data
const records = import.meta.glob("../../data/activity/{cryptohack,pwncollege}.json", { eager: true, import: "default" })
const counts = import.meta.glob<Stats>("../../data/solved/*.json", { eager: true, import: "default" })
const added = import.meta.glob<OwnPlatform[]>("../../data/practice.json", { eager: true, import: "default" })
const imported = import.meta.glob<PublicEvent[]>("../../data/competitions.json", { eager: true, import: "default" })

export async function publicSolves() {
  const entries = (name: string) => parseEntries(records[`../../data/activity/${name}.json`] ?? [])
  const stats = (name: string): Stats => counts[`../../data/solved/${name}.json`] ?? { total: 0, categories: [], difficulty: [] }
  const writeups = await getWriteups()
  const links = new Map(writeups.flatMap((w) => (w.entry.data.uid ? [[w.entry.data.uid, w.href] as const] : [])))
  const platforms: Platform[] = practicePlatforms((name) => entries(name), stats, links, Object.values(added)[0])

  // recorded solves and published write-ups, each challenge once
  const fromWriteups = writeups
    .filter((w) => w.group.kind === "competition")
    .map((w) => ({
      id: w.id,
      uid: w.entry.data.uid,
      archive: w.entry.data.archive,
      title: w.title,
      href: w.href,
      category: w.categories[0],
      slug: w.group.slug,
      event: w.group.name,
      day: w.solved && dayOf(w.solved),
    }))
  const counted = competitions(Object.values(imported)[0] ?? [], fromWriteups)
  for (const warning of counted.warnings) console.warn(`[competitions] ${warning}`)
  return { platforms, competitions: counted.rows.map(eventRow) }
}
