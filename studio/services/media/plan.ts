/*
  Changing images and the words that point at them, as one step.

  Every change is worked out first and shown; saving works it out again and stops
  when any file is not what you looked at. Before the first write there is a backup,
  a version of every file it touches, and a journal, so it is whole or not at all.

  A published article and its images are never changed here. The change goes into its
  working copy, and becomes public only when you apply that. The one exception is
  taking away a file in the public folder that nothing uses.
*/
import { existsSync, readFileSync } from "node:fs"
import { basename, dirname, extname, join } from "node:path"
import { Conflict, createStore, setAside, sha256, writeAtomic } from "../../server/store"
import { createBackup, Invalid, pendingRecovery, requireIgnored, resolveBackupDir } from "../backup"
import { filesIn, MAX_IMAGE, WORKING } from "../writeups"
import { type Changes, createJournal, type Op as JournalOp, requireQuiet } from "../journal"
import { type Hold, suggestName } from "./hold"
import { HIDDEN, telling } from "./image"
import { type Doc, homeOf, type Library, type MediaFile, ownerOf, readLibrary, type Text } from "./library"
import { type Change, renamed, rewrite } from "./refs"

export type Op =
  /** new pictures next to a write-up. `use` takes the one that is already there */
  | { type: "add"; doc: string; items: { key: string; name: string; use?: "same" | "again" }[] }
  | { type: "rename"; path: string; name: string }
  | { type: "replace"; items: { path: string; key: string }[] }
  | { type: "remove"; paths: string[]; sure?: boolean }
  /** several copies next to one write-up become one */
  | { type: "merge"; keep: string; drop: string[] }
  | { type: "alt"; doc: string; edits: { n: number; alt: string; was: string }[] }
  /** a reference that leads nowhere gets a picture */
  | { type: "point"; doc: string; n: number; was: string; to: string }
  | { type: "undo"; id: string }

export type Preview = {
  errors: string[]
  warnings: string[]
  infos: string[]
  /** what happens to pictures, in words */
  pictures: string[]
  /** what changes in the text, reference by reference */
  words: { doc: string; title: string; line?: number; before: string; after: string }[]
  /** for new pictures: what each one becomes, or what is in the way */
  items: { name: string; ref?: string; path?: string; state: "new" | "same" | "taken" | "wrong"; same?: string; free?: string; why?: string }[]
  files: { path: string; change: "add" | "change" | "remove"; public: boolean }[]
}
type Past = { id: string; at: string; what: string; before: Record<string, string>; after: Record<string, string | null>; undone?: true }

