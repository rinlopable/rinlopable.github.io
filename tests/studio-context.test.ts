/* What the editor knows about the spot the cursor is in, and the small edits it offers there. */
import { describe, expect, test } from "bun:test"
// @ts-ignore plain browser module
import { contextAt, setAlt, setCaption, setLanguage, tableCell, tableEdit } from "../studio/app/context.js"

type Change = { from: number; to: number; insert: string }
const apply = (text: string, changes: Change | Change[]) =>
  [changes].flat().sort((a, b) => b.from - a.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text)
/** `|^` marks the cursor */
const at = (marked: string) => {
  const pos = marked.indexOf("^^")
  return { text: marked.replace("^^", ""), pos }
}
const found = (marked: string) => {
  const { text, pos } = at(marked)
  return { text, pos, context: contextAt(text, pos) }
}

describe("pictures", () => {
  test("alt text changes alone, the address and everything else stay", () => {
    const { text, context } = found('before  \n\n![old^^](./assets/a-1.png "t")\n\n\tafter\n')
    expect(context.kind).toBe("image")
    expect(context.alt).toBe("old")
    expect(apply(text, setAlt(context, "a [login] page"))).toBe('before  \n\n![a \\[login\\] page](./assets/a-1.png "t")\n\n\tafter\n')
  })

  test("a caption is added, changed and taken away", () => {
    const start = found("![x](./assets/a.png)^^\n\ntext\n")
    const added = apply(start.text, setCaption(start.text, start.context, "the form"))
    expect(added).toBe("![x](./assets/a.png)\n\n*the form*\n\ntext\n")
    const changed = contextAt(added, 3)
    expect(changed.caption.text).toBe("the form")
    expect(apply(added, setCaption(added, changed, "new"))).toBe("![x](./assets/a.png)\n\n*new*\n\ntext\n")
    expect(apply(added, setCaption(added, changed, ""))).toBe(start.text)
  })

  test("italic text that is not a caption is left alone", () => {
    const { context } = found("![x](a.png)^^\n\n*one* and *two*\n")
    expect(context.caption).toBeNull()
  })
})

describe("code", () => {
  test("the language is set without touching the code or the filename", () => {
    const { text, context } = found('```title="a.py"\n\tx = 1^^\n```\n')
    expect(context).toMatchObject({ kind: "code", lang: "" })
    expect(apply(text, setLanguage(context, "python"))).toBe('```python title="a.py"\n\tx = 1\n```\n')
  })

  test("an existing language is replaced, also with longer fences", () => {
    const { text, context } = found("````py\n```\nx^^\n```\n````\n")
    expect(context.lang).toBe("py")
    expect(apply(text, setLanguage(context, "bash"))).toBe("````bash\n```\nx\n```\n````\n")
  })

  test("a picture or table written inside code is only code", () => {
    expect(found("```\n![a](b.png)^^\n```\n").context.kind).toBe("code")
    expect(found("```\n| a |\n| - |^^\n```\n").context.kind).toBe("code")
  })
})

describe("tables", () => {
  const TABLE = "| a | b \\| c |\n|:--|--:|\n| 1 | 2 |\n"

  test("a new column goes after the one you are in, other cells keep their spacing", () => {
    const { text, context } = found("| a | b \\| c |\n|:--|--:|\n| 1^^ | 2 |\n")
    expect(context).toMatchObject({ kind: "table", row: 2, column: 0 })
    expect(apply(text, tableEdit(text, context, "column"))).toBe("| a |  | b \\| c |\n|:--| --- |--:|\n| 1 |  | 2 |\n")
  })

  test("a column is removed from every row", () => {
    const { text, context } = found(TABLE.replace("2", "2^^"))
    expect(apply(text, tableEdit(text, context, "no-column"))).toBe("| a |\n|:--|\n| 1 |\n")
  })

  test("a row is added under this one, and never between the head and its rule", () => {
    const head = found("| a^^ | b |\n| - | - |\n| 1 | 2 |\n")
    expect(apply(head.text, tableEdit(head.text, head.context, "row"))).toBe("| a | b |\n| - | - |\n|  |  |\n| 1 | 2 |\n")
  })

  test("the head cannot be removed as a row", () => {
    const head = found("| a^^ | b |\n| - | - |\n| 1 | 2 |\n")
    expect(tableEdit(head.text, head.context, "no-row")).toBeNull()
  })

  test("tab goes to the next cell, and makes a row after the last", () => {
    const first = found("| a^^ | b |\n| - | - |\n| 1 | 2 |\n")
    const next = tableCell(first.text, first.pos, false)
    expect(first.text.slice(next.anchor, next.head)).toBe("b")
    const last = found("| a | b |\n| - | - |\n| 1 | 2^^ |\n")
    const grown = tableCell(last.text, last.pos, false)
    expect(apply(last.text, grown.changes)).toBe("| a | b |\n| - | - |\n| 1 | 2 |\n|  |  |\n")
    expect(tableCell("plain", 2, false)).toBeNull()
  })
})

describe("maths", () => {
  test("inline and on its own lines", () => {
    expect(found("so $a^^^2$ holds").context).toMatchObject({ kind: "math", tex: "a^2", display: false })
    expect(found("$$\nc_i = p_i^^\n$$\n").context).toMatchObject({ kind: "math", tex: "c_i = p_i", display: true })
  })

  test("money and plain text are not maths", () => {
    expect(found("it was $5 and ^^$6 later").context).toBeNull()
    expect(found("just^^ words").context).toBeNull()
    expect(found("a `$x^^$` in code").context).toBeNull()
  })
})
