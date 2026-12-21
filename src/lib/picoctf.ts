/*
  picoCTF (CyLab Security Academy) shows a number of solves per day on your own
  profile, without names or times. Those numbers are all that is imported.
*/
import { isDay, type Entry } from "./activity"

/** takes { "2025-07-13": 8 }, the same wrapped in "data", or a list of either */
export function parseDailyCounts(input: unknown, saved: Entry[]): Entry[] {
  const counts = new Map<string, number>()
  for (const part of Array.isArray(input) ? input : [input]) {
    const days = (part as { data?: unknown })?.data ?? part
    if (typeof days !== "object" || days === null) throw new Error("expected dates and counts")
    for (const [day, count] of Object.entries(days)) {
      if (!isDay(day) || !Number.isInteger(count) || (count as number) < 0) {
        throw new Error(`expected "YYYY-MM-DD": number, got ${day}: ${count}`)
      }
      counts.set(day, Math.max(count as number, counts.get(day) ?? 0))
    }
  }
  const before = new Map(saved.map((e) => [e.id, e.count]))
  return [...counts]
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, count]) => ({
      id: `pico-${day}`,
      day,
      source: "picoctf",
      kind: "solve",
      // a partial reading must not lower a day already saved
      count: Math.max(count, before.get(`pico-${day}`) ?? 0),
      total: true,
      origin: "import",
    }))
}