const LOG = ".studio/media/log.json"
function readLog(root: string): Past[] {
  try {
    const log: unknown = existsSync(join(root, LOG)) ? JSON.parse(readFileSync(join(root, LOG), "utf8")) : []
    return Array.isArray(log) ? (log as Past[]) : []
  } catch {
    return []
  }
}
const text = (value: unknown, max = 500) => {
  if (typeof value !== "string" || value.length > max) throw new Invalid("something is missing in that request")
  return value
}
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const kb = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`)
const lower = (s: string) => s.toLowerCase()

export function planMedia(root: string, op: Op, hold: Hold) {
  const lib = readLibrary(root)
  const store = createStore(root)
  const changes: Changes = new Map()
  const words = new Map<Text, Map<number, Change>>()
  const out: Preview = { errors: [], warnings: [], infos: [], pictures: [], words: [], items: [], files: [] }
  let what = ""
  /** the pictures it leaves behind, for the page to go to */
  const done: string[] = []

  const docOf = (id: string) => {
    const doc = lib.docs.find((d) => d.id === text(id))
    if (!doc) throw new Invalid("that write-up is not there any more")
    return doc
  }
  const fileOf = (path: string) => {
    const file = lib.files.find((f) => f.path === text(path))
    if (!file) throw new Invalid("that image is not there any more")
    return file
  }
  const textOf = (doc: Doc) => {
    const t = lib.texts.find((x) => x.doc === doc && x.path === doc.current)
    if (!t) throw new Invalid(`studio cannot read “${doc.title}”. open it in your editor`)
    return t
  }
  /** the folder where new pictures of a write-up go */
  const shelf = (doc: Doc) => (doc.inPlace ? doc.folder ?? `drafts/${doc.id}` : `${WORKING}/${doc.id}`)
  /** a published article gets a working copy before anything about it changes */
  const working = (doc: Doc) => {
    if (doc.inPlace || doc.working || changes.has(`${WORKING}/${doc.id}/index.md`)) return
    changes.set(`${WORKING}/${doc.id}/index.md`, Buffer.from(textOf(doc).raw))
    changes.set(`${WORKING}/${doc.id}/base.txt`, Buffer.from(store.hash(doc.path)!))
    out.infos.push(`“${doc.title}” is published. this goes into its working copy, and is public only after you apply that`)
  }
  const say = (t: Text, n: number, change: Change) => {
    const mine = words.get(t) ?? new Map<number, Change>()
    mine.set(n, { ...mine.get(n), ...change })
    words.set(t, mine)
    working(t.doc)
  }
  /** what is written there now, without the <> some addresses need */
  const written = (t: Text, n: number) => {
    const use = t.uses[n]
    return use.at ? t.raw.slice(...use.at).replace(/^<|>$/g, "") : use.target
  }
  /** the texts you can change that use a picture. what is live stays as it is until you apply */
  const usesOf = (path: string) => lib.texts.filter((t) => t.path === t.doc.current).flatMap((t) => t.uses.filter((u) => u.found && u.path === path).map((u) => [t, u] as const))

  /** every name a new file next to this one could hide or be hidden by */
  const namesNear = (path: string) => {
    const home = homeOf(path)
    const owner = ownerOf(lib.docs, path)
    const inside = dirname(path).slice(home.length)
    const homes = owner && !owner.inPlace ? [`${WORKING}/${owner.id}`, owner.folder].filter((h): h is string => h !== null) : [home]
    return new Set(homes.flatMap((h) => filesIn(root, `${h}${inside}`).map((p) => lower(basename(p)))))
  }
  const free = (names: Set<string>, stem: string, ext: string) => {
    let name = `${stem}.${ext}`
    for (let n = 2; names.has(lower(name)); n++) name = `${stem}-${n}.${ext}`
    return name
  }
  const stemOf = (name: string, ext: string) => {
    const stem = text(name, 200).trim().replace(new RegExp(`\\.(${ext}|png|jpe?g|gif|webp)$`, "i"), "")
    if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(stem) || /\.$/.test(stem)) throw new Invalid(`use lowercase letters, numbers and dashes, like “${suggestName(stem) || "login-page"}”`)
    return stem
  }

  /** the picture at `path` becomes `bytes` under `name`, and every text follows */
  function put(file: MediaFile, name: string, bytes: Buffer) {
    const owner = ownerOf(lib.docs, file.path)
    if (file.public && !owner) throw new Invalid(`studio cannot tell which write-up ${file.path} belongs to`)
    const to = file.public
      ? `${WORKING}/${owner!.id}/${dirname(file.path).slice(homeOf(file.path).length + 1)}/${name}`
      : `${dirname(file.path)}/${name}`
    const uses = usesOf(file.path)
    if (name !== file.name) {
      if (file.public && uses.some(([t]) => t.doc !== owner)) throw new Invalid(`another write-up uses ${file.name} too. give that one its own copy first`)
      if (file.public && !uses.length) throw new Invalid("nothing you can change uses this image, so a new name would do nothing")
      for (const [t, u] of uses) say(t, u.n, { target: renamed(written(t, u.n), name) })
      for (const m of file.maybe) out.warnings.push(`${file.name} is also named in ${m.path}, line ${m.line}, but not as a picture. studio leaves that alone, so look at it yourself`)
    }
    if (file.public) working(owner!)
    else if (to !== file.path) changes.set(file.path, null)
    if (store.hash(to) !== sha256(bytes)) changes.set(to, bytes)
    done.push(to)
    return to
  }

  switch (op.type) {
    case "add": {
      const doc = docOf(op.doc)
      if (!Array.isArray(op.items) || !op.items.length || op.items.length > 50) throw new Invalid("choose some pictures first")
      const folder = shelf(doc)
      const near = lib.files.filter((f) => ownerOf([doc], f.path))
      const names = namesNear(`${folder}/assets/x.png`)
      const keys = new Map<string, string>()
      // a draft that is one file gets a folder, so its pictures are its own
      if (doc.inPlace && !doc.folder && textOf(doc).uses.some((u) => u.found)) throw new Invalid("this write-up is a single file that already uses images next to it. give it its own folder first")
      for (const item of op.items) {
        const { bytes, look } = hold.get(text(item.key))
        const same = near.find((f) => f.hash === item.key) ?? (keys.has(item.key) ? { name: keys.get(item.key)!, ref: `./assets/${keys.get(item.key)}`, path: "" } : undefined)
        if (same && item.use !== "again") {
          out.items.push({ name: same.name, ref: same.ref, path: same.path, state: "same", same: same.name })
          if (item.use !== "same") out.errors.push(`${same.name} is the same picture. use that one, or add it once more`)
          continue
        }
        let stem = ""
        try {
          stem = stemOf(item.name, look.format)
        } catch (error) {
          out.items.push({ name: item.name, state: "wrong", why: (error as Error).message })
          out.errors.push((error as Error).message)
          continue
        }
        const name = `${stem}.${look.format}`
        if (names.has(lower(name))) {
          out.items.push({ name, state: "taken", free: free(names, stem, look.format) })
          out.errors.push(`there is another picture called ${name}. ${free(names, stem, look.format)} is free`)
          continue
        }
        const twin = lib.files.find((f) => f.hash === item.key && f.owner?.id !== doc.id)
        if (twin?.owner) out.infos.push(`the same picture is next to “${twin.owner.title}” as ${twin.name}. each write-up keeps its own copy`)
        if (bytes.length > MAX_IMAGE) out.errors.push(`${name} is over 10 MB. make it smaller first`)
        names.add(lower(name))
        keys.set(item.key, name)
        changes.set(`${folder}/assets/${name}`, bytes)
        done.push(`${folder}/assets/${name}`)
        out.items.push({ name, ref: `./assets/${name}`, path: `${folder}/assets/${name}`, state: "new" })
        out.pictures.push(`${name} is new next to “${doc.title}”`)
        const tells = telling(look.hidden)
        if (tells.length) out.warnings.push(`${name} carries ${tells.map((h) => HIDDEN[h]).join(", ")}`)
      }
      if (changes.size) {
        if (doc.inPlace && !doc.folder) {
          changes.set(`drafts/${doc.id}/index.md`, Buffer.from(textOf(doc).raw))
          changes.set(doc.path, null)
          out.infos.push("this write-up gets its own folder, so its pictures are its own")
        }
        working(doc)
      }
      what = `added ${count(out.pictures.length, "image")} to “${doc.title}”`
      break
    }
    case "rename": {
      const file = fileOf(op.path)
      const ext = extname(file.name).slice(1)
      const name = `${stemOf(op.name, ext)}.${ext}`
      what = `renamed ${file.name} to ${name}`
      if (name === file.name) break
      if (lower(name) === lower(file.name)) throw new Invalid("only the capitals would change, and windows cannot tell those names apart. choose another one")
      const names = namesNear(file.path)
      if (names.has(lower(name))) throw new Invalid(`there is another picture called ${name}. ${free(names, name.slice(0, -ext.length - 1), ext)} is free`)
      put(file, name, store.read(file.path))
      out.pictures.push(`${file.name}  →  ${name}`)
      if (!file.uses.length) out.infos.push("no text uses it, so only the file changes")
      break
    }
    case "replace": {
      if (!Array.isArray(op.items) || !op.items.length || op.items.length > 200) throw new Invalid("choose some pictures first")
      const swapped = new Set<string>()
      let secrets = 0
      for (const { path, key } of op.items) {
        const file = fileOf(path)
        if (swapped.has(path)) throw new Invalid("the same image is in there twice")
        swapped.add(path)
        const { bytes, look, redacted } = hold.get(text(key))
        if (key === file.hash) continue
        if (bytes.length > MAX_IMAGE) out.errors.push(`${file.name} would be over 10 MB. make it smaller first`)
        const ext = extname(file.name).slice(1)
        const fits = lower(ext) === look.format || (look.format === "jpg" && lower(ext) === "jpeg")
        const stem = file.name.slice(0, -ext.length - 1)
        const name = fits ? file.name : free(namesNear(path), stem, look.format)
        put(file, name, bytes)
        out.pictures.push(`${file.name}${name === file.name ? " gets new contents" : `  →  ${name}`} · ${kb(file.size)} → ${kb(bytes.length)}`)
        const tells = telling(look.hidden)
        if (tells.length) out.warnings.push(`the new ${name} carries ${tells.map((h) => HIDDEN[h]).join(", ")}`)
        // redacting something in one copy while another one still shows it
        for (const other of file.copies) if (!op.items.some((i) => i.path === other)) out.warnings.push(`${other} is still the old picture`)
        if (file.seen === "now") out.warnings.push(`the ${file.public ? "picture that is public now" : "public version of this picture"} stays in git history, and maybe in caches and copies others made`)
        else if (file.seen && redacted) out.warnings.push(`${file.name} may have been public before. if it was, the old one is still in git history`)
        if (redacted) secrets++
        const others = new Set(file.uses.filter((u) => u.id !== file.owner?.id).map((u) => u.title))
        if (others.size) out.warnings.push(`it changes in ${[...others].map((t) => `“${t}”`).join(", ")} too`)
      }
      if (secrets) out.warnings.push("the old picture, without the black, also stays in studio's own history and in your backups on this computer. if it shows a password, key or token, change that: redacting only hides it from now on")
      else if (out.pictures.length) out.infos.push("the old picture stays in studio's own history and in the backup on this computer. neither is ever public")
      what = op.items.length === 1 ? `replaced ${fileOf(op.items[0].path).name}` : `replaced ${count(op.items.length, "image")}`
      break
    }
    case "remove": {
      if (!Array.isArray(op.paths) || !op.paths.length) throw new Invalid("choose some pictures first")
      const files = [...new Set(op.paths)].map(fileOf)
      for (const file of files) {
        if (file.uses.length) {
          const by = [...new Set(file.uses.map((u) => `“${u.title}”${u.line ? `, line ${u.line}` : ""}${u.live ? " (the public article)" : ""}`))]
          out.errors.push(`${file.name} is used in ${by.join(" and ")}. take it out of the text first`)
          continue
        }
        if (file.maybe.length) {
          const at = file.maybe.map((m) => `${m.path}, line ${m.line}`).join("; ")
          ;(op.sure === true ? out.warnings : out.errors).push(`${file.name} may be used after all: ${at}. ${op.sure === true ? "you said you looked" : "look there first, then say that it is not used"}`)
        }
        const old = lib.texts.filter((t) => ownerOf([t.doc], file.path)).some((t) => store.snapshots(t.path).some((v) => store.readSnapshot(t.path, v).includes(`assets/${file.name}`)))
        if (old) out.infos.push(`an earlier version of the text used ${file.name}. going back to it later would need this picture again`)
        if (file.public) out.warnings.push(`${file.path} is in the public folder. it leaves the website's repository with your next commit, but stays in git history`)
        changes.set(file.path, null)
        out.pictures.push(`${file.owner ? `${file.owner.title} · ` : ""}${file.name} goes away`)
      }
      what = files.length === 1 ? `deleted ${files[0].name}` : `deleted ${count(files.length, "image")}`
      break
    }
    case "merge": {
      const keep = fileOf(op.keep)
      const drop = [...new Set(op.drop)].map(fileOf)
      if (!drop.length || drop.some((f) => f.path === keep.path)) throw new Invalid("choose which copy stays")
      for (const file of drop) {
        if (file.hash !== keep.hash) throw new Invalid(`${file.name} is not the same picture`)
        if (homeOf(file.path) !== homeOf(keep.path)) throw new Invalid("every write-up needs its own copy: they are published apart")
        if (file.public) throw new Invalid("these are public. change the text first, and apply it")
        for (const [t, u] of usesOf(file.path)) say(t, u.n, { target: renamed(written(t, u.n), keep.name) })
        for (const m of file.maybe) out.errors.push(`${file.name} is also named in ${m.path}, line ${m.line}. look there first`)
        changes.set(file.path, null)
        out.pictures.push(`${file.name} goes away, ${keep.name} is used instead`)
      }
      done.push(keep.path)
      what = `kept one of ${count(drop.length + 1, "copy").replace("copys", "copies")} of ${keep.name}`
      break
    }
    case "alt": {
      const doc = docOf(op.doc)
      const t = textOf(doc)
      if (!Array.isArray(op.edits) || !op.edits.length) throw new Invalid("nothing to change")
      for (const { n, alt, was } of op.edits) {
        const use = t.uses[n]
        if (!use || use.alt === undefined || use.alt !== text(was, 2000)) throw new Conflict("the text changed since you opened this. look at it again")
        if (text(alt, 1000) !== was) say(t, n, { alt })
      }
      what = `changed alt text in “${doc.title}”`
      break
    }
    case "point": {
      const doc = docOf(op.doc)
      const t = textOf(doc)
      const use = t.uses[op.n]
      if (!use || use.found || use.target !== text(op.was, 2000)) throw new Conflict("the text changed since you opened this. look at it again")
      const file = fileOf(op.to)
      if (!ownerOf([doc], file.path)) throw new Invalid("that picture is next to another write-up. add a copy of it here first")
      say(t, op.n, { target: file.ref })
      what = `fixed a broken image in “${doc.title}”`
      break
    }
    case "undo": {
      const past = readLog(root).find((p) => p.id === text(op.id) && !p.undone)
      if (!past) throw new Invalid("that change cannot be undone any more")
      for (const [path, after] of Object.entries(past.after)) {
        if (store.hash(path) !== after) throw new Invalid(`${path} changed after that, so it cannot be undone as a whole. a backup from before is still there`)
        const version = past.before[path]
        changes.set(path, version === "" ? null : store.readSnapshot(path, version))
        if (IMAGES.test(path)) out.pictures.push(`${basename(path)} ${after === null ? "comes back" : version === "" ? "goes away again" : "is the earlier picture again"}`)
      }
      what = `undid: ${past.what}`
      break
    }
    default:
      throw new Invalid("studio does not know how to do that")
  }

  for (const [t, edits] of words) {
    const target = t.doc.inPlace ? t.path : `${WORKING}/${t.doc.id}/index.md`
    for (const [n, change] of edits) {
      const use = t.uses[n]
      const line = { doc: t.doc.id, title: t.doc.title, line: use.line }
      if (change.target !== undefined) out.words.push({ ...line, before: written(t, n), after: change.target })
      if (change.alt !== undefined) out.words.push({ ...line, before: use.alt || "no alt text", after: change.alt.trim() || "no alt text" })
    }
    let next: string
    try {
      next = rewrite(t.raw, edits)
    } catch (error) {
      throw new Invalid(`${t.doc.title}: ${(error as Error).message}`)
    }
    changes.set(target, Buffer.from(next))
  }

  const files = [...changes].flatMap(([path, content]) => {
    const [before, after] = [store.hash(path), content === null ? null : sha256(content)]
    return before === after ? [] : [{ path, before, after }]
  })
  out.files = files.map(({ path, before, after }) => ({ path, change: before === null ? "add" as const : after === null ? "remove" as const : "change" as const, public: path.startsWith("src/") }))
  out.errors = [...new Set(out.errors)]
  out.warnings = [...new Set(out.warnings)]
  out.infos = [...new Set(out.infos)]
  const token = sha256(JSON.stringify([op, files, out]))
  return { preview: out, token, files: files as JournalOp[], changes, what, done, empty: !files.length }
}
const IMAGES = /\.(png|jpe?g|gif|webp|svg|avif)$/i

