/*
  What is looked at before something becomes public. Nothing here changes the
  article: errors stop publishing, warnings are yours to decide.
*/
import { markdownLanguage } from "@codemirror/lang-markdown"
import { peopleLines } from "./import/metadata"
import { check, META } from "./writeups"

export type Check = {
  level: "error" | "warning" | "info"
  message: string
  /** in the text as the editor shows it, counted from 1 */
  line?: number
  /** about people, accounts or secrets rather than the article */
  personal?: true
}

export type Reference = {
  target: string
  image: boolean
  alt: string
  line: number
  kind: "image" | "link" | "definition" | "html"
  /** where its address and its alt text are, for changing just those */
  at?: [from: number, to: number]
  altAt?: [from: number, to: number]
}

/** the text with code and maths blanked, line numbers kept, and every link and picture in it */
export function readBody(body: string) {
  const references: Reference[] = []
  const blank: [number, number][] = []
  const starts = [0]
  for (let i = body.indexOf("\n"); i >= 0; i = body.indexOf("\n", i + 1)) starts.push(i + 1)
  const lineAt = (at: number) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle] <= at) low = middle
      else high = middle - 1
    }
    return low + 1
  }
  const unescape = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1")
  /* ![alt][name] has its address on another line: which names are pictures, and which line defines which */
  const name = (label: string) => label.replace(/^\[|\]$/g, "").trim().replace(/\s+/g, " ").toLowerCase()
  const pictured = new Map<string, string>()
  const defined: [Reference, string][] = []

  // a real Markdown parser: brackets in prose, code and maths are not links
  markdownLanguage.parser.parse(body).iterate({
    enter(node) {
      const text = () => body.slice(node.from, node.to)
      if (/^(FencedCode|CodeBlock|InlineCode)$/.test(node.name)) {
        blank.push([node.from, node.to])
        return false
      }
      if (node.name === "Image" || node.name === "Link" || node.name === "LinkReference") {
        const url = node.node.getChild("URL")
        const marks = node.node.getChildren("LinkMark")
        const label = marks.length > 1 ? body.slice(marks[0].to, marks[1].from) : ""
        const image = node.name === "Image"
        const given = node.node.getChild("LinkLabel")
        const ref = given && body.slice(given.from, given.to)
        if (image && !url) pictured.set(name(ref && ref !== "[]" ? ref : label), unescape(label))
        // [text][ref] and plain [brackets] have no address of their own
        if (url || (marks.length > 2 && /\]\(\s*\)$/.test(text()))) {
          references.push({
            target: url ? unescape(body.slice(url.from, url.to).replace(/^<|>$/g, "")) : "",
            image, alt: unescape(label), line: lineAt(node.from),
            kind: image ? "image" : node.name === "Link" ? "link" : "definition",
            ...(url && { at: [url.from, url.to] as [number, number] }),
            ...(marks.length > 1 && { altAt: [marks[0].to, marks[1].from] as [number, number] }),
          })
          if (node.name === "LinkReference" && ref) defined.push([references.at(-1)!, name(ref)])
        }
      }
      if (node.name === "HTMLBlock" || node.name === "HTMLTag") {
        for (const m of text().matchAll(/<img\b[^>]*?\bsrc=["']([^"']*)["'][^>]*>/gi)) {
          const alt = m[0].match(/\balt=["']([^"']*)["']/i)
          const start = node.from + m.index
          const src = start + m[0].search(/\bsrc=["']/i) + 5
          const altFrom = alt && start + alt.index! + 5
          references.push({
            target: m[1], image: true, alt: alt?.[1] ?? "", line: lineAt(start), kind: "html", at: [src, src + m[1].length],
            ...(altFrom && { altAt: [altFrom, altFrom + alt[1].length] as [number, number] }),
          })
        }
      }
    },
  })
  for (const [reference, label] of defined) {
    if (pictured.has(label)) Object.assign(reference, { image: true, alt: pictured.get(label), kind: "image" })
  }
  const cover = (text: string) => text.replace(/[^\n]/g, " ")
  let prose = body
  for (const [from, to] of blank) prose = prose.slice(0, from) + cover(prose.slice(from, to)) + prose.slice(to)
  const maths = (text: string) => text.replace(/\$\$[\s\S]*?\$\$/g, cover).replace(/(?<![\\$])\$(?![\s$])[^$\n]*?[^\s\\$]\$(?!\d)/g, cover)
  // `<!-- -->` outside code: hidden on the page, there in its source
  const comments = [...prose.matchAll(/(?<!\\)<!--/g)].map((m) => lineAt(m.index))
  return { references, prose: maths(prose), withoutMaths: maths(body), comments }
}

