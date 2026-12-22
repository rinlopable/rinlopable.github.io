/* Shapes the /solved page. Named lists only for platforms that allow it. */
import type { Entry } from "./activity"
import type { Category } from "./categories"
import type { Competition } from "./competitions"
import type { Stats } from "./solved"

export type Solve = { name: string; day?: string; href?: string }
export type Group = { label: string; count: number; solves: Solve[] }

const naturally = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

/** groups in the order they were first solved; inside a group by date, then name */
function group(records: Entry[], split: (r: Entry) => [group: string, name: string], href?: (r: Entry) => string | undefined): Group[] {
  const unique = [...new Map(records.map((r) => [r.uid ?? r.id, r])).values()]
  const sorted = unique.sort((a, b) => a.day.localeCompare(b.day) || naturally(a.title ?? "", b.title ?? ""))
  return [...Map.groupBy(sorted, (r) => split(r)[0])].map(([label, list]) => ({
    label,
    count: list.length,
    // a solve synced with names switched off is counted but not listed
    solves: list
      .filter((r) => r.title)
      .map((r) => ({ name: split(r)[1], day: r.day, href: href?.(r) })),
  }))
}

/** categories come from the uid, "cryptohack:<category>/<challenge>"; hrefs are your write-ups by uid */
export const cryptohackGroups = (records: Entry[], writeups = new Map<string, string>()) =>
  group(
    records,
    (r) => [r.uid?.split(":")[1]?.split("/")[0].replaceAll("-", " ") ?? "other", r.title ?? ""],
    (r) => (r.uid ? writeups.get(r.uid) : undefined),
  )

/** modules come from the title, "<module>: <challenge>"; never linked to solutions */
export const pwncollegeGroups = (records: Entry[]) =>
  group(records, (r) => {
    const title = r.title ?? ""
    const at = title.indexOf(": ")
    return at < 0 ? ["other", title] : [title.slice(0, at).toLowerCase(), title.slice(at + 2)]
  })

export const countedGroups = ({ categories }: Stats): Group[] =>
  categories.map(([label, count]) => ({ label: label.toLowerCase(), count, solves: [] }))

/** one competition: category counts, with names only where they are public */
export function eventRow({ name, total, solves }: Competition) {
  const groups: Group[] = [...Map.groupBy(solves, (s) => s.category)]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([category, list]) => ({
      label: category,
      count: list.length,
      solves: list
        .filter((s) => s.name)
        .sort((a, b) => (a.day ?? "~").localeCompare(b.day ?? "~") || naturally(a.name!, b.name!))
        .map((s) => ({ name: s.name!, day: s.day, href: s.href })),
    }))
  return { label: name, icon: "trophy" as const, groups, total }
}

const aggregate = (name: string, stats: Stats) => ({
  groups: countedGroups(stats),
  total: stats.total,
  note: stats.difficulty.map(([level, count]) => `${count} ${level.toLowerCase()}`).join(" · "),
  more: `/solved/${name}/`,
})

/** a platform added in studio and made public there: a name and counts, never a list */
export type OwnPlatform = { name: string; icon: Category; total: number; categories: Stats["categories"] }

/** the practice side of /solved: a new platform is one more line here */
export function practicePlatforms(
  records: (name: "cryptohack" | "pwncollege") => Entry[],
  stats: (name: string) => Stats,
  writeups = new Map<string, string>(),
  own: OwnPlatform[] = [],
) {
  const named = (groups: Group[]) => ({ groups, total: sumOf(groups) })
  const hack = named(cryptohackGroups(records("cryptohack"), writeups))
  const college = named(pwncollegeGroups(records("pwncollege")))
  const modules = college.groups.length
  return [
    { label: "cryptohack", icon: "crypto" as const, note: "crypto puzzles ^^", ...hack },
    { label: "pwn.college", icon: "pwn" as const, note: `from ${modules} module${modules === 1 ? "" : "s"} so far`, ...college },
    { label: "picoctf", icon: "trophy" as const, ...aggregate("picoctf", stats("picoctf")) },
    { label: "portswigger", icon: "web" as const, ...aggregate("portswigger", stats("portswigger")) },
    { label: "tryhackme", icon: "misc" as const, ...aggregate("tryhackme", stats("tryhackme")) },
    { label: "hack the box", icon: "rev" as const, ...aggregate("htb", stats("htb")) },
    ...own.map(({ name, icon, total, categories }) => ({ label: name, icon, total, groups: countedGroups({ total, categories, difficulty: [] }) })),
  ].filter((p) => p.total > 0)
}

export const sumOf =(items: { count: number }[]) => items.reduce((sum, i) => sum + i.count, 0)

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")

/** "2025-07-13" as "13 jul 25", the same on every machine */
export const shortDay = (day: string) =>
  `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(2, 4)}`