const journalOf = (root: string) => createJournal<{ what: string }>(root, "media")
export const pendingMedia = (root: string) => journalOf(root).pending()

type Save = { root: string; backupDir: string; op: Op; token: string; hold: Hold; now: Date; onWrite?: (path: string) => void }

type Saved = { items: Preview["items"]; done: string[]; what?: string; undo?: string }

export function saveMedia({ root, backupDir, op, token, hold, now, onWrite }: Save): Saved {
  const journals = journalOf(root)
  if (journals.pending()) throw new Conflict("an earlier change was interrupted. finish it or undo it first")
  requireQuiet(root, "media")
  if (pendingRecovery(root)) throw new Conflict("a restore was interrupted. finish or undo that first, on the dashboard")
  const work = planMedia(root, op, hold)
  if (work.token !== token) throw new Conflict("something changed since you looked at this. look at it again")
  if (work.preview.errors.length) throw new Invalid(work.preview.errors.join("; "))
  if (work.empty) return { items: work.preview.items, done: work.done }
  requireIgnored(root, [".studio/", ...work.files.map((f) => f.path)])

  // a picture that is only added takes nothing away
  if (work.files.some((f) => f.before !== null)) createBackup({ root, dir: resolveBackupDir(root, backupDir), kind: "before-media", now })
  const store = createStore(root)
  const before: Record<string, string> = {}
  for (const { path, before: was } of work.files) {
    if (was === null) before[path] = ""
    else {
      store.snapshot(path, now)
      before[path] = store.snapshots(path).find((name) => name.split(".")[0].endsWith(`-${was.slice(0, 12)}`))!
    }
  }

  const journal = journals.start(work.files, work.changes, { what: work.what }, now)
  try {
    const skipped = journals.apply(journal, "after", onWrite)
    if (skipped.length) throw new Error(`${skipped.join(", ")} changed in the meantime`)
  } catch (error) {
    journals.apply(journal, "before")
    journals.clear()
    throw error
  }
  const id = sha256(`${now.toISOString()}${token}`).slice(0, 12)
  const log = readLog(root).map((p) => (op.type === "undo" && p.id === op.id ? { ...p, undone: true as const } : p))
  const past: Past = { id, at: now.toISOString(), what: work.what, before, after: Object.fromEntries(work.files.map((f) => [f.path, f.after])) }
  setAside(join(root, LOG), Array.isArray)
  writeAtomic(join(root, LOG), JSON.stringify([...(op.type === "undo" ? [] : [past]), ...log].slice(0, 40), null, 2))
  journals.clear()
  return { items: work.preview.items, done: work.done, what: work.what, ...(op.type !== "undo" && { undo: id }) }
}

export function recoverMedia(root: string, direction: "finish" | "undo") {
  const journals = journalOf(root)
  const journal = journals.pending()
  if (!journal) throw new Invalid("there is nothing to recover")
  const skipped = journals.apply(journal, direction === "finish" ? "after" : "before")
  if (direction === "finish" && skipped.length) journals.apply(journal, "before")
  journals.clear()
  return { undone: direction === "undo" || skipped.length > 0, skipped }
}

/** what the pages show. private: it never leaves this computer */
export function mediaOf(root: string) {
  const { files, missing, docs } = readLibrary(root)
  const store = createStore(root)
  return {
    files: files.map((f) => ({ ...f, hidden: f.hidden.map((h) => HIDDEN[h]), telling: telling(f.hidden).length > 0 })),
    missing: missing.filter((m) => !m.live || !m.working),
    docs: docs.map(({ id, title, group, status }) => ({ id, title, group, status })).sort((a, b) => a.title.localeCompare(b.title)),
    pending: pendingMedia(root) !== null,
    recent: readLog(root).filter((p) => !p.undone).slice(0, 12).map(({ id, at, what, after }) => ({ id, at, what, possible: Object.entries(after).every(([path, hash]) => store.hash(path) === hash) })),
  }
}