export const COMMENT = "an html comment: it does not show on the page, but anyone can read it in the page source. take it out first if it is a private note"

export const references = (body: string) => readBody(body).references

export const external = (target: string) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target)
export const relativeLink = (target: string) => target !== "" && !external(target) && !/^[#/]/.test(target)

export const localPath = (target: string) => {
  const path = target.split(/[?#]/)[0].replace(/^\.\//, "")
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

const SENSITIVE: [label: string, pattern: RegExp][] = [
  ["looks like a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["looks like an access key or token", /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,}|sk-[A-Za-z0-9_-]{32,}|xox[abprs]-[\w-]{20,}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,})/],
  // a call or a field, like `secret = rng.next()`, is code and not a value
  ["looks like a password, cookie or token value", /\b(password|passwd|api[_-]?key|secret|token|authorization|set-cookie|cookie|session(id)?)\b\s*[:=]\s*["']?(Bearer\s+)?(?=([^\s"'<>{}$()]{8,}))\4(?!\()/i],
  ["is a file path on your own computer", /([A-Za-z]:\\Users\\[^\\\s"']+|\/(home|Users)\/[\w.-]+)/],
  ["is an email address", /\b[\w.+-]+@[\w-]+\.[\w.-]*[a-z]{2,}\b/i],
]

/** what may be a secret is named, never repeated */
const HIDDEN = new Set(["looks like a private key", "looks like an access key or token", "looks like a password, cookie or token value"])
const mask = (match: string) => {
  const name = match.match(/^[\w-]+(?=\s*[:=])/)?.[0]
  return name ? `${name} = ••••••` : `${match.startsWith("-----") ? "" : match.slice(0, 4)}••••••`
}

/** the same rule for any text, such as a build log */
export const hideValues = (text: string) =>
  SENSITIVE.filter(([label]) => HIDDEN.has(label)).reduce((t, [, pattern]) => t.replace(new RegExp(pattern.source, `${pattern.flags}g`), mask), text)

// a word straight before the brace: \pmod{n} and x_{1} are maths, not flags
const FLAG = /(?<![\\\w-])[A-Za-z][\w-]*[A-Za-z0-9]\{[^{}\s]{3,}\}/

const IP = /\b(?!127\.0\.0\.1|0\.0\.0\.0)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/

export type Subject = {
  meta: Record<string, unknown>
  body: string
  /** relative image paths that really exist next to the article */
  has: (path: string) => boolean
  assets: string[]
  /** ids of published write-ups, this one included */
  published: Set<string>
  /** titles of other drafts, never to be mentioned by accident */
  draftTitles: string[]
  /** strings that are yours and private: team and account names */
  privateNames: string[]
}

export function checkArticle({ meta, body, has, assets, published, draftTitles, privateNames }: Subject) {
  const found: Check[] = []
  const add = (level: Check["level"], message: string, line?: number, personal?: true) => found.push({ level, message, ...(line && { line }), ...(personal && { personal }) })
  const { references, prose, withoutMaths, comments } = readBody(body)

  for (const key of META) {
    try {
      check(key, meta[key] instanceof Date ? (meta[key] as Date).toISOString().slice(0, 10) : meta[key])
    } catch (error) {
      add("error", (error as Error).message)
    }
  }
  if (!body.trim()) add("error", "the article has no text")
  if (!meta.description) add("info", "no description: the first words of the article are used")
  if (!(Array.isArray(meta.tags) && meta.tags.length)) add("info", "no tags")
  if (!meta.solved) add("info", "no solved date: it will not show on the calendar by that day")

  const used = new Set<string>()
  for (const { target, image, alt, line } of references) {
    if (target === "" || target === "https://" || target === "http://") add("warning", `a ${image ? "picture" : "link"} has no address yet`, line)
    else if (relativeLink(target)) {
      const path = localPath(target)
      used.add(path)
      if (!has(path)) add("error", `${image ? "missing image" : "broken link"}: ${target}`, line)
      else if (!image) add("error", `the website only publishes images next to an article, so this link would break: ${target}`, line)
      if (image && !alt.trim()) add("warning", `no alt text: ${target}`, line)
    } else if (image && external(target)) add("warning", `this picture is loaded from another site: ${target}`, line)
    else if (target.startsWith("/writeups/")) {
      const id = target.slice("/writeups/".length).split(/[#?]/)[0].replace(/\/$/, "").toLowerCase()
      if (id.includes("/") && !published.has(id)) add("error", `links to a write-up that is not published: ${target}`, line)
    }
  }
  if (typeof meta.cover === "string" && meta.cover) {
    const path = localPath(meta.cover)
    used.add(path)
    if (!has(path)) add("error", `missing cover image: ${meta.cover}`)
    else if (!meta.coverAlt) add("warning", "the cover has no alt text")
  }
  for (const path of assets.filter((a) => !used.has(a))) add("info", `not used by the article, so not published: ${path}`)

  prose.split("\n").forEach((line, i) => {
    if (/\b(TODO|FIXME|TBD|XXX)\b|lorem ipsum/i.test(line)) add("warning", `unfinished placeholder: ${line.trim().slice(0, 60)}`, i + 1)
    if (/^\s{0,3}#{1,6}\s*$/.test(line)) add("warning", "empty heading", i + 1)
  })

  // everything is published, code blocks included; `undefined` means a detail
  const plain = withoutMaths.split("\n")
  const everything: [text: string, line?: number, maths?: string][] = [
    ...body.split("\n").map((text, i): [string, number, string] => [text, i + 1, plain[i]]),
    ...Object.values(meta).filter((v) => typeof v === "string").map((v): [string] => [v as string]),
  ]
  for (const [text, line, words = text] of everything) {
    const say = (message: string) => add("warning", line ? message : `in the details: ${message}`, line, true)
    for (const [label, pattern] of SENSITIVE) {
      const match = text.match(pattern)?.[0]
      if (match) say(`${label}: ${HIDDEN.has(label) ? mask(match) : match.slice(0, 48)}`)
    }
    const ip = text.match(IP)?.[0]
    if (ip) say(`has an IP address: ${ip}`)
    const flag = words.match(FLAG)?.[0]
    if (flag) say(`may contain a flag: ${flag.slice(0, 48)}`)
    for (const name of privateNames) {
      if (name.length > 2 && text.toLowerCase().includes(name.toLowerCase())) say(`mentions "${name}", which studio treats as private`)
    }
    for (const title of draftTitles) {
      if (title.length > 3 && text.toLowerCase().includes(title.toLowerCase())) say(`mentions "${title}", a challenge that is still a draft`)
    }
  }
  for (const line of comments) add("warning", COMMENT, line, true)
  for (const { line, name, role } of peopleLines(prose)) add("warning", `names a person: ${name} (${role})`, line, true)
  if (/:spoiler\[|^:::spoiler/m.test(body)) {
    add("warning", "a spoiler does not make anything private: it only blurs text on screen, and anyone can read it in the page source")
  }
  const pictures = new Set(references.filter((r) => r.image).map((r) => r.target)).size
  if (pictures) add("warning", `${pictures === 1 ? "1 picture was" : `${pictures} pictures were`} not checked: look for names, tabs, addresses and tokens in ${pictures === 1 ? "it" : "them"} yourself`)

  return [...new Map(found.map((c) => [`${c.line}|${c.message}`, c])).values()]
}
