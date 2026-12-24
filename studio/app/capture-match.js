// "you already have this one": the same name among your solves, backlog, captures and write-ups.
// Only an exact name, ignoring case and punctuation. Nothing is linked until you choose it.

export const nameKey = (text) => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "")

export function matches(name, { platforms = [], backlog = [], solves = [], captures = [], writeups = [] }) {
  const key = nameKey(name)
  if (!key) return []
  const same = (other) => nameKey(other) === key
  const found = [
    ...captures.filter((c) => c.state !== "solved" && same(c.title)).map((c) => ({ type: "capture", key: c.key, writeup: c.id, where: c.event || c.platform || "captures", state: c.state })),
    ...solves.filter((s) => same(s.name)).map((s) => ({ type: "solve", uid: s.uid, writeup: s.writeup, where: s.event })),
    ...platforms.flatMap((p) => p.items.filter((i) => same(i.name)).map((i) => ({ type: "record", ref: i.ref, platform: p.id, writeup: i.writeup?.id, where: p.name }))),
    ...backlog.filter((t) => t.status !== "solved" && same(t.name)).map((t) => ({ type: "backlog", uid: t.uid, platform: t.platform, where: t.platform ?? "backlog", state: t.status })),
  ]
  const shown = new Set(found.map((m) => m.writeup).filter(Boolean))
  return [...found, ...writeups.filter((w) => same(w.title) && !shown.has(w.id)).map((w) => ({ type: "writeup", writeup: w.id, where: w.group?.name ?? w.id.split("/")[0] }))].slice(0, 4)
}
