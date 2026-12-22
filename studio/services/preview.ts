/*
  What a set of changes does to the numbers, before any of it is written: the
  same counting the website does, on the files as they would be.
*/
import { createSafeFs, type SafeFs, type Scope } from "../server/safe-fs"
import { createStore, sha256 } from "../server/store"
import { statistics } from "./dashboard"
import type { Changes, Op } from "./journal"

export type Measured = {
  totals: Record<"all" | "practice" | "competitions", [before: number, after: number]>
  /** days whose square in the calendar changes */
  days: { day: string; before: number; after: number }[]
  newDays: number
  files: { path: string; change: "add" | "change" | "remove"; public: boolean }[]
  /** whether the website looks different after you commit and push */
  visible: boolean
}
export const unmeasured = (): Measured => ({ totals: { all: [0, 0], practice: [0, 0], competitions: [0, 0] }, days: [], newDays: 0, files: [], visible: false })

/** where the files that count are. a new draft changes no number, so it is not one of them */
const COUNTED: Partial<Record<Scope, RegExp>> = {
  competitions: /^data\/competitions\.json$/,
  practice: /^data\/practice\.json$/,
  activity: /^data\/activity\/[^/]+\.json$/,
  solved: /^data\/solved\/[^/]+\.json$/,
}

/** the project as it will be */
function after(root: string, changes: Changes): SafeFs {
  const fs = createSafeFs(root)
  return {
    ...fs,
    list: (scope) => {
      const fresh = [...changes].filter(([path, data]) => data && COUNTED[scope]?.test(path)).map(([path]) => path)
      return [...new Set([...fs.list(scope).filter((p) => changes.get(p) !== null), ...fresh])].sort()
    },
    read: (scope, path) => changes.get(path)?.toString("utf8") ?? fs.read(scope, path),
  }
}

/** fills in the numbers of a preview, and returns the files that really change */
export function measure(root: string, changes: Changes, now: Date, out: Measured): Op[] {
  const [was, will] = [statistics(createSafeFs(root), now), statistics(after(root, changes), now)]
  for (const key of ["all", "practice", "competitions"] as const) out.totals[key] = [was.totals[key], will.totals[key]]
  out.days = [...new Set([...Object.keys(was.activity), ...Object.keys(will.activity)])].sort()
    .map((day) => ({ day, before: was.activity[day] ?? 0, after: will.activity[day] ?? 0 })).filter((d) => d.before !== d.after)
  out.newDays = out.days.filter((d) => !d.before).length

  const store = createStore(root)
  const files = [...changes].map(([path, data]) => ({ path, before: store.hash(path), after: data === null ? null : sha256(data) })).filter((f) => f.before !== f.after)
  out.files = files.map((f) => ({
    path: f.path,
    change: f.after === null ? "remove" as const : f.before === null ? "add" as const : "change" as const,
    public: !f.path.startsWith("data/activity/private/") && !f.path.startsWith("drafts/"),
  }))
  out.visible = out.files.some((f) => f.public)
  return files
}
