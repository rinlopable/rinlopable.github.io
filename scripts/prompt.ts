/* Line-by-line questions shared by the activity commands. */
import { createInterface } from "node:readline"

export class Cancel extends Error {}

export const say = (text = "") => console.log(text)

const rl = createInterface({ input: process.stdin })
const lines = rl[Symbol.asyncIterator]()
rl.on("SIGINT", () => rl.close())

export const done = () => rl.close()

export async function ask(question: string, fallback = "") {
  process.stdout.write(`${question}${fallback ? ` [${fallback}]` : ""}: `)
  const next = await lines.next()
  if (next.done) throw new Cancel()
  const answer = next.value.trim()
  if (/^(q|quit|cancel)$/i.test(answer)) throw new Cancel()
  return answer || fallback
}

/** asks again until `parse` accepts the answer */
export async function until<T>(
  question: string,
  fallback: string,
  parse: (answer: string) => T | undefined,
  hint: string,
) {
  for (;;) {
    const value = parse(await ask(question, fallback))
    if (value !== undefined) return value
    say(`  ${hint}`)
  }
}

export const yes = async (question: string, fallback: "y" | "n") =>
  /^y/i.test((await ask(`${question} ${fallback === "y" ? "(Y/n)" : "(y/N)"}`)) || fallback)

/** runs a command, turning a cancel or an error into a plain message */
export async function run(command: () => unknown) {
  try {
    await command()
  } catch (error) {
    if (error instanceof Cancel) say("\ncancelled, nothing changed.")
    else {
      console.error(`error: ${(error as Error).message}`)
      process.exitCode = 1
    }
  } finally {
    done()
  }
}
