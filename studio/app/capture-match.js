// "you might have this one already": the same name among your solves, backlog, captures
// and write-ups. Spacing, capitals, accents and punctuation do not matter. These are
// only suggestions: nothing is linked or merged until you choose it.

// + and # stay: "c++" and "c#" are not "c"
export const nameKey = (text) => String(text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#]+/gu, "")

/** "Demo CTF 2026" and "demo ctf" are close enough to be worth saying first */
const eventKey = (name) => nameKey(String(name ?? "").replace(/\b(19|20)\d\d\b/g, ""))

/** `context` is where you say you are now: { platform } or { event } */
export function matches(name, { platforms = [], backlog = [], solves = [], captures = [], writeups = [] }, context = {}) {
  const key = nameKey(name)
  if (!key) return []
  const same = (other) => nameKey(other) === key
  const near = (platform, event) => Boolean((context.platform && platform === context.platform) || (eventKey(context.event) && eventKey(event) === eventKey(context.event)))
  const found = [
    ...captures.filter((c) => c.state !== "solved" && same(c.title)).map((c) => ({ type: "capture", key: c.key, writeup: c.id, where: c.event || c.platform || "captures", state: c.state, near: near(c.platform, c.event) })),
    ...solves.filter((s) => same(s.name)).map((s) => ({ type: "solve", uid: s.uid, writeup: s.writeup, where: s.event, near: near(undefined, s.event) })),
    ...platforms.flatMap((p) => p.items.filter((i) => same(i.name)).map((i) => ({ type: "record", ref: i.ref, platform: p.id, writeup: i.writeup?.id, where: p.name, near: near(p.id, p.archive?.event) }))),
    ...backlog.filter((t) => t.status !== "solved" && same(t.name)).map((t) => ({ type: "backlog", uid: t.uid, platform: t.platform, where: t.platform ?? "backlog", state: t.status, near: near(t.platform) })),
  ]
  const shown = new Set(found.map((m) => m.writeup).filter(Boolean))
  const written = writeups.filter((w) => same(w.title) && !shown.has(w.id)).map((w) => {
    const [folder] = w.id.split("/")
    return { type: "writeup", writeup: w.id, where: w.group?.name ?? folder, near: near(folder, w.group?.name) }
  })
  // closest first, so the short list never drops the likely one
  return [...found, ...written].sort((a, b) => Number(b.near) - Number(a.near)).slice(0, 4)
}

/** the archived event meant by what was typed: its full name, or its event and year */
export function archiveFor(platforms, event, year) {
  const [said, when] = [event.trim().toLowerCase(), year.trim()]
  const full = when && !said.includes(when) ? `${said} ${when}` : said
  const all = platforms.filter((p) => p.archive)
  const named = all.find((p) => p.name.toLowerCase() === full)
  if (named || when) return named
  const same = all.filter((p) => p.archive.event.toLowerCase() === said)
  return same.length === 1 ? same[0] : undefined
}
