/* Where the five points and their names go. Studio and the website draw with the same numbers. */
export const AXES = [
  ["crypto", "Cryptography"],
  ["rev", "Reverse Engineering"],
  ["pwn", "Binary Exploitation"],
  ["forensics", "Digital Forensics"],
  ["misc", "Miscellaneous"],
] as const
export type Axis = (typeof AXES)[number][0]

export type Shape = { W: number; H: number; CX: number; CY: number; R: number }
/** names beside the points, for a wide screen */
export const WIDE: Shape = { W: 420, H: 345, CX: 210, CY: 190, R: 122 }
/** names above and below, so the pentagon can use nearly the whole width */
export const NARROW: Shape = { W: 320, H: 316, CX: 160, CY: 165, R: 114 }

export const spot = (g: Shape, i: number, share: number): [number, number] => {
  const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5
  return [g.CX + Math.cos(angle) * g.R * share, g.CY + Math.sin(angle) * g.R * share]
}
export const points = (g: Shape, shares: number[]) => shares.map((s, i) => spot(g, i, s).map((n) => n.toFixed(1)).join(",")).join(" ")

/** where a name goes: its x, its first line, and which end it hangs from */
export function nameAt(g: Shape, i: number, lines: number) {
  const [x, y] = spot(g, i, 1)
  const above = y - 12 - (lines - 1) * 15
  if (i === 0) return { x, y: above, anchor: "middle" }
  if (g === NARROW) {
    if (i === 1 || i === 4) return { x: i === 1 ? g.W - 1 : 1, y: above, anchor: i === 1 ? "end" : "start" }
    return { x: x + (i === 2 ? 12 : -12), y: y + 22, anchor: "middle" }
  }
  return { x: x + (x > g.CX ? 10 : -10), y: y - (y < g.CY ? 20 : 6), anchor: x > g.CX ? "start" : "end" }
}

/** a round number to put at the rim, the same for everything that is compared */
export function ceiling(max: number) {
  if (max <= 4) return 4
  const step = 10 ** Math.floor(Math.log10(max))
  return [1, 2, 4, 5, 8, 10].map((m) => m * step).find((value) => value >= max)!
}
