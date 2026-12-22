/*
  Made-up platforms on this computer: cryptohack, pwn.college and one ctfd site,
  answering the way the real ones are documented to. A test changes what they say
  through `say`. They prove how studio handles an answer, not that the real sites
  still give it.
*/
import { parseCryptoHack } from "../../src/lib/sync"
import { pwnEntries } from "../../src/lib/pwncollege"

export type Hack = { name: string; category: string; date: string }
export type Pwn = { timestamp: string; module_id: string; challenge_id: string }
export const hack = (n: number | string, date = "01 Mar 2026", category = "General"): Hack => ({ name: typeof n === "number" ? `Hack ${n}` : n, category, date })
export const pwn = (n: number, at = `2026-03-02T01:00:${String(n).padStart(2, "0")}.000000+00:00`): Pwn => ({ timestamp: at, module_id: "module-one", challenge_id: `level-${n}` })
export const ctfdSolve = (id: number, name: string, category: string, date: string, user = { id: 7, name: "dummy-me" }, value = 100) =>
  ({ id: id + 1000, type: "correct", date, challenge_id: id, challenge: { id, name, category, value }, user, team: { id: 3, name: "dummy-team" } })

export const USER = "dummy-player"
export const TOKEN = "ctfd_dummy_0123456789abcdef"

export function platforms() {
  const say = {
    hacks: Array.from({ length: 11 }, (_, n) => hack(n)) as unknown[],
    pwns: Array.from({ length: 28 }, (_, n) => pwn(n)) as unknown[],
    /** another answer altogether, by the start of the path */
    instead: new Map<string, (request: Request) => Response | Promise<Response>>(),
    mine: [] as unknown[],
    team: [] as unknown[],
    /** what ctfd says there are, when that is not what it sends */
    count: undefined as number | undefined,
  }
  const asked: { path: string; token: string | null }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      const { pathname, search } = new URL(request.url)
      asked.push({ path: pathname + search, token: request.headers.get("authorization") })
      for (const [start, answer] of say.instead) if ((pathname + search).startsWith(start)) return answer(request)
      if (pathname.startsWith("/user/")) return Response.json({ username: USER, solved_challenges: say.hacks })
      if (pathname.endsWith("/solves") && pathname.startsWith("/dojos/")) return Response.json({ success: true, solves: say.pwns })
      if (pathname.endsWith("/modules")) return Response.json({ success: true, modules: [{ id: "module-one", name: "Module One", challenges: Array.from({ length: 40 }, (_, n) => ({ id: `level-${n}`, name: `Level ${n}` })) }] })
      if (request.headers.get("authorization") !== `Token ${TOKEN}`) return Response.json({ message: "Your access token is invalid" }, { status: 401 })
      if (pathname === "/api/v1/users/me") return Response.json({ success: true, data: { id: 7, name: "dummy-me" } })
      if (pathname === "/api/v1/users/me/solves") return Response.json({ success: true, data: say.mine, meta: { count: say.count ?? say.mine.length } })
      if (pathname === "/api/v1/teams/me/solves") return Response.json({ success: true, data: say.team, meta: { count: say.team.length } })
      return Response.json({}, { status: 404 })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  return { say, asked, origin, net: { bases: { cryptohack: `${origin}/user`, pwncollege: `${origin}/dojos` }, pause: 0, local: true }, stop: () => server.stop(true) }
}

/** the records those answers make, as if you had synced them before */
export const savedHacks = (hacks: Hack[]) => parseCryptoHack({ username: USER, solved_challenges: hacks }, USER, true)
export function savedPwns(solves: Pwn[]) {
  const names = Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`module-one/level-${n}`, { module: "Module One", challenge: `Level ${n}` }]))
  return pwnEntries([{ dojo: "dojo-one", solves: solves.map((s) => ({ timestamp: s.timestamp, module: s.module_id, challenge: s.challenge_id })), names }], {}, [], true)
}
export const accounts = {
  cryptohack: { username: USER, enabled: true },
  pwncollege: { username: USER, enabled: true, dojos: ["dojo-one"] },
}
