export type Item = { id?: string; group: string; title: string; detail?: string; to?: string; words?: string }
export const FIXED: (Item & { id: string })[]
export function norm(text: unknown): string
export function search<T extends Item>(query: string, items: T[], perGroup?: number): [string, T[]][]
