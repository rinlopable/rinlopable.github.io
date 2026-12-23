/* what the directive parser reads but nothing handles must reach the page as it was written */
import { describe, expect, test } from "bun:test"
import config from "../astro.config"
import { renderArticle } from "../studio/services/render"

const site = config.markdown!.processor!.createRenderer({} as never)
const WAYS = {
  "the published page": async (body: string) => (await (await site).render(body)).code,
  "studio's preview": async (body: string) => (await renderArticle({ body, meta: { title: "t", category: "misc" }, group: "Demo", draft: true })).html,
}
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&#x3C;", "<")

for (const [name, render] of Object.entries(WAYS)) {
  describe(name, () => {
    test("emoticons and words with a colon stay", async () => {
      const line = "got it :D and :P :3 :) :( :> :o :v XD ^^ T_T <3 ü🚩 x:y at 10:am :D{a=1}"
      expect(plain(await render(line))).toContain(line)
    })

    test("in a list, a quote and a table, and code is left alone", async () => {
      const html = await render("- item :D\n\n> quote :P\n\n| a | b |\n|---|---|\n| cell :v | `:o` |")
      for (const text of ["item :D", "quote :P", "cell :v", ":o"]) expect(plain(html)).toContain(text)
    })

    test("unknown directives are text, and what is inside them is still there", async () => {
      const html = await render("::leaf[x]\n\n:::foo[label]\ninside **bold**\n:::\n\nsee :abc[some **words**] here")
      expect(plain(html)).toContain("::leaf[x]")
      expect(plain(html)).toContain(":::foo[label]")
      expect(plain(html)).toContain("inside bold")
      expect(plain(html)).toContain("see :abc[some words] here")
      expect(html).toContain("<strong>bold</strong>")
    })

    test("spoilers and callouts still work, with emoticons inside", async () => {
      const html = await render(":spoiler[hi :D]\n\n:::spoiler\nblock :P\n:::\n\n:::note\nyo :o\n:::")
      expect(html).toContain('class="spoiler-text">hi :D</span>')
      expect(html).toContain('class="spoiler-block"')
      expect(html).toContain('data-callout="note"')
      expect(plain(html)).toContain("yo :o")
      expect(plain(html)).not.toContain(":::")
    })
  })
}
