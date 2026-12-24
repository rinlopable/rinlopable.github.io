// How one write-up stands, in the fewest words that are still true. No page here,
// so tests can read it. "verified live" only ever comes from asking the website.

export function stateOf(a) {
  if (a.state === "draft") {
    // taken down here and pushed is not the same as gone
    if (a.deploy === "deploying") return ["removal deploying", "warn"]
    if (a.deploy === "failed") return ["removal failed to deploy", "warn"]
    return a.live?.state === "online" ? ["still online", "warn"] : ["private draft", "draft"]
  }
  if (a.state === "unpublishing") return a.live?.state === "gone" ? ["gone from the site", "ok"] : ["unpublished here, not pushed", "warn"]
  if (a.live?.state === "same") return ["verified live", "ok"]
  if (a.state === "waiting") return ["waiting to push", "warn"]
  if (a.deploy === "failed") return ["deployment failed", "warn"]
  if (a.deploy === "deploying") return ["pushed, deploying", "warn"]
  if (a.live?.state === "different") return ["live version differs", "warn"]
  if (a.live?.state === "missing") return ["not on the live site", "warn"]
  if (a.pushedBy === "studio") return ["pushed, not verified", "here"]
  return [a.pushedBy === "you" ? "pushed, you said" : "published here", "here"]
}
