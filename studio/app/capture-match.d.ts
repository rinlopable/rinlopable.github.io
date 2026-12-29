export function nameKey(name: string): string
export function archiveFor<P extends { name: string; archive?: { event: string; year?: number } }>(platforms: P[], event: string, year: string): P | undefined
