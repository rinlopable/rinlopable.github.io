import type { Loader } from "astro/loaders"
import { glob } from "astro/loaders"
import { slug } from "github-slugger"

/*
  Unfinished write-ups live in drafts/, which git ignores, laid out like
  src/content/writeups/. Only `astro dev` (the one time there is a watcher) reads
  that folder; a production build does not even look there.
*/
const DRAFTS = "drafts"

export function withLocalDrafts(base: string, patterns: string[]): Loader {
  const at = (root: string) => patterns.map((pattern) => `${root}/${pattern}`)
  // the same ids from either folder, matching Astro's own
  const generateId = ({ entry }: { entry: string }) =>
    entry
      .replace(entry.startsWith(`${DRAFTS}/`) ? `${DRAFTS}/` : `${base}/`, "")
      .replace(/\.[^./]+$/, "")
      .split("/")
      .map((part) => slug(part))
      .join("/")
      .replace(/\/index$/, "")
  const loaderFor = (roots: string[]) => glob({ base: ".", pattern: roots.flatMap(at), generateId })

  return {
    name: "local-drafts",
    load: (context) => {
      if (!context.watcher) return loaderFor([base]).load(context)
      const { store } = context
      return loaderFor([base, DRAFTS]).load({
        ...context,
        store: {
          ...store,
          // whatever is in drafts/ is a draft, even if the line was removed
          set: (entry) =>
            store.set(
              entry.filePath?.startsWith(`${DRAFTS}/`) && "category" in entry.data
                ? { ...entry, data: { ...entry.data, draft: true } }
                : entry,
            ),
        },
      })
    },
  }
}
