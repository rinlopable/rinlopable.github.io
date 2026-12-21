/* The public list of solved challenges: titles, categories and difficulty, nothing else. */
export const DIFFICULTIES = ["Easy", "Medium", "Hard"] as const
export type Difficulty = (typeof DIFFICULTIES)[number]

export type Solved = { title: string; category: string; difficulty: Difficulty }

/** Copies the approved fields only, so private ones cannot travel along. */
export function sanitize(input: unknown): Solved[] {
  if (!Array.isArray(input)) throw new Error("expected a list of solved challenges")
  const seen = new Map<string | number, Solved>()
  for (const raw of input as Record<string, unknown>[]) {
    const title = raw?.title ?? raw?.name
    const { category, difficulty, id } = raw ?? {}
    if (typeof title !== "string" || !title.trim() || typeof category !== "string" || !category.trim()) {
      throw new Error("every challenge needs a title and a category")
    }
    if (!DIFFICULTIES.includes(difficulty as Difficulty)) {
      throw new Error(`unknown difficulty for ${title}`)
    }
    // the same challenge twice is one solve
    const key = typeof id === "number" || typeof id === "string" ? id : `${category}/${title}`
    seen.set(key, { title, category, difficulty: difficulty as Difficulty })
  }
  return [...seen.values()].sort(
    (a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title, "en"),
  )
}
