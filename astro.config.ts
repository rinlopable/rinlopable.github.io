import { defineConfig } from "astro/config"
import sitemap from "@astrojs/sitemap"
import { satteri } from "@astrojs/markdown-satteri"
import {
  blockExpressiveCode,
  inlineExpressiveCode,
} from "./src/lib/expressive-code"
import { temmlMath } from "./src/lib/math"
import { calloutDirective } from "./src/lib/callout"
import { literalDirectives } from "./src/lib/literal-directives"
import { spoilerDirective } from "./src/lib/spoiler"
import { externalLinks } from "./src/lib/external-links"
import { headingAnchors } from "./src/lib/heading-anchors"
import { inSitemap } from "./src/lib/sitemap-filter"

export default defineConfig({
  site: "https://rinlopable.github.io",
  compressHTML: true,
  redirects: { "/blog": "/writeups/" },
  prefetch: { prefetchAll: true },
  integrations: [
    sitemap({
      filter: (page) => inSitemap(page, new URL("./dist/", import.meta.url)),
    }),
  ],
  markdown: {
    syntaxHighlight: false,
    processor: satteri({
      features: { directive: true, math: true },
      mdastPlugins: [
        calloutDirective,
        spoilerDirective,
        literalDirectives,
        inlineExpressiveCode,
        temmlMath,
      ],
      hastPlugins: [
        externalLinks,
        blockExpressiveCode,
        headingAnchors,
      ],
    }),
  },
})
