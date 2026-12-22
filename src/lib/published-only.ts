import type { Loader } from "astro/loaders"

/*
  Filtering drafts while rendering is too late: Astro bundles every picture of
  every entry it has loaded, so a draft's screenshots would still be deployed.
  Outside `astro dev` (the only time there is a watcher) drafts never get
  loaded into the content store at all.
*/
export function publishedOnly(loader: Loader): Loader {
  const isDraft = (data: unknown) => (data as { draft?: unknown }).draft === true

  return {
    ...loader,
    load: (context) => {
      if (context.watcher) return loader.load(context)

      const { store } = context
      // anything cached by an earlier run
      for (const [id, entry] of store.entries()) {
        if (isDraft(entry.data)) store.delete(id)
      }
      return loader.load({
        ...context,
        store: {
          ...store,
          set: (entry) => {
            if (!isDraft(entry.data)) return store.set(entry)
            store.delete(entry.id)
            return false
          },
        },
      })
    },
  }
}
