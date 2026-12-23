import { describe, expect, test } from "bun:test"
import config from "../astro.config"
import { findEquations, recoveredIn, restoreEdit, sourceOf, toMath, withRecovered } from "../studio/services/import/equations"

const mj = (tex: string, d = 0) => `https://saxarona.github.io/mathjax-viewer/?input=${encodeURIComponent(tex)}#${d}`
const eq = (tex: string, { d = 0, alt = tex, url = mj(tex, d), name = "picture-01.png" } = {}) => `[![${alt}](./assets/${name})](${url})`
const run = (text: string) => findEquations(text)
const apply = (text: string) => withRecovered({ text, marks: [] }).text

describe("the latex behind a link", () => {
  test("every renderer the add-on still links to", () => {
    const tex = "E(x)=L(x)\\oplus M"
    const enc = encodeURIComponent(tex)
    for (const base of ["https://saxarona.github.io/mathjax-viewer/?input=", "https://www.codecogs.com/eqnedit.php?latex=", "https://latex-staging.easygenerator.com/eqneditor/editor.php?latex=", "http://www.texrendr.com/?eqn=", "https://www.texrendr.com/?eqn=", "http://www.sciweavers.org/tex2img.php?bc=Transparent&edit=0&eq="])
      expect(sourceOf(`${base}${enc}#0`)?.tex).toBe(tex)
  })
  test("delimiter, custom alt marker, plus and hash", () => {
    expect(sourceOf(mj("a", 3))).toMatchObject({ tex: "a", delimiter: 3, custom: false })
    expect(sourceOf(`${mj("a+b\\#", 1)}&ale_custom_alt=1`)).toMatchObject({ tex: "a+b\\#", delimiter: 1, custom: true })
    expect(sourceOf("https://www.codecogs.com/eqnedit.php?latex=a%20%2B%20b%200")?.tex).toBe("a + b 0")
  })
  test("the newline marker and a real row break stay apart", () => {
    expect(sourceOf("https://www.codecogs.com/eqnedit.php?latex=a%5C%5C%5C%5C%20b#0")?.tex).toBe("a\nb")
    expect(sourceOf(mj("a\\\\ b"))?.tex).toBe("a\\\\ b")
  })
  test("anything else is not a source", () => {
    for (const url of ["https://example.com/?latex=x", "https://saxarona.github.io.evil.test/mathjax-viewer/?input=x", "javascript:alert(1)", "https://www.codecogs.com/eqnedit.php?latex=%E0%A4%A", "https://www.codecogs.com/eqnedit.php?latex="])
      expect(sourceOf(url)).toBeUndefined()
  })
})

describe("what each picture is", () => {
  test("recovered, with the expression exactly", () => {
    const [e] = run(eq(" W[i]=W[i-4]\\oplus T(W[i-1]) ", { alt: "W\\[i\\]=W\\[i-4\\]\\oplus T(W\\[i-1\\])" }))
    expect(e).toMatchObject({ status: "recovered", tex: "W[i]=W[i-4]\\oplus T(W[i-1])", display: true, picture: "picture-01.png" })
  })
  test("the form the converter really writes, parentheses left bare in the link", () => {
    const [e] = run("[![ E(x)=L(x)\\oplus M ](./assets/picture-03.png)](https://saxarona.github.io/mathjax-viewer/?input=%20E(x)%3DL(x)%5Coplus%20M%20#0)")
    expect(e).toMatchObject({ status: "recovered", tex: "E(x)=L(x)\\oplus M" })
  })
  test("ordinary pictures and ordinary links are left alone", () => {
    const text = "![](./assets/a.png)\n\n[![a terminal](./assets/b.png)](https://example.com)\n\n![my_file.png](./assets/c.png)"
    expect(run(text).map((e) => e.status)).toEqual(["image", "image", "image"])
    expect(apply(text)).toBe(text)
  })
  test("doubt is never applied by itself", () => {
    for (const text of [
      eq("x^2", { alt: "y^2" }),
      eq("\\frac{1}{", {}),
      eq("a$b", {}),
      eq("a\n\nb", { alt: "" }),
      "![\\sum_{i} x](./assets/picture-01.png)",
      `| ${eq("|x|", { alt: "" })} | b |\n|---|---|`,
    ]) {
      expect(run(text)[0].status).toBe("review")
      expect(apply(text)).toBe(text)
    }
  })
  test("code is never read", () => {
    const text = `\`${eq("x")}\`\n\n\`\`\`\n${eq("y")}\n\`\`\``
    expect(run(text)).toEqual([])
  })
})

