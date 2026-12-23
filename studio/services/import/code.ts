/** where code is, so that nothing inside it is read or touched */
export function codeIn(text: string) {
  const spans: [number, number][] = []
  let fence: { mark: string; from: number } | undefined
  let at = 0
  for (const line of text.split("\n")) {
    const mark = line.match(/^ {0,3}(?:(?:>|[-*+]|\d+[.)])[ \t]+)*[ \t]*(`{3,}|~{3,})/)?.[1]
    if (!fence && mark) fence = { mark, from: at }
    else if (fence && mark && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && line.trim().endsWith(mark)) {
      spans.push([fence.from, at + line.length])
      fence = undefined
    }
    at += line.length + 1
  }
  if (fence) spans.push([fence.from, text.length])
  const inside = (i: number) => spans.some(([a, b]) => i >= a && i < b)
  for (const m of text.matchAll(/(?<![`\\])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g)) if (!inside(m.index)) spans.push([m.index, m.index + m[0].length])
  return inside
}
