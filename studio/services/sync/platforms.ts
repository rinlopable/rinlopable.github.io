/*
  What each platform lets us do, looked up in its own documentation and rules in
  December 2026. A platform is only asked by studio when it answers without a
  login and nothing it says forbids it. Everything else stays with typing,
  pasting and files.
*/
import type { Synced } from "../practice/files"

export type Fact = {
  id: string
  name: string
  way: "sync" | "session" | "manual"
  /** in a few words, for the table */
  how: string
  login: string
  /** what comes with a solve */
  gives: string
  dates: string
  limits: string
  source?: string
}

export const FACTS: Fact[] = [
  {
    id: "cryptohack", name: "cryptohack", way: "sync", how: "its public api", login: "none, only your username",
    gives: "name, category, points", dates: "the day of every solve", source: "https://cryptohack.org/faq/",
    limits: "gives no number per challenge, so a renamed one looks new and studio asks you. no time of day.",
  },
  {
    id: "pwncollege", name: "pwn.college", way: "sync", how: "its public api, not documented", login: "none, only your username and the dojos you follow",
    gives: "module, name", dates: "the time of every solve, kept as the day in your own time zone", source: "https://github.com/pwncollege/dojo",
    limits: "one request a second. it may change without notice. solutions are not to be published, so there are no write-ups.",
  },
  {
    id: "ctfd", name: "ctfd competitions", way: "session", how: "its documented api, per competition", login: "an access token you make in its settings. studio forgets it when you lock or stop",
    gives: "name, category, points, whose solve it is", dates: "the time of every solve. the time stays private", source: "https://docs.ctfd.io/docs/api/getting-started",
    limits: "only while the site is up and lets you see your solves. some competitions switch tokens off: use a file then.",
  },
  {
    id: "picoctf", name: "picoctf", way: "manual", how: "type or paste. the heatmap comes from a file you save yourself", login: "no api to log in to",
    gives: "what you write down", dates: "only how many per day, never which one", source: "https://picoctf.org",
    limits: "no official export or api. settings, connections reads a file with the daily numbers.",
  },
  {
    id: "portswigger", name: "portswigger", way: "manual", how: "type or paste", login: "no api to log in to",
    gives: "what you write down", dates: "the site shows none", source: "https://portswigger.net/web-security",
    limits: "no official export or api.",
  },
  {
    id: "tryhackme", name: "tryhackme", way: "manual", how: "type or paste", login: "not used",
    gives: "what you write down", dates: "what you write down", source: "https://tryhackme.com/legal/terms-of-use",
    limits: "its terms do not allow bots and scrapers.",
  },
  {
    id: "htb", name: "hack the box", way: "manual", how: "type or paste", login: "not used",
    gives: "what you write down", dates: "what you write down", source: "https://www.hackthebox.com/user-agreement",
    limits: "its terms do not allow automated access.",
  },
]
export const nameOf = (id: Synced) => FACTS.find((f) => f.id === id)!.name
