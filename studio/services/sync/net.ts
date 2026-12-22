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

/** what went wrong, in words you can do something with. `secrets` never appear in it */
export function explain(error: unknown, name: string, secrets: string[] = []) {
  const plain = (text: string) => secrets.filter(Boolean).reduce((t, s) => t.replaceAll(s, "…"), text).replace(/\s+/g, " ").slice(0, 200)
  if (error instanceof FetchError) {
    const { kind, status = 0, retryAfter } = error
    if (kind === "cancelled") return "cancelled"
    if (kind === "timeout") return `${name} took too long to answer. try again later`
    if (kind === "network") return `could not reach ${name}. are you online?`
    if (kind === "reply") return `${name} sent something incomplete, so none of it is used`
    if (status === 429) return `${name} asks us to slow down. try again ${retryAfter ? `in ${Math.max(1, Math.ceil(retryAfter / 60))} min` : "later"}`
    if (status === 401 || status === 403) return `${name} refuses to answer (${status}). it may want a login now`
    if (status === 404) return `${name} does not know this username or list (404). check the setup: bun run activity:setup`
    if (status >= 500) return `${name} has a problem of its own (${status}). try again later`
    return `${name} answered ${status}, which studio does not expect`
  }
  if (error instanceof Invalid) return plain(error.message)
  return `${name}: ${plain((error as Error).message ?? "something went wrong")}`
}
