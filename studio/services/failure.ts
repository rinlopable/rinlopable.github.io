/* Turns the end of a build log into something to act on, without private paths or values. */
import { homedir } from "node:os"
import { hideValues } from "./checks"

const CAUSES: [pattern: RegExp, say: (m: RegExpMatchArray) => string][] = [
  [/studio stopped the build after (\d+) minutes/, (m) => `the build took longer than ${m[1]} minutes, so studio stopped it.`],
  [/\[?ImageNotFound\]?.*?`([^`]+)`/s, (m) => `an image could not be found: ${m[1]}`],
  [/InvalidContentEntryDataError\]?:?\s*(.+)\n+([\s\S]{0,400})/, (m) => `the details of an article do not fit the website: ${[m[1], ...m[2].split("\n").filter((l) => /^\s*(-|\*|\w+:)/.test(l)).slice(0, 3)].map((l) => l.replaceAll("**", "").trim()).join(" ")}`],
  [/^(.+?):(\d+):\d+ - error (?:ts\(\d+\)|astro\(\d+\)):? (.+)$/m, (m) => `the code check stopped at ${m[1]}, line ${m[2]}: ${m[3]}`],
  [/Caught error rendering (\S+?):?\s+(?:\w*Error:\s*)?(.+)/, (m) => `the page ${m[1]} could not be made: ${m[2]}`],
  [/(?:MDXError|MarkdownError|YAMLException)\]?:?\s*(.+)/, (m) => `an article could not be read: ${m[1]}`],
  [/(?:ENOSPC)/, () => "the disk is full."],
  [/^\s*(?:\[\w+\]\s*)?(?:[A-Z]\w*)?Error:\s*(.+)$/m, (m) => `the build stopped with: ${m[1]}`],
]

/** project and home folders, access keys and typed-in values do not need to be on screen */
export function tidyLog(log: string, root: string) {
  let text = log.replaceAll(/\u001b\[[\d;]*m/g, "").replaceAll("\\", "/")
  for (const [folder, name] of [[root, "."], [homedir(), "~"]] as const) {
    const path = folder.replaceAll("\\", "/").replace(/\/$/, "")
    const pattern = new RegExp(`(file:/{2,3})?${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "gi")
    text = text.replace(pattern, name)
  }
  return hideValues(text).trim()
}

export function explain(log: string, root: string) {
  const text = tidyLog(log, root)
  for (const [pattern, say] of CAUSES) {
    const match = text.match(pattern)
    if (match) return { cause: say(match).replace(/\s+/g, " ").slice(0, 300), log: text.slice(-6000) }
  }
  return { cause: undefined, log: text.slice(-6000) }
}