describe("writing the math", () => {
  test("alone is a block, among words is inline, whatever the delimiter says", () => {
    expect(apply(eq("x^2"))).toBe("$$\nx^2\n$$")
    expect(apply(`Let ${eq("x^2")}, then.`)).toBe("Let $x^2$, then.")
    expect(apply(`Before\n\n${eq("x", { d: 2 })}\n\nAfter`)).toBe("Before\n\n$x$\n\nAfter")
  })
  test("several in a line, side by side, in a table and in a quote", () => {
    expect(apply(`${eq("a")}${eq("b", { name: "picture-02.png" })}`)).toBe("$a$ $b$")
    expect(apply(`| group | ${eq("\\mathbb{Z}_p")} |\n|---|---|`)).toBe("| group | $\\mathbb{Z}_p$ |\n|---|---|")
    expect(apply(`> ${eq("x", {})}`)).toBe("> $$\n> x\n> $$")
  })
  test("a choice by hand", () => {
    const [e] = run("see ![](./assets/a.png) here")
    expect(toMath("see ![](./assets/a.png) here", e, "n^2", false)).toEqual({ from: 4, to: 23, insert: "$n^2$" })
  })
  test("the site renders what is written", async () => {
    const renderer = (await config.markdown!.processor!.createRenderer({ syntaxHighlight: false } as never)) as { render(t: string): Promise<{ code: string }> }
    const text = apply(`Let ${eq("x_1 + x_2")}5 and ${eq("a^{*}", { name: "b.png" })}:\n\n${eq("\\sum_{i=0}^{n} i")}\n\n| h | ${eq("\\alpha")} |\n|---|---|`)
    const { code } = await renderer.render(text)
    expect(code.match(/<math[ >]/g)?.length).toBe(4)
    expect(code).not.toContain("$")
  })
})

describe("going back to the picture", () => {
  const original = `Let ${eq("x")} and ${eq("x", { name: "picture-02.png" })}.`
  const pieces = [{ id: "p1", markdown: original }, { id: "p2", markdown: eq("y", { name: "picture-03.png" }) }]
  const start = { text: `${original}\n\n${pieces[1].markdown}`, marks: [{ piece: "p1", at: 0 }, { piece: "p2", at: original.length + 2 }] }

  test("each recovered one is found again and can be restored", () => {
    let section = withRecovered(start)
    expect(section.text).toBe("Let $x$ and $x$.\n\n$$\ny\n$$")
    const found = recoveredIn(section, pieces)
    expect(found.map((f) => f.original.picture)).toEqual(["picture-01.png", "picture-02.png", "picture-03.png"])
    const edit = restoreEdit(found[1])
    expect(section.text.slice(0, edit.from) + edit.insert + section.text.slice(edit.to)).toBe(`Let $x$ and ${eq("x", { name: "picture-02.png" })}.\n\n$$\ny\n$$`)
  })
  test("the one already restored is not listed again", () => {
    const section = { ...withRecovered(start), text: `Let ${eq("x")} and $x$.\n\n$$\ny\n$$` }
    section.marks = [{ piece: "p1", at: 0 }, { piece: "p2", at: section.text.indexOf("$$") }]
    expect(recoveredIn(section, pieces).map((f) => f.original.picture)).toEqual(["picture-02.png", "picture-03.png"])
  })
})
