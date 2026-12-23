import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { Invalid } from "../studio/services/backup"
import { competitionsOf } from "../studio/services/competitions/service"
import { makeTemp } from "../studio/services/temp"

// a cut-off file is refused by name, so it can be found and brought back
test.each(["data/competitions.json", "data/activity/private/ctfd.json"])("%s that is not complete json is named in the refusal", (path) => {
  const root = makeTemp("rin-temp-broken-")
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), '[{"name": "cut off')
  const read = () => competitionsOf(root, new Date("2026-12-23T00:00:00Z"))
  expect(read).toThrow(Invalid)
  expect(read).toThrow(`${path} is not complete json`)
})
