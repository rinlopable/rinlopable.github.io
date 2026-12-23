import { describe, expect, test } from "bun:test"
import { pageHref } from "../src/lib/site-schema"

describe("links to pages of this site", () => {
  test("end in a slash, the address the host serves", () => {
    for (const [from, to] of [
      ["/writeups", "/writeups/"],
      ["/writeups/demo-ctf/paper-boat", "/writeups/demo-ctf/paper-boat/"],
      ["/writeups?category=web", "/writeups/?category=web"],
      ["/writeups#top", "/writeups/#top"],
      ["/tags/node.js", "/tags/node.js/"],
    ]) expect(pageHref(from)).toBe(to)
  })

  test("leaves files, other sites, anchors and finished addresses as they are", () => {
    for (const href of ["/", "/writeups/", "/?x=1", "/rss.xml", "/og/default.png", "/robots.txt", "#content", "?category=web", "https://github.com/someone", "//cdn.example.com/a", "mailto:someone@example.com"])
      expect(pageHref(href)).toBe(href)
  })
})
