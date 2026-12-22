/*
  The numbers behind the optional charts on the website. They are made from what
  is already public (the rows of /solved) and nothing else, so a percentage or a
  total can never say something about a record that is not shown.
*/
import { CATEGORIES, categoryNamed, parentOf, type Category } from "./categories"
import { AXES, type Axis } from "./radar"

export type PublicRow = { label: string; total: number; groups: { label: string; count: number }[] }
export type Count = { label: string; n: number }

/** the category of one group of a platform, only where that is certain */
export function publicCategory(platform: string, group: string): Category | undefined {
  if (platform === "cryptohack") return "crypto"
  if (Object.hasOwn(CATEGORIES, group)) return group as Category
  return categoryNamed(group) ?? parentOf({ platform, topic: group })
}

const most = (map: Map<string, number>): Count[] => [...map].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))

export function publicStats(platforms: PublicRow[], competitions: PublicRow[]) {
  const spread = new Map<string, number>()
  const axes = Object.fromEntries(AXES.map(([key]) => [key, 0])) as Record<Axis, number>
  for (const [rows, competition] of [[platforms, false], [competitions, true]] as const) {
    for (const row of rows) {
      let listed = 0
      for (const group of row.groups) {
        const key = publicCategory(competition ? "ctf" : row.label, group.label)
        const label = key ? CATEGORIES[key] : group.label.toLowerCase()
        spread.set(label, (spread.get(label) ?? 0) + group.count)
        if (key && key in axes) axes[key as Axis] += group.count
        listed += group.count
      }
      if (row.total > listed) spread.set("not listed", (spread.get("not listed") ?? 0) + row.total - listed)
    }
  }
  const total = [...platforms, ...competitions].reduce((n, r) => n + r.total, 0)
  return {
    total,
    axes: AXES.map(([key, name]) => ({ key, name, n: axes[key] })),
    categories: most(spread),
    platforms: platforms.map((p) => ({ label: p.label, n: p.total })).sort((a, b) => b.n - a.n),
    competitions: competitions.map((c) => ({ label: c.label, n: c.total })),
  }
}
