import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { makeTemp, removeTemp } from "../studio/services/temp"
import { openBrowser } from "./browser/chrome"

// only where a browser is installed: the browser checks are run by hand, not in CI
const installed = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", process.env.STUDIO_BROWSER]
  .some((p) => p && existsSync(p))

test.skipIf(!installed)("a browser that dies ends the run instead of hanging it", async () => {
  const profile = makeTemp("rin-temp-gone-")
  // a short patience: a crashed edge may stay there, saying nothing
  const browser = await openBrowser(join(profile, "profile"), { patience: 5_000 })
  const tab = await browser.tab()
  void tab.ask("Browser.crash").catch(() => {})
  const end = (async () => {
    for (;;) {
      await tab.run("1")
      await Bun.sleep(50)
    }
  })()
  await expect(end).rejects.toThrow("the browser is gone")
  await browser.close()
  // what the dead browser was holding comes free a moment later
  let cleared = false
  for (let n = 0; n < 40 && !(cleared = removeTemp(profile)); n++) await Bun.sleep(150)
  expect(cleared).toBe(true)
}, 40_000)
