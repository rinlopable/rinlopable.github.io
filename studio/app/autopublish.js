// Publishing from studio: what would go out, one question, and how far it got.
import { diffLines } from "./diff.js"
import { act, api, confirmation, count, csrfToken, el, $, dialog, go, notice, send, size } from "./ui.js"

const STEPS = [["committed", "committed"], ["pushed", "pushed"], ["deploying", "deploying"], ["live", "live"]]
/** how many of the steps are behind the job */
const reached = (job) => ({ committing: 0, committed: 1, pushing: 1, tidying: 2, deploying: 2, live: 4 })[job.stage] ?? (job.pushed ? 2 : job.commit ? 1 : 0)
const SHORT = { deploying: "deploying", live: "verified live", failed: "deployment failed", superseded: "replaced by a newer publish", untracked: "not followed any more" }
const SAYS = {
  committing: "preparing the commit…",
  committed: "committed. sending it…",
  pushing: "pushing to github…",
  tidying: "pushed. tidying your repository…",
  deploying: "pushed. github is building and deploying it.",
  live: "live. your website served this exact version when studio checked.",
  failed: "it stopped.",
}
const RECOVER = {
  committing: "nothing left this computer. fix what is said above, then try again.",
  committed: "nothing left this computer. try again when the problem is gone.",
  pushing: "your branch was not moved. check your connection. if it was the sign-in, “git credential-manager github login” signs you in and sends nothing. then try again.",
  tidying: "it is on github already. only your local repository still has to catch up: try again.",
  deploying: "open the run on github to read the error. after a re-run or a fix there, check again here.",
}

/** the files, and what changes inside the ones that are text */
function fileList(files) {
  return el("ul", { class: "files auto-files" }, files.map((f) => {
    const name = [el("span", { class: "pill" }, f.change === "add" ? "new" : f.change), " ", f.path]
    if (f.before === null && f.after === null) return el("li", {}, name, f.change !== "remove" && ` (${size(f.bytes)})`)
    return el("li", {}, el("details", {}, el("summary", {}, name),
      el("div", { class: "diff", tabindex: "0" }, diffLines(f.before ?? "", f.after ?? "").map(([op, line]) => el("div", { class: op === "+" ? "add" : op === "-" ? "del" : undefined }, `${op} ${line}`)))))
  }))
}

/** the one question. resolves to true only when nothing blocks and you said yes */
export async function askToPublish(plan, title) {
  const where = `${plan.remote.replace(/\.git$/, "")} · ${plan.branch}`
  if (plan.blockers.length) {
    await dialog("studio cannot publish this by itself", el("div", { class: "auto-plan" },
      el("ul", { class: "says warning" }, plan.blockers.map((b) => el("li", {}, b))),
      el("p", { class: "soft" }, "nothing was changed. you can still publish here and run the commands yourself.")), [{ label: "ok", value: true }])
    return false
  }
  return (await dialog(title, el("div", { class: "auto-plan" },
    el("p", {}, `these ${count(plan.files.length, "file")} become public on `, el("span", { class: "path" }, where), ":"),
    fileList(plan.files),
    plan.warnings.length > 0 && el("ul", { class: "says warning" }, plan.warnings.map((w) => el("li", {}, w))),
    el("p", { class: "soft" }, `commit message: “${plan.message}”. public git history keeps it, even if you unpublish later. nothing else is included.`)),
  [{ label: "publish to the website", value: true }])) === true
}

