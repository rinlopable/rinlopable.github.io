/*
  The private address of one google calendar: what it may look like, fetching it, and
  the links that can be made without it. Its errors never repeat the address.
*/

const BIGGEST = 5_000_000

/** a mistake of ours to show as it is. it never holds what was typed or fetched */
export class Told extends Error {}

export function checkAddress(text: string) {
  const address = String(text).trim()
  let url: URL | undefined
  try { url = new URL(address) } catch {}
  const ok = url && url.protocol === "https:" && url.host === "calendar.google.com" && !url.username && !url.password && !url.search && !url.hash &&
    /^\/calendar\/ical\/[^/]+\/private-[A-Za-z0-9]+\/basic\.ics$/.test(url.pathname)
  if (!ok) throw new Told("that is not the “secret address in iCal format” of a google calendar. it starts with https://calendar.google.com/calendar/ical/, has /private-… in it and ends in basic.ics")
  return address
}

/** the calendar's id. it is part of the address but opens nothing by itself */
export const calendarIdOf = (address: string) => decodeURIComponent(new URL(address).pathname.split("/")[3])

export async function download(address: string, fetcher: typeof fetch) {
  let response: Response
  try {
    response = await fetcher(address, { redirect: "error", signal: AbortSignal.timeout(20_000), headers: { accept: "text/calendar" } })
  } catch {
    // the error of fetch names the address
    throw new Told("could not reach google. check the connection and try again")
  }
  if (!response.ok) throw new Told(`google answered ${response.status}. the address may have been reset`)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.length
      if (size > BIGGEST) throw new Told("that calendar is larger than 5 MB. use a calendar kept for ctf only")
      chunks.push(chunk)
    }
  } catch (error) {
    throw error instanceof Told ? error : new Told("the calendar stopped half way. try again")
  }
  const headers = Object.fromEntries(["cache-control", "expires", "last-modified", "date", "age"].flatMap((h) => (response.headers.get(h) ? [[h, response.headers.get(h)!]] : [])))
  return { text: Buffer.concat(chunks).toString("utf8"), size, headers }
}

/* Google's feed has no link per event. These are the two that need no credentials.
   Neither is documented. `key` is a uid, plus the original time for one of a series */
export function linksOf({ key, uid, start }: { key: string; uid: string; start: string }, calendar?: string) {
  const [y, m, d] = start.slice(0, 10).split("-").map(Number)
  const day = `https://calendar.google.com/calendar/r/day/${y}/${m}/${d}`
  if (!calendar) return { day }
  const of = key.slice(uid.length + 1)
  const id = uid.replace(/@google\.com$/, "") + (of ? `_${of.replaceAll(/[-:]/g, "")}` : "")
  return { day, event: `https://calendar.google.com/calendar/event?eid=${btoa(`${id} ${calendar}`).replace(/=+$/, "")}` }
}
