/* The commands count in the same time zone as the site. Imported first by each of them. */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { useTimeZone } from "../src/lib/time"

// data somewhere else has its own choice next to it
const file = process.env.ACTIVITY_DIR ? join(process.env.ACTIVITY_DIR, "..", "site.json") : join(import.meta.dirname, "..", "data/site.json")
if (existsSync(file)) useTimeZone((JSON.parse(readFileSync(file, "utf8")) as { timeZone?: string }).timeZone)
