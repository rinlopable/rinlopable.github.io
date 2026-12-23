// What this build of the website was made from, so studio can tell whether a write-up is online as written.
import { getCollection } from "astro:content"
import { writeupVersion } from "@/lib/writeup-version"

export async function GET() {
  const published = await getCollection("writeups", (entry) => entry.data.draft !== true)
  const versions = Object.fromEntries(
    published
      .filter((entry) => entry.filePath)
      .map((entry) => [entry.id, { version: writeupVersion(process.cwd(), entry.filePath!), title: entry.data.title }])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  )
  return new Response(JSON.stringify(versions), { headers: { "Content-Type": "application/json" } })
}
