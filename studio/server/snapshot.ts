/*
  One computation (a review, a dashboard) asks for the same list many times.
  Inside snapshot() it is read once. Nothing is kept after it returns, so the
  next request reads your files again, and any write through the store drops
  what was read. Only for work that does not wait: no promises in here.
*/
let held: Map<string, unknown> | null = null

export function snapshot<T>(compute: () => T): T {
  if (held) return compute()
  held = new Map()
  try {
    return compute()
  } finally {
    held = null
  }
}

export function once<T>(key: string, read: () => T): T {
  if (!held) return read()
  if (!held.has(key)) held.set(key, read())
  return held.get(key) as T
}

export const forget = () => void held?.clear()
