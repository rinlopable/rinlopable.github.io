/*
  The only requests studio makes to the internet, each to one site that was
  decided beforehand. Another site, too much data or an endless redirect stops it.
*/
import { FetchError } from "../../../scripts/fetch-solves"
import { Invalid } from "../backup"

export type Get = (url: string, init: RequestInit) => Promise<Response>
const MOST = 10 * 1024 * 1024

/** `hops` redirects are followed, and only inside the same origin */
export function onlyTo(origin: string, hops: number, get: Get = fetch): Get {
  return async (start, init) => {
    for (let url = start, hop = 0; ; hop++) {
      if (new URL(url).origin !== origin) throw new Error("it points to another site, which studio does not follow")
      const response = await get(url, { ...init, redirect: "manual", credentials: "omit" })
      const next = response.status >= 300 && response.status < 400 && response.headers.get("location")
      if (next && hop < hops) {
        await response.body?.cancel()
        url = new URL(next, url).href
        continue
      }
      return whole(response)
    }
  }
}

/** all of it, or an error: never the first half as if that were everything */
async function whole(response: Response) {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.length
    if (size > MOST) throw new Error("the answer is far too large")
    parts.push(part)
  }
  const headers = new Headers()
  for (const name of ["content-type", "retry-after", "location"]) if (response.headers.has(name)) headers.set(name, response.headers.get(name)!)
  return new Response([101, 204, 205, 304].includes(response.status) ? null : Buffer.concat(parts), { status: response.status, headers })
}

/** a short reason, and the longer story for who wants it */
export class Told extends Invalid {
  constructor(message: string, readonly detail?: string) {
    super(message)
  }
}

/** what went wrong, without the name of who said it. `secrets` never appear in it */
export function explain(error: unknown, secrets: string[] = []): { error: string; detail?: string } {
  const plain = (text: string) => secrets.filter(Boolean).reduce((t, s) => t.replaceAll(s, "…"), text).replace(/\s+/g, " ").slice(0, 200)
  const say = (short: string, detail?: string) => ({ error: plain(short), ...(detail && { detail: plain(detail) }) })
  if (error instanceof FetchError) {
    const { kind, status = 0, retryAfter } = error
    if (kind === "cancelled") return say("cancelled")
    if (kind === "timeout") return say("took too long to answer", "it may be busy. nothing is wrong here, so try again later.")
    if (kind === "network") return say("could not be reached", `are you online? the connection said: ${error.message || "nothing"}`)
    if (kind === "reply") return say("sent something incomplete", "it was not the whole list studio expects, so none of it is used.")
    if (status === 429) return say(`asks us to slow down. try again ${retryAfter ? `in ${Math.max(1, Math.ceil(retryAfter / 60))} min` : "later"}`, "http 429, too many requests.")
    if (status === 401 || status === 403) return say("refuses to answer", `http ${status}. it may want a login now, which studio does not do here.`)
    if (status === 404) return say("does not know this username or list", "http 404. check the username under settings, connections")
    if (status >= 500) return say("has a problem of its own", `http ${status}. only they can fix it, so try again later.`)
    return say("gave an unexpected answer", `http ${status}.`)
  }
  if (error instanceof Invalid) return say(error.message, error instanceof Told ? error.detail : undefined)
  // what the reader of the list stumbled over
  return say("sent something studio cannot read", (error as Error).message ?? "")
}
