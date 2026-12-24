// where the private calendar address is kept. a stand-in store here: the real one is
// the computer's own, and tests never touch it
import { expect, test } from "bun:test"
import { vault, type SecretStore } from "../studio/services/calendar/vault"

function pretend(fail = false) {
  const kept = new Map<string, string>()
  const calls: any[] = []
  const key = (o: { service: string; name: string }) => `${o.service}/${o.name}`
  const store: SecretStore = {
    async get(o) { if (fail) throw new Error("boom"); return kept.get(key(o)) ?? null },
    async set(o) { calls.push(o); if (fail) throw new Error(`cannot write ${o.value}`); kept.set(key(o), o.value) },
    async delete(o) { if (fail) throw new Error("boom"); return kept.delete(key(o)) },
  }
  return { store, kept, calls }
}

test("save, read, replace and forget", async () => {
  const safe = vault(pretend().store)
  expect(await safe.read()).toBeNull()
  await safe.save("first")
  await safe.save("second")
  expect(await safe.read()).toBe("second")
  expect(await safe.forget()).toBe(true)
  expect(await safe.read()).toBeNull()
})

test("it stays on this computer", async () => {
  const { store, calls } = pretend()
  await vault(store).save("x")
  expect(calls[0].persist).toBe("local")
})

test("a failure never repeats the secret, and nothing else is tried", async () => {
  const { store, kept } = pretend(true)
  const error = await vault(store).save("https://secret.example/private-abc").catch((e: Error) => e)
  expect(String(error)).not.toContain("private-abc")
  expect((error as Error).cause).toBeUndefined()
  expect(kept.size).toBe(0)
})

test("an empty or oversized value is refused", async () => {
  const safe = vault(pretend().store)
  await expect(safe.save("")).rejects.toThrow()
  await expect(safe.save("x".repeat(3000))).rejects.toThrow()
})
