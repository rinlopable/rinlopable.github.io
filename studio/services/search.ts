/*
  Your own records, as the search needs them: a name, where it is, and where it leads.
  Read only. Asked for every time the search opens and never kept, so a locked
  studio has nothing to show.
*/
import { competitionsOf } from "./competitions/service"
import { practiceOf } from "./practice/service"
import { listProjects } from "./site/projects"
import { readUpcoming } from "./upcoming/service"
import { listWriteups } from "./writeups"

export type Found = { group: "write-ups" | "challenges" | "competitions" | "upcoming" | "projects"; title: string; detail: string; to: string; words?: string }

export function searchIndex(root: string, now: Date) {
  const items: Found[] = []
  const problems: string[] = []
  /** one broken file hides its own records, never the rest */
  const from = (what: string, read: () => Found[]) => {
    try {
      items.push(...read())
    } catch {
      problems.push(what)
    }
  }
  const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ")

  from("write-ups", () => listWriteups(root).map((w) => ({
    group: "write-ups", title: w.title, detail: join(w.group.name, w.category, w.draft ? "private draft" : "published"),
    to: `#/edit/${w.id}`, words: join(w.group.name, w.category, w.draft ? "draft" : "published publish"),
  })))
  from("competitions", () => competitionsOf(root, now).events.flatMap((e) => [
    { group: "competitions", title: e.name, detail: join(e.year, `${e.solves.length} solves`), to: `#/competition/${e.id}` } satisfies Found,
    ...e.solves.flatMap((s): Found[] => (s.name ? [{ group: "challenges", title: s.name, detail: join(e.name, s.category, "competition"), to: `#/competition/${e.id}`, words: join(e.name, s.category) }] : [])),
  ]))
  from("practice", () => {
    const practice = practiceOf(root, now)
    return [
      ...practice.platforms.flatMap((p) => p.items.flatMap((i): Found[] => (i.name && i.named ? [{ group: "challenges", title: i.name, detail: join(p.name, i.category, p.archive ? "ctf archive" : "practice"), to: `#/platform/${p.id}`, words: join(p.name, i.category) }] : []))),
      ...practice.platforms.filter((p) => p.archive).map((p): Found => ({ group: "competitions", title: p.name, detail: "ctf archive event", to: `#/platform/${p.id}`, words: "archive old past event" })),
      ...practice.backlog.filter((t) => t.status !== "solved").map((t): Found => ({ group: "challenges", title: t.name, detail: "practice backlog", to: "#/practice/backlog", words: join(t.category, "backlog") })),
    ]
  })
  from("upcoming", () => readUpcoming(root).data.events.map((e) => ({ group: "upcoming", title: e.name, detail: join(e.organizer, e.status), to: `#/calendar/upcoming/e/${e.id}`, words: e.format })))
  from("projects", () => listProjects(root).map((p) => ({ group: "projects", title: p.name, detail: p.state === "published" ? "on your website" : "private draft", to: `#/site/project/${p.slug}`, words: p.description })))
  return { items, problems }
}
