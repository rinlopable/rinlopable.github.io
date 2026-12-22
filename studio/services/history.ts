/*
  Earlier versions of a write-up, from the snapshots studio already keeps in
  .studio/history. Nothing here deletes one.
*/
import { join } from "node:path"
import { createStore, Conflict, sha256, writeAtomic } from "../server/store"
import { Invalid } from "./backup"
import { joinDocument, patchFrontmatter, readHead, splitDocument } from "./frontmatter"
import { find, PUBLISHED, WORKING } from "./writeups"

/** every place one article's text has lived */
export const places = (id: string) => [
  `drafts/${id}/index.md`,
  `drafts/${id}.md`,
  `${WORKING}/${id}/index.md`,
  `${PUBLISHED}/${id}/index.md`,
  `${PUBLISHED}/${id}.md`,
]

const NAME = /^(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-[0-9a-f]{12}(?:\.(\w+))?$/

export function listVersions(root: string, id: string) {
  const store = createStore(root)
  find(root, id)
  return places(id)
    .flatMap((path, place) =>
      store.snapshots(path).flatMap((name) => {
        const m = name.match(NAME)
        if (!m) return []
        const text = store.readSnapshot(path, name).toString("utf8")
        return [{
          version: `${place}/${name}`,
          at: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`,
          kind: m[6] ?? "autosave",
          where: path.startsWith(`${WORKING}/`) ? "working copy" : path.startsWith("drafts/") ? "draft" : "published file",
          words: text.split(/\s+/).filter(Boolean).length,
        }]
      }),
    )
    .sort((a, b) => b.at.localeCompare(a.at))
}

function parse(text: string) {
  const parts = splitDocument(text)
  const head = readHead(parts.head)
  const meta = Object.fromEntries(
    Object.entries(head).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v]),
  )
  return { meta, body: parts.body.replaceAll("\r\n", "\n") }
}

function textOf(root: string, id: string, version: string) {
  const [place, name] = version.split("/")
  const path = places(id)[Number(place)]
  if (!path || !name) throw new Invalid("no such version")
  return createStore(root).readSnapshot(path, name).toString("utf8")
}

export function readVersion(root: string, id: string, version: string) {
  const doc = find(root, id)
  return { ...parse(textOf(root, id, version)), current: parse(createStore(root).read(doc.current).toString("utf8")) }
}

export function saveVersion(root: string, id: string, now: Date) {
  createStore(root).snapshot(find(root, id).current, now, "manual")
}

export function restoreVersion(root: string, id: string, input: { version: string; hash: string }, now: Date) {
  const doc = find(root, id)
  const store = createStore(root)
  if (store.hash(doc.current) !== input.hash) throw new Conflict("this write-up changed somewhere else. nothing was restored")
  let next = textOf(root, id, input.version)
  // what is there now stays in the history, so a restore can itself be undone
  store.snapshot(doc.current, now, "restore")

  const parts = splitDocument(next)
  const old = readHead(parts.head)
  const present = parse(store.read(doc.current).toString("utf8")).meta
  next = joinDocument({
    ...parts,
    head: patchFrontmatter(parts.head, {
      // who it is and when it was first published are facts, not text to roll back
      ...(old.uid === undefined && present.uid !== undefined && { uid: present.uid }),
      ...(old.date === undefined && present.date !== undefined && { date: present.date }),
      ...(doc.target.startsWith("drafts/") && !doc.target.startsWith(`${WORKING}/`) && { draft: true }),
    }),
  })
  if (doc.target === doc.current) store.write(doc.target, next, { expect: input.hash })
  else {
    store.write(doc.target, next, { expect: null })
    writeAtomic(join(root, WORKING, id, "base.txt"), input.hash)
  }
  return { hash: sha256(next) }
}
