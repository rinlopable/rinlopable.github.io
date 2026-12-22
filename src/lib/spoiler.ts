import { defineMdastPlugin } from "satteri"

/**
 * `:spoiler[text]` inside a sentence, `:::spoiler` … `:::` around a whole block.
 * Only blurs on screen: the text is still in the page and in this repo.
 */
export const spoilerDirective = defineMdastPlugin({
  name: "spoiler-directive",
  textDirective(node, ctx) {
    if (node.name !== "spoiler") return
    ctx.prependChild(node, { type: "html", value: '<span class="spoiler-text">' })
    ctx.appendChild(node, { type: "html", value: "</span>" })
    ctx.setProperty(node, "data", { hName: "span", hProperties: { className: ["spoiler"] } })
  },
  containerDirective(node, ctx) {
    if (node.name !== "spoiler") return
    ctx.prependChild(node, { type: "html", value: '<div class="spoiler-content">' })
    ctx.appendChild(node, { type: "html", value: "</div>" })
    ctx.setProperty(node, "data", { hName: "div", hProperties: { className: ["spoiler-block"] } })
  },
})
