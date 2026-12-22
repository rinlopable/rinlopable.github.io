import { describe, expect, test } from "bun:test"
import sharp from "sharp"
import { catSvg, fitTitle, renderOg } from "../src/lib/og"

const EVENT = "National Cyber Security Competition for University Students 2026 – Final Round"

describe("social preview images", () => {
  test("are 1200x630 PNGs", async () => {
    const png = await renderOg({ kind: "post", title: "A Sample Title", category: "crypto", event: EVENT }, "example.test")
    const { format, width, height } = await sharp(png).metadata()
    expect({ format, width, height }).toEqual({ format: "png", width: 1200, height: 630 })
  })

  test("shrink a long title instead of cutting it", async () => {
    const short = await fitTitle("A Sample Title", EVENT)
    const long = await fitTitle("Yet Another Broken RSA: Recovering Primes From a Very Leaky Oracle", EVENT)
    expect(short).toMatchObject({ lines: 1, cut: false })
    expect(long.size).toBeLessThan(short.size)
    expect(long.cut).toBe(false)
  })

  test("draw the site's cat without the heart and the closed eyes", () => {
    const cat = catSvg()
    expect(cat).toContain("cat-eyes")
    expect(cat).not.toContain('class="cat-heart"')
    expect(cat).not.toContain('class="cat-happy-eyes"')
  })
})
