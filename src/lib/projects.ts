/* The projects the website shows, in the order it shows them, and their pictures. */
import content from "@/lib/site-content"
import type { ImageMetadata } from "astro"
import { getCollection, type CollectionEntry } from "astro:content"

export type Project = CollectionEntry<"projects">

const pictures = import.meta.glob<ImageMetadata>("/src/content/projects/**/*.{png,jpg,jpeg,gif,webp}", { eager: true, import: "default" })

export const projectHref = (project: Project) => `/projects/${project.id}/`

export async function getProjects() {
  // your own order first, then featured ones, then the newest
  const chosen = content.projects.order
  const at = (id: string) => (chosen.includes(id) ? chosen.indexOf(id) : chosen.length)
  return (await getCollection("projects")).sort(
    (a, b) =>
      at(a.id) - at(b.id) ||
      Number(b.data.featured ?? false) - Number(a.data.featured ?? false) ||
      (b.data.startDate?.getTime() ?? 0) - (a.data.startDate?.getTime() ?? 0),
  )
}

/** the gallery of a project, as pictures that are really beside its text */
export const galleryOf = (project: Project) =>
  (project.data.gallery ?? []).flatMap((name) => {
    const found = pictures[`/src/content/projects/${project.id}/${name}`]
    return found ? [found] : []
  })

/** where the cover of a project is on disk, for the social card */
export const coverFile = (project: Project) =>
  Object.entries(pictures).find(([, picture]) => picture.src === project.data.image?.src)?.[0]
