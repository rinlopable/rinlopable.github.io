// which words this website was built with, so studio can tell whether your changes are online
import content from "@/lib/site-content"
import { versionOf } from "@/lib/site-version"

export const GET = () => new Response(JSON.stringify({ content: versionOf(content) }), { headers: { "Content-Type": "application/json" } })