export function jobPanel(job, running, after) {
  const done = reached(job)
  const failed = job.stage === "failed"
  const again = (e) => act(e.target, "trying…", async () => {
    await send("/api/auto/retry", {})
    await after()
    watch()
  })
  const drop = (e) => act(e.target, "", async () => {
    const sure = await confirmation("stop tracking this publish?", job.pushed ? "it is on github already. studio only forgets how it went." : "nothing is deleted: your files stay as they are, and you can commit and push them yourself.", "stop tracking it")
    if (!sure) return
    await send("/api/auto/dismiss", { confirm: true })
    await after()
  })
  return el("div", { class: "auto-job", "data-stage": job.stage },
    el("p", { class: "auto-title" }, el("strong", {}, job.title), ` · ${count(job.files.length, "file")}`),
    el("ol", { class: "auto-steps", "aria-label": "progress" }, STEPS.map(([key, label], i) =>
      el("li", { "data-state": i < done ? "done" : failed && i === done ? "failed" : i === done && running ? "now" : "todo" },
        `${i < done ? "✓" : failed && i === done ? "✕" : "○"} ${label}`, el("span", { class: "sr" }, i < done ? " done" : " not yet")))),
    el("p", { role: "status" }, job.stage === "live" && !job.articles.length ? "deployed: github reports success. no write-up version to compare." : SAYS[job.stage]),
    failed && el("div", { class: "auto-why", role: "alert" },
      el("p", {}, job.error?.what),
      job.error?.detail && el("p", { class: "hint" }, job.error.detail),
      el("p", { class: "soft" }, RECOVER[job.at] ?? RECOVER.committing),
      !job.pushed && el("p", { class: "hint" }, "trying again sends exactly what you approved. edits since then are not included.")),
    job.articles.length > 1 && el("ul", { class: "files auto-articles", "aria-label": "each article" }, job.articles.filter((a) => a.version !== null).map((a) => {
      const state = a.replaced ? "replaced by a newer publish" : a.live ? "live" : !job.pushed ? "not sent yet" : "waiting for the website"
      return el("li", { "data-live": a.live && !a.replaced ? "true" : undefined }, el("span", { class: `pill ${a.live ? "state-ok" : ""}` }, state), " ", a.title ?? a.id)
    })),
    job.note && el("p", { class: "hint" }, job.note),
    job.commit && el("p", { class: "hint" }, `commit ${job.commit.slice(0, 7)}`, job.run && [" · ", el("a", { href: job.run.url, target: "_blank", rel: "noreferrer" }, "the run on github ↗")]),
    !running && el("div", { class: "actions" },
      failed && el("button", { class: "btn solid", type: "button", onclick: again }, job.at === "deploying" ? "check again" : "try again"),
      job.stage !== "live" && el("button", { class: "btn", type: "button", onclick: drop }, "stop tracking"),
      job.stage === "live" && el("button", { class: "tiny-link", type: "button", onclick: drop }, "clear")))
}

function setup(state, after) {
  if (!state.tested) {
    return el("div", {},
      el("p", { class: "soft" }, "studio can commit and push for you. before it may, a test has to pass on this computer. it uses a throwaway repository and a local remote, and touches nothing of yours."),
      el("p", {}, "in the project folder: ", el("code", {}, "bun run check:publish")))
  }
  return el("div", {},
    el("p", { class: "soft" }, "the sandbox test passed. turn it on to publish from the review page."),
    el("div", { class: "actions" }, el("button", { class: "btn", type: "button", onclick: (e) => act(e.target, "looking…", async () => {
      const found = await send("/api/auto/setup/look", {})
      const sure = await confirmation("let studio publish here?", `studio will commit and push to ${found.remote}, branch ${found.branch}, only when you press publish and say yes. if either changes, it stops.`, "turn it on")
      if (!sure) return
      await send("/api/auto/setup/save", { ...found, confirm: true })
      await after()
    }) }, "set up publishing from studio")))
}

/** what was sent before, so a newer publish never hides how an older one went */
function earlier(history) {
  return el("details", { class: "auto-history", open: history.some((j) => j.stage === "deploying" || j.stage === "failed") },
    el("summary", {}, `earlier publishes (${history.length})`),
    el("ul", { class: "files" }, history.map((j) => el("li", { "data-stage": j.stage },
      el("span", { class: "pill" }, SHORT[j.stage] ?? j.stage), ` ${j.title} · ${j.commit.slice(0, 7)}`,
      j.run && [" · ", el("a", { href: j.run.url, target: "_blank", rel: "noreferrer" }, "run ↗")]))))
}

