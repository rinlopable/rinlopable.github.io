/*
  Every preference studio has: what it may be, and what it is when you never chose.
  Runs on the server and in the page. Only what differs from the default is stored.
*/
import { CATEGORY_KEYS } from "../../../src/lib/categories"
import { isTimeZone } from "../../../src/lib/time"

export type Value = string | number | boolean | string[]
type Rule = { default: Value; ok: (value: unknown) => boolean; may: string; own?: true }

const one = (first: string, ...more: string[]): Rule => ({ default: first, ok: (v) => [first, ...more].includes(v as string), may: `one of ${[first, ...more].join(", ")}` })
const flag = (value: boolean): Rule => ({ default: value, ok: (v) => typeof v === "boolean", may: "on or off" })
const number = (value: number, min: number, max: number, step = 1): Rule =>
  ({ default: value, ok: (v) => typeof v === "number" && v >= min && v <= max && Math.abs(v / step - Math.round(v / step)) < 1e-6, may: `a number from ${min} to ${max}` })
const choice = (value: number, ...all: number[]): Rule => ({ default: value, ok: (v) => all.includes(v as number), may: `one of ${all.join(", ")}` })

export const SCHEMA = {
  general: {
    /** how moments are shown in studio. never how a solve is counted */
    displayZone: { default: "computer", ok: (v) => v === "computer" || v === "site" || isTimeZone(v), may: "a time zone" } as Rule,
    dateFormat: one("text", "dmy", "iso"),
    clock: one("24", "12"),
    weekStart: one("sunday", "monday"),
    /** how often studio reads google calendar while it is open, in minutes */
    syncEvery: choice(15, 5, 15, 30, 60),
    calendarView: one("last", "year", "month", "week", "day", "agenda", "timeline"),
    startPage: one("dashboard", "writeups", "import", "competitions", "practice", "calendar", "media"),
  },
  editor: {
    mode: one("last", "write", "split", "preview"),
    fontSize: number(14, 12, 22),
    lineHeight: number(1.75, 1.3, 2.2, 0.05),
    wrap: flag(true),
    spellcheck: flag(false),
    focus: flag(false),
    autosave: choice(1.2, 1.2, 3, 10),
    category: { default: "web", ok: (v) => (CATEGORY_KEYS as readonly string[]).includes(v as string), may: `one of ${CATEGORY_KEYS.join(", ")}` } as Rule,
    template: { default: "", ok: (v) => typeof v === "string" && v.length <= 5000, may: "text, 5000 letters at most", own: true } as Rule,
  },
  media: {
    format: one("", "webp", "webp-small"),
    quality: number(90, 60, 100),
    names: one("file", "writeup"),
    large: choice(0, 0, 250, 500, 1000, 2000),
    remindAlt: flag(false),
    clean: flag(false),
  },
  privacy: {
    practicePublic: flag(false),
    checklist: { default: [], ok: (v) => Array.isArray(v) && v.length <= 12 && v.every((x) => typeof x === "string" && x.trim() !== "" && x.length <= 160), may: "up to 12 short lines", own: true } as Rule,
    lockMinutes: choice(240, 15, 30, 60, 120, 240),
  },
} satisfies Record<string, Record<string, Rule>>

export type Section = keyof typeof SCHEMA
export const SECTIONS = Object.keys(SCHEMA) as Section[]
export type Prefs = {
  general: { displayZone: string; dateFormat: string; clock: string; weekStart: string; syncEvery: number; calendarView: string; startPage: string }
  editor: { mode: string; fontSize: number; lineHeight: number; wrap: boolean; spellcheck: boolean; focus: boolean; autosave: number; category: string; template: string }
  media: { format: string; quality: number; names: string; large: number; remindAlt: boolean; clean: boolean }
  privacy: { practicePublic: boolean; checklist: string[]; lockMinutes: number }
}
const rules = (section: Section) => SCHEMA[section] as Record<string, Rule>
const plain = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** what counts now. a value that makes no sense is not used, and named */
export function prefsOf(data: Record<string, unknown>) {
  const wrong: string[] = []
  const prefs = Object.fromEntries(SECTIONS.map((section) => {
    const stored = plain(data[section])
    return [section, Object.fromEntries(Object.entries(rules(section)).map(([key, rule]) => {
      if (!(key in stored)) return [key, rule.default]
      if (rule.ok(stored[key])) return [key, stored[key]]
      wrong.push(`${section}.${key} should be ${rule.may}`)
      return [key, rule.default]
    }))]
  })) as unknown as Prefs
  return { prefs, wrong }
}
export const DEFAULTS = prefsOf({}).prefs

/** the problems of new values, before anything is stored */
export function problemsOf(section: Section, values: Record<string, unknown>) {
  const known = rules(section)
  return Object.entries(values).flatMap(([key, value]) => !Object.hasOwn(known, key) ? [`studio has no setting ${section}.${key}`] : known[key].ok(value) ? [] : [`${section}.${key} should be ${known[key].may}`])
}

/** the stored section with these values. defaults are left out, what studio does not know stays */
export function stored(section: Section, before: unknown, values: Record<string, unknown>) {
  const next: Record<string, unknown> = { ...plain(before) }
  for (const [key, value] of Object.entries(values)) {
    if (sameValue(value, rules(section)[key].default)) delete next[key]
    else next[key] = value
  }
  return next
}

/** without what studio knows: that is what a reset does */
export const cleared = (section: Section, before: unknown) => Object.fromEntries(Object.entries(plain(before)).filter(([key]) => !Object.hasOwn(rules(section), key)))

/** words you wrote yourself stay out of an export */
export const isOwn = (section: string, key: string) => (SCHEMA as Record<string, Record<string, Rule>>)[section]?.[key]?.own === true
