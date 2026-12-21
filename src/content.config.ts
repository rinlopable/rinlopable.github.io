import { glob } from "astro/loaders"
import { defineCollection } from "astro:content"
import { z } from "astro/zod"
import { CATEGORY_KEYS } from "./lib/categories"

/*
  One folder per group (competition, platform, or your own notes):
    writeups/<group>/event.yaml          optional, shared info
    writeups/<group>/<slug>.md           a write-up without assets
    writeups/<group>/<slug>/index.md     a write-up with assets
  Anything starting with "_" is ignored.
*/
const BASE = "./src/content/writeups"

const slugLike = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.+_-]*$/, "use lowercase letters, numbers and dashes")

const writeups = defineCollection({
  loader: glob({
    pattern: ["[^_]*/[^_]*.md", "[^_]*/[^_]*/index.md"],
    base: BASE,
  }),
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
      })
      .refine((data) => data.date || data.imported, {
        message: "needs `date`, or `imported` if the original date is unknown",
        path: ["date"],
      }),
})

const events = defineCollection({
  loader: glob({ pattern: "[^_]*/event.yaml", base: BASE }),
  schema: z.object({
    name: z.string(),
    kind: z.enum(["competition", "platform"]).default("competition"),
    start: z.coerce.date().optional(),
    url: z.url().optional(),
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
      link: z.url(),
      tags: z.array(z.string()).optional(),
      image: image().optional(),
      startDate: z.coerce.date().optional(),
      endDate: z.coerce.date().optional(),
    }),
})

export const collections = { writeups, events, projects }
