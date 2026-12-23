import { glob } from "astro/loaders"
import { defineCollection } from "astro:content"
import { z } from "astro/zod"
import { CATEGORY_KEYS } from "./lib/categories"
import { PROJECT_STATUS } from "./lib/project-status"
import { withLocalDrafts } from "./lib/local-drafts"
import { publishedOnly } from "./lib/published-only"

/*
  One folder per group (competition, platform, or your own notes):
    writeups/<group>/event.yaml          optional, shared info
    writeups/<group>/<slug>.md           a write-up without assets
    writeups/<group>/<slug>/index.md     a write-up with assets
  Anything starting with "_" is ignored. Unfinished ones go in drafts/, same layout.
*/
const BASE = "src/content/writeups"

const slugLike = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.+_-]*$/, "use lowercase letters, numbers and dashes")

const writeups = defineCollection({
  // drafts are left out here, not just hidden later: see publishedOnly
  loader: publishedOnly(
    withLocalDrafts(BASE, ["[^_]*/[^_]*.md", "[^_]*/[^_]*/index.md"]),
  ),
  schema: ({ image }) =>
    z
      .object({
        title: z.string(),
        category: z.enum(CATEGORY_KEYS),
        // when it was first written or published
        date: z.coerce.date().optional(),
        // when an older write-up was moved here; never counted as activity
        imported: z.coerce.date().optional(),
        solved: z.coerce.date().optional(),
        // when the text was originally written; shown only, never counted
        written: z.coerce.date().optional(),
        updated: z.coerce.date().optional(),
        also: z.array(z.enum(CATEGORY_KEYS)).optional(),
        tags: z.array(slugLike).optional(),
        description: z.string().optional(),
        difficulty: z.string().optional(),
        points: z.number().optional(),
        challengeAuthor: z.string().optional(),
        cover: image().optional(),
        coverAlt: z.string().optional(),
        // keeps activity counts stable if the file is ever renamed or moved
        uid: z.string().optional(),
        draft: z.boolean().optional(),
        // solved after the event was over. never counted as taking part in it
        archive: z.boolean().optional(),
      })
      // a draft has no publication date yet
      .refine((data) => data.date || data.imported || data.draft, {
        message: "needs `date`, or `imported` if the original date is unknown",
        path: ["date"],
      }),
})

const events = defineCollection({
  loader: withLocalDrafts(BASE, ["[^_]*/event.yaml"]),
  schema: z.object({
    name: z.string(),
    kind: z.enum(["competition", "platform"]).default("competition"),
    start: z.coerce.date().optional(),
    url: z.url().optional(),
    team: z.string().optional(),
    // challenge folder names, for events listed in a chosen order
    order: z.array(z.string()).optional(),
  }),
})

const projects = defineCollection({
  loader: glob({
    pattern: "**/[^_]*.md",
    base: "./src/content/projects",
  }),
  schema: ({ image }) =>
    z.object({
      name: z.string(),
      description: z.string(),
      // where the card leads. studio fills it from the demo or github address
      link: z.url().optional(),
      tags: z.array(z.string()).optional(),
      image: image().optional(),
      startDate: z.coerce.date().optional(),
      endDate: z.coerce.date().optional(),
      stack: z.array(z.string()).optional(),
      categories: z.array(z.string()).optional(),
      github: z.url().optional(),
      demo: z.url().optional(),
      status: z.enum(PROJECT_STATUS).optional(),
      team: z.boolean().optional(),
      role: z.string().optional(),
      contributions: z.string().optional(),
      featured: z.boolean().optional(),
      // file names beside the text. not shown until there is a project page
      gallery: z.array(z.string()).optional(),
    }),
})

export const collections = { writeups, events, projects }
