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

/*
  Topics a platform names that sit under one category, written out one by one.
  Only PortSwigger's Web Security Academy is here: all of it is web security, so
  its topic names are not a guess. The topic stays as it is, and anything not on
  this list stays on its own.
*/
const PARENTS: Record<string, { category: Category; topics: string[] }> = {
  portswigger: {
    category: "web",
    topics: [
      "sql injection", "cross-site scripting", "cross-site request forgery", "clickjacking", "dom-based vulnerabilities",
      "cross-origin resource sharing", "xml external entity injection", "server-side request forgery", "http request smuggling",
      "os command injection", "server-side template injection", "path traversal", "access control vulnerabilities",
      "authentication", "websockets", "web cache poisoning", "web cache deception", "insecure deserialization",
      "information disclosure", "business logic vulnerabilities", "http host header attacks", "oauth authentication",
      "file upload vulnerabilities", "jwt", "prototype pollution", "graphql api vulnerabilities", "race conditions",
      "nosql injection", "api testing", "web llm attacks",
    ],
  },
}

/** the usual short forms of topics on that list. each has one meaning on this platform */
const SHORT: Record<string, string> = {
  sqli: "sql injection", xss: "cross-site scripting", csrf: "cross-site request forgery", ssrf: "server-side request forgery",
  xxe: "xml external entity injection", cors: "cross-origin resource sharing", ssti: "server-side template injection",
}

export const parentOf = ({ platform, category, topic }: { platform?: string; category?: string; topic?: string }): Category | undefined => {
  const rule = !category && platform && Object.hasOwn(PARENTS, platform) ? PARENTS[platform] : undefined
  const name = topic?.toLowerCase().replace(/\s*\([a-z0-9]+\)/g, "").trim()
  return rule && name && rule.topics.includes(Object.hasOwn(SHORT, name) ? SHORT[name] : name) ? rule.category : undefined
}

export const CATEGORY_KEYS = Object.keys(CATEGORIES) as [Category, ...Category[]]
