import { createHash } from "node:crypto"
import type { Content } from "./site-schema"

export const versionOf = (content: Content) => createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16)
