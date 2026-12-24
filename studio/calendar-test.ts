/* `bun studio/calendar-test.ts`: the local calendar test, run by you. Ctrl+C ends it. */
import { startTrial } from "./services/calendar/trial"

const trial = startTrial()
console.log("calendar test, on this computer only. open this link:\n")
console.log(`  ${trial.url}\n`)
console.log("paste your secret iCal address into that page, never here or anywhere else.")
