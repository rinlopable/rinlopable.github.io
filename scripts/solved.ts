/* Rebuilds data/solved/<platform>.json from the private list. No network, no git. */
import { join } from "node:path"
import { sanitize } from "../src/lib/solved"
import { PRIVATE, readJson, ROOT, writeJson } from "./store"

const platform = "picoctf"
const source = join(PRIVATE, `${platform}-solved.json`)
const list = sanitize(readJson<unknown>(source, []))

if (!list.length) {
  console.log(`nothing to do: ${source} is missing or empty, the public list is left alone`)
} else {
  writeJson(join(ROOT, "data/solved", `${platform}.json`), list)
  console.log(`wrote ${list.length} challenges to data/solved/${platform}.json`)
}
