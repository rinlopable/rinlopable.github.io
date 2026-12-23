import { defineMdastPlugin } from "satteri"
import { CALLOUTS } from "./callout"

/**
 * The directive parser reads `:D`, `10:am` or `:::anything` as a directive, and
 * one nothing handles is dropped from the page, contents and all. Whatever is not
 * a spoiler or a callout is put back as it was written.
 */
export const literalDirectives = defineMdastPlugin({
  name: "literal-directives",
  options: { position: true },
  textDirective(node, ctx) {
    if (node.name === "spoiler" && node.children.length) return
    const { start, end } = node.position!
    const first = node.children[0]?.position
    const last = node.children.at(-1)?.position
    if (!first || !last) {
      return ctx.replaceNode(node, { type: "text", value: ctx.source.slice(start.offset, end.offset) })
    }
    // `:name[some **words**]`: the words are still markdown
    ctx.prependChild(node, { type: "text", value: ctx.source.slice(start.offset, first.start.offset) })
    ctx.appendChild(node, { type: "text", value: ctx.source.slice(last.end.offset, end.offset) })
    ctx.setProperty(node, "data", { hName: "span" })
  },
  leafDirective(node, ctx) {
    const { start, end } = node.position!
    const value = ctx.source.slice(start.offset, end.offset)
    ctx.replaceNode(node, { type: "paragraph", children: [{ type: "text", value }] })
  },
  containerDirective(node, ctx) {
    if (node.name === "spoiler" || CALLOUTS.includes(node.name)) return
    const { start, end } = node.position!
    const lines = ctx.source.slice(start.offset, end.offset).trimEnd().split("\n")
    const paragraph = (value: string) => ({ type: "paragraph" as const, children: [{ type: "text" as const, value }] })
    const label = node.children[0]
    if (label?.type === "paragraph" && label.data?.directiveLabel) ctx.removeNode(label)
    ctx.prependChild(node, paragraph(lines[0].trimEnd()))
    const close = lines.length > 1 && lines.at(-1)!.match(/:{3,}$/)?.[0]
    if (close) ctx.appendChild(node, paragraph(close))
    ctx.setProperty(node, "data", { hName: "div" })
  },
})
