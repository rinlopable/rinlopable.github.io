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

/** the ways documents and events write the names above, and nothing looser: "previous" is not "rev" */
const WRITTEN: Record<string, Category> = {
  crypto: "crypto", cryptography: "crypto", cryptographic: "crypto", kriptografi: "crypto",
  rev: "rev", reverse: "rev", reversing: "rev", "reverse engineering": "rev", "rekayasa balik": "rev", re: "rev",
  web: "web", "web exploitation": "web", "web exploit": "web", "web security": "web", "web hacking": "web", "eksploitasi web": "web",
  forensics: "forensics", forensic: "forensics", "digital forensics": "forensics", "digital forensic": "forensics", forensik: "forensics", "forensik digital": "forensics", dfir: "forensics",
  pwn: "pwn", pwning: "pwn", binary: "pwn", "binary exploitation": "pwn", "binary exploit": "pwn", "binary exploitation pwn": "pwn", exploitation: "pwn",
  misc: "misc", miscellaneous: "misc", miscellanous: "misc", "lain lain": "misc",
}

/** a category by any of its usual names, or nothing */
export const categoryNamed = (text: string): Category | undefined =>
  WRITTEN[text.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(category|kategori|challenges?|soal)\b/g, " ").trim().replace(/ +/g, " ")]

export const CATEGORY_KEYS = Object.keys(CATEGORIES) as [Category, ...Category[]]
