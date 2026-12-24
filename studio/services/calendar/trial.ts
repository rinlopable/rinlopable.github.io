/*
  A test you run yourself, on this computer, with your own private calendar address:
  how soon a change in Google shows up in the feed, and what survives the trip.

  The address is pasted into a local page, goes straight into Windows Credential
  Manager and is never sent back, logged or written anywhere else. The fetched
  calendar stays in memory. Only events whose title holds RVTEST are ever shown.
*/
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { calendarIdOf, checkAddress, download, linksOf, Told } from "./address"
import { readFeed } from "./feed"
import { PAGE, SCRIPT } from "./trial-page"
import { vault, type SecretStore } from "./vault"

export { checkAddress }
export const MARK = "RVTEST"
const DAY = 86_400_000

/** the raw time lines of your test events: they show whether Google kept the zone */
function rawLines(text: string) {
  const blocks = text.replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1).map((b) => b.split("END:VEVENT")[0].split(/\r?\n/).filter(Boolean))
  const uidOf = (b: string[]) => b.find((l) => l.startsWith("UID:"))
  const mine = new Set(blocks.filter((b) => b.some((l) => l.startsWith("SUMMARY") && l.includes(MARK))).map(uidOf))
  return blocks.filter((b) => mine.has(uidOf(b))).flatMap((b, i) => [`event ${i + 1}: ${b.map((l) => l.split(/[;:]/)[0]).join(" ")}`, ...b.filter((l) => /^(DTSTART|DTEND|DURATION|RRULE|RDATE|EXDATE|RECURRENCE-ID|STATUS|SEQUENCE)[;:]/.test(l))])
}

export function trialReport(text: string, address: string, now: Date) {
  const { events, problems, zone } = readFeed(text, { from: new Date(now.getTime() - 60 * DAY).toISOString(), to: new Date(now.getTime() + 120 * DAY).toISOString(), zone: "Asia/Makassar" })
  const mine = events.filter((e) => e.title.includes(MARK))
  const shown = mine.map((e) => ({ title: e.title, kind: e.kind, allDay: e.allDay, start: e.start, end: e.end, status: e.status, recurring: e.recurring, moved: e.moved, location: e.location, description: e.description, hasUrl: Boolean(e.url) }))
  const lines = rawLines(text)
  const shareable = { zone, events: shown, others: events.length - mine.length, problems: problems.map((p) => (p.includes(MARK) || p.includes("time zone") ? p : "something in another event could not be read")), lines }
  return {
    shareable,
    links: mine.map((e) => ({ title: e.title, ...linksOf(e, calendarIdOf(address)) })),
    // what counts as a change: your events, not the stamp google puts on every download
    signature: createHash("sha256").update(JSON.stringify([shown, lines])).digest("hex").slice(0, 16),
  }
}

export function startTrial({ store, fetcher = fetch, now = () => new Date(), port = 0 }: { store?: SecretStore; fetcher?: typeof fetch; now?: () => Date; port?: number } = {}) {
  const safe = vault(store)
  const key = randomBytes(24).toString("hex")
  const right = (given: string | null) => given?.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key))
  const headers = {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  }
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers })

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      const url = new URL(request.url)
      const here = `127.0.0.1:${server.port}`
      // another site, or a name pointed at this computer, gets nothing
      if (request.headers.get("host") !== here) return reply({ error: "no" }, 403)
      if (request.method === "GET" && url.pathname === "/") return new Response(PAGE, { headers: { ...headers, "content-type": "text/html; charset=utf-8" } })
      if (request.method === "GET" && url.pathname === "/app.js") return new Response(SCRIPT, { headers: { ...headers, "content-type": "text/javascript; charset=utf-8" } })
      if (!right(request.headers.get("x-trial-key"))) return reply({ error: "open the link from the terminal again" }, 403)
      if (request.method === "POST" && request.headers.get("origin") !== `http://${here}`) return reply({ error: "no" }, 403)
      try {
        const route = `${request.method} ${url.pathname}`
        if (route === "GET /api/state") return reply({ saved: (await safe.read()) !== null })
        if (route === "POST /api/save") {
          const body = (await request.json().catch(() => ({}))) as { address?: string }
          await safe.save(checkAddress(body.address ?? ""))
          return reply({ ok: true })
        }
        if (route === "POST /api/forget") return reply({ removed: await safe.forget() })
        if (route === "POST /api/check") {
          const address = await safe.read()
          if (!address) throw new Told("there is no address saved yet")
          const { text, size, headers: said } = await download(address, fetcher)
          const report = trialReport(text, address, now())
          return reply({ report, size, headers: said, at: now().toISOString() })
        }
        if (route === "POST /api/quit") {
          setTimeout(() => server.stop(true), 100)
          return reply({ ok: true })
        }
        return reply({ error: "no such thing" }, 404)
      } catch (error) {
        // only our own words and the reader's go back. anything else stays unsaid
        const known = error instanceof Told || /^(that |the calendar|Windows Credential Manager)/.test((error as Error).message)
        return reply({ error: known ? (error as Error).message : "something went wrong. nothing was saved" }, 400)
      }
    },
  })
  return { url: `http://127.0.0.1:${server.port}/#k=${key}`, stop: () => void server.stop(true) }
}
