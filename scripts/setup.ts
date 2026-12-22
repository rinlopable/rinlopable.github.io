/*
  bun run activity:setup [platform]
  bun run activity:setup pwncollege add|remove <dojo id or url...>

  Stores platform usernames in data/activity/private/accounts.json, which git
  ignores. Usernames only: never a password, cookie or token.
*/
import { dojoId } from "../src/lib/pwncollege"
import { accountMark } from "../src/lib/sync"
import { ask, run, say, yes } from "./prompt"
import {
  ACCOUNTS,
  PLATFORMS,
  readAccounts,
  readEntries,
  requireIgnored,
  writeJson,
  type Platform,
} from "./store"

const NOTES: Record<Platform, string> = {
  cryptohack: "the name in your profile url, cryptohack.org/user/<name>/. sync works.",
  pwncollege: "your username, exactly as on your profile. a hidden profile cannot be synced.",
  picoctf: "cylab security academy username. import from your data export is not built yet.",
  tryhackme: "kept for reference only: log these by hand with activity:add.",
  htb: "kept for reference only: log these by hand with activity:add.",
  rootme: "sync is not built yet; log by hand for now.",
  portswigger: "kept for reference only: log these by hand with activity:add.",
}

function toDojos(words: string[]) {
  const ids = words.map(dojoId)
  if (ids.includes(undefined)) return undefined
  return ids as string[]
}

async function configurePwnCollege(account: ReturnType<typeof readAccounts>[Platform]) {
  say("dojo ids or urls you have solved in, separated by commas.")
  for (;;) {
    const answer = await ask("dojos", (account.dojos ?? []).join(", "))
    const ids = toDojos(answer.split(",").filter((w) => w.trim()))
    if (ids) {
      account.dojos = [...new Set(ids)]
      break
    }
    say("  use the part after pwn.college/ in the dojo's url.")
  }
  account.showNames = await yes("show challenge names on your public calendar?", account.showNames === false ? "n" : "y")
  say("pwn.college publishes no rule allowing or forbidding this sync, and its api is undocumented.")
  account.enabled =
    account.dojos.length > 0 && (await yes("enable it anyway?", account.enabled ? "y" : "n"))
}

/** add or remove dojos directly; imported records are never touched */
function editDojos(action: string, words: string[]) {
  const ids = toDojos(words)
  if (!ids?.length) return say("usage: activity:setup pwncollege add|remove <dojo id or url...>")
  const accounts = readAccounts()
  const current = accounts.pwncollege.dojos ?? []
  accounts.pwncollege.dojos =
    action === "add" ? [...new Set([...current, ...ids])] : current.filter((d) => !ids.includes(d))
  writeJson(ACCOUNTS, accounts)
  say(`dojos: ${accounts.pwncollege.dojos.join(", ") || "none"}`)
  if (action === "remove") say("solves imported from removed dojos stay on your calendar.")
}

async function configure(platform: Platform, accounts: ReturnType<typeof readAccounts>) {
  const account = accounts[platform]
  const owner = account.recordsOf ?? (account.username && accountMark(account.username))
  say(`\n${platform}: ${NOTES[platform]}`)
  for (;;) {
    const name = await ask(
      `username (enter to ${account.username ? "keep" : "skip"}, - to clear)`,
      account.username,
    )
    if (name === "-" || name === "") {
      account.username = ""
    } else if (/^[\p{L}\p{N}_. -]{1,64}$/u.test(name)) {
      account.username = name
    } else {
      say("  that does not look like a username. never enter a password or token here.")
      continue
    }
    break
  }
  // two accounts in one list could not be told apart afterwards
  const saved = platform === "cryptohack" || platform === "pwncollege" ? readEntries(`${platform}.json`).length : 0
  if (!account.username) {
    account.enabled = false
    if (saved && owner) account.recordsOf = owner
    return
  }
  if (platform === "cryptohack" || platform === "pwncollege") {
    if (!owner || !saved || owner === accountMark(account.username)) delete account.recordsOf
    else if (await yes(`your ${saved} saved solve(s) came from another username. is it the same account, renamed?`, "n")) delete account.recordsOf
    else {
      account.recordsOf = owner
      account.enabled = false
      return say("  kept apart: nothing is synced into the solves of the other account.")
    }
  }
  if (platform === "pwncollege") return configurePwnCollege(account)
  account.enabled = await yes("enable?", "y")
  if (platform === "cryptohack" && account.enabled) {
    account.showNames = await yes(
      "show challenge names on your public calendar?",
      account.showNames === false ? "n" : "y",
    )
  }
}

await run(async () => {
  requireIgnored()
  const [only, action, ...words] = process.argv.slice(2)
  if (only === "pwncollege" && (action === "add" || action === "remove")) return editDojos(action, words)
  const accounts = readAccounts()
  const chosen = PLATFORMS.filter((p) => !only || p === only)
  if (!chosen.length) return say(`unknown platform. choose from: ${PLATFORMS.join(", ")}`)

  say("type q at any question to cancel. usernames stay on this computer.")
  for (const platform of chosen) await configure(platform, accounts)

  say("\nabout to save:")
  for (const p of PLATFORMS) {
    const { username, enabled } = accounts[p]
    say(`  ${p.padEnd(12)} ${enabled ? "on " : "off"}  ${username || "-"}`)
  }
  if (!(await yes("save?", "y"))) return say("nothing saved.")
  writeJson(ACCOUNTS, accounts)
  say(`saved to ${ACCOUNTS}`)
})