/** the section on the publishing page */
export async function autoSection(pending, after) {
  // a publish can move on while this page is open, and what waits for you changes with it
  page = after
  const state = await api("/api/auto")
  const { config, job, running, history } = state
  const unfinished = job && !(job.pushed && job.tidied)
  if (job || history.length) watch()
  return el("section", { id: "auto" }, el("h2", {}, "publish from studio"),
    !config && setup(state, after),
    config && el("p", { class: "soft" }, `on: ${config.remote.replace(/\.git$/, "")} · ${config.branch}. `,
      el("button", { class: "tiny-link", type: "button", onclick: (e) => act(e.target, "", async () => {
        await send("/api/auto/off", {})
        await after()
      }) }, "turn off")),
    config && !state.tested && el("p", { class: "notice problem" }, "the publishing code changed since it was tested. run bun run check:publish again."),
    job && jobPanel(job, running, after),
    history.length > 0 && earlier(history),
    config && state.tested && !unfinished && pending > 0 && el("div", { class: "actions" },
      el("button", { class: "btn solid", type: "button", onclick: (e) => act(e.target, "checking…", async () => {
        const plan = await send("/api/auto/plan", { all: true })
        if (!(await askToPublish(plan, "send what is waiting?"))) return
        await send("/api/auto/start", { all: true, token: plan.token, confirm: true })
        await after()
        watch()
      }) }, `send the ${count(pending, "waiting file")} from studio`)))
}

/** the review page, after a yes: the progress, which you may walk away from */
export async function showJob(title) {
  const draw = async () => {
    const { job, running } = await api("/api/auto")
    if (!job) return
    $("#main").replaceChildren(el("div", { class: "page narrow", id: "auto-page" },
      el("header", {}, el("h1", {}, title), el("p", { class: "soft" }, "you can keep using studio. this is also on the publishing page.")),
      jobPanel(job, running, draw),
      el("div", { class: "actions" },
        el("button", { class: "btn", type: "button", onclick: () => go("#/publishing") }, "publishing"),
        el("button", { class: "btn", type: "button", onclick: () => go("#/writeups") }, "all write-ups"))))
  }
  await draw()
  redraw = draw
  watch()
}

/* a small note that follows you around while something is on its way */

let timer
let redraw
let page
let before = ""
let busy = ""

/** while this window waits for a build, the note says so wherever you go */
export async function building(label, request) {
  busy = label
  chip()
  try {
    return await request
  } finally {
    busy = ""
    chip()
    watch()
  }
}

function chip(job, running, older) {
  let node = $("#auto-chip")
  const show = busy || running || job?.stage === "deploying" || job?.stage === "failed" || older
  if (!show) return node?.remove()
  if (!node) {
    node = el("a", { id: "auto-chip", href: "#/publishing", role: "status" })
    document.body.append(node)
  }
  const stage = busy ? "building" : job && (running || job.stage === "failed") ? job.stage : "deploying"
  node.dataset.stage = stage
  node.textContent = busy || (stage === "failed" ? "publishing stopped" : `publishing: ${stage}`)
}

async function tick() {
  clearTimeout(timer)
  if (!csrfToken()) return
  try {
    const { job, running, history } = await api("/api/auto")
    const older = history.some((j) => j.stage === "deploying")
    chip(job, running, older)
    const now = JSON.stringify([job?.stage, job?.note, running, history.map((j) => j.stage)])
    if (now !== before) {
      before = now
      if ($("#auto-page")) await redraw?.()
      else if ($("#auto")) await page?.()
      if (job?.stage === "live") notice(`“${job.title}” is live ^^`)
    }
    // quick while it works on this computer, patient while github builds
    if (running) timer = setTimeout(tick, 1500)
    else if (job?.stage === "deploying" || older) timer = setTimeout(tick, 30_000)
  } catch {
    timer = setTimeout(tick, 30_000)
  }
}

export function watch() {
  void tick()
}

// after a reload or a restart, the first page you move to picks the job up again
let looked = false
window.addEventListener("hashchange", () => {
  if (!looked && csrfToken()) {
    looked = true
    watch()
  }
})
