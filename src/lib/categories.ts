// To add a category, add one line here. Frontmatter is validated against it.
export const CATEGORIES = {
  crypto: "crypto",
  rev: "reverse",
  web: "web",
  forensics: "forensics",
  pwn: "pwn",
  misc: "misc",
  notes: "notes",
} as const

export type Category = keyof typeof CATEGORIES

export const CATEGORY_KEYS = Object.keys(CATEGORIES) as [Category, ...Category[]]
