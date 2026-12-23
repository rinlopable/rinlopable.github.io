/*
  The article preview: the website's own Markdown pipeline, its article markup
  and its stylesheets. Rendering never runs anything from the text; the result is
  only ever shown inside a sandboxed frame.
*/
import config from "../../astro.config"
import { CATEGORIES, type Category } from "../../src/lib/categories"
import { ecRenderer } from "../../src/lib/expressive-code/config"
import { iconShapes } from "../../src/lib/pixel-art"
import { formatDate, formatShortDate } from "../../src/lib/utils"
import type { SafeFs } from "../server/safe-fs"

type Renderer = { render(text: string): Promise<{ code: string }> }

let renderer: Promise<Renderer> | undefined
const markdown = () =>
  (renderer ??= config.markdown!.processor!.createRenderer({ syntaxHighlight: false } as never) as Promise<Renderer>)

const escape = (text: unknown) =>
  String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|quot|amp|lt|gt|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(Number(e[1].toLowerCase() === "x" ? `0${e.slice(1)}` : e.slice(1)))
    return { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'" }[e.toLowerCase()]!
  })

/** the site's build turns local images into files; here they are sent separately */
function localImages(html: string, assets: Set<string>) {
  return html.replace(/<img __ASTRO_IMAGE_="([^"]*)"\s*\/?>/g, (_, json: string) => {
    const { src, alt, title } = JSON.parse(decode(json)) as { src: string; alt?: string; title?: string }
    const ref = decodeURI(src)
    assets.add(ref)
    return `<img data-asset="${escape(ref)}" alt="${escape(alt ?? "")}"${title ? ` title="${escape(title)}"` : ""}>`
  })
}

const icon = (name: Category) => {
  const { width, height, paths } = iconShapes(name, 16)
  const drawn = paths.map((p) => `<path d="${p.d}" fill="${p.fill}"${p.opacity ? ` opacity="${p.opacity}"` : ""}/>`).join("")
  return `<svg class="pixel-icon pixel-${name}" viewBox="0 0 ${width} ${height}" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true">${drawn}</svg>`
}

export type Article = { body: string; meta: Record<string, unknown>; group: string; draft: boolean }

/** the same header as src/pages/writeups/[event]/[challenge].astro, without links */
function header({ meta, group, draft, body }: Article) {
  const also = Array.isArray(meta.also) ? meta.also : []
  const categories = [...new Set([meta.category, ...also].map(String))].filter((c): c is Category => Object.hasOwn(CATEGORIES, c))
  const minutes = Math.max(1, Math.ceil(body.split(/\s+/).filter(Boolean).length / 200))
  const dates = (["solved", "written", "date", "imported", "updated"] as const).flatMap((key) => {
    const value = meta[key]
    const date = value ? new Date(value as string) : undefined
    return date && !Number.isNaN(date.getTime()) ? [{ label: key === "date" ? "published" : key, date }] : []
  })
  const shown = dates.map(({ label, date }, i) => {
    const repeated = i > 0 && dates[i - 1].date.getFullYear() === date.getFullYear()
    return `<span>${label} <time>${repeated ? formatShortDate(date) : formatDate(date)}</time></span>`
  })
  const extra = [
    meta.difficulty,
    typeof meta.points === "number" && `${meta.points} pts`,
    meta.challengeAuthor && `challenge by ${meta.challengeAuthor}`,
  ].filter(Boolean)
  const tags = Array.isArray(meta.tags) ? meta.tags : []
  const title = escape(meta.title ?? "untitled")

  return `<nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a>writeups</a></li><li><a>${escape(group)}</a></li><li><a aria-current="page">${title}</a></li></ol></nav>
<header>
<h1>${title}</h1>
<post-meta>
${categories.length ? `<span>${categories.map((c) => `<a class="category">${icon(c)}${CATEGORIES[c]}</a>`).join(" + ")}</span>` : ""}
<span><a>${escape(group)}</a></span>
<span>${minutes} min read</span>
</post-meta>
${shown.length || draft ? `<post-meta class="dates">${draft ? "<span>draft</span>" : ""}${shown.join("")}</post-meta>` : ""}
${extra.length || tags.length ? `<post-meta class="extra">${extra.map((t) => `<span>${escape(t)}</span>`).join("")}${tags.length ? `<post-tags>${tags.map((t) => `<a>#${escape(t)}</a>`).join("")}</post-tags>` : ""}</post-meta>` : ""}
${meta.description ? `<p>${escape(meta.description)}</p>` : ""}
</header>`
}

export async function renderArticle(article: Article) {
  const assets = new Set<string>()
  const { code } = await (await markdown()).render(article.body)
  // expressive-code repeats its styles and scripts in the text; the frame has them once
  const body = localImages(code.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ""), assets)

  let banner = ""
  const cover = article.meta.cover
  if (typeof cover === "string" && cover) {
    assets.add(cover)
    banner = `<post-banner><img data-asset="${escape(cover)}" alt="${escape(article.meta.coverAlt ?? "")}"></post-banner>`
  }
  return { html: `<article>${header(article)}${banner}<prose-content>${body}</prose-content></article>`, assets: [...assets] }
}

/** the stylesheets an article page loads, in the order it loads them */
export async function previewStyles(fs: SafeFs) {
  const read = (path: string) => fs.read("site", path)
  const imports = (path: string) =>
    [...read(path).matchAll(/^import "@\/(styles\/[\w.-]+\.css)"/gm)].map((m) => read(`src/${m[1]}`))
  const styleOf = (path: string) =>
    [...read(path).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1].replace(/:global\(([^)]*)\)/g, "$1"))
  // astro keeps a component's styles to itself; here they need a fence, or `ol` would mean every list
  const fenced = (path: string, fence: string) => styleOf(path).map((css) => `${fence} {${css}}`)
  const code = await ecRenderer

  return [
    ...imports("src/layouts/Layout.astro"),
    ...imports("src/components/ProseExtras.astro"),
    ...styleOf("src/layouts/Layout.astro"),
    ...styleOf("src/pages/writeups/[event]/[challenge].astro"),
    ...fenced("src/components/Breadcrumbs.astro", ".breadcrumbs"),
    ...styleOf("src/components/ThemeToggle.astro").map((css) => css.replace(/theme-toggle/g, "none")),
    code.baseStyles,
    code.themeStyles,
    ":root[data-still] *, :root[data-still] ::before, :root[data-still] ::after { animation: none !important; transition: none !important }",
    "a:not([href]) { cursor: default } [data-missing] { display: inline-block; padding: 8px 12px; border: 1px dashed var(--border); color: var(--muted-foreground); font-size: .9em }",
  ]
    .join("\n")
    .replaceAll('url("../assets/fonts/', 'url("/preview/fonts/')
}

/** the site's own spoiler and lightbox behaviour, made re-runnable, and the code blocks' copy buttons */
export async function previewExtras(fs: SafeFs) {
  // expressive-code watches the page for new blocks by itself
  const code = (await ecRenderer).jsModules.join("\n")
  const script = fs.read("site", "src/components/ProseExtras.astro").match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ""
  return `${code}\n;window.enhanceArticle = () => {\n${new Bun.Transpiler({ loader: "ts" }).transformSync(script)}\n}\n`
}
