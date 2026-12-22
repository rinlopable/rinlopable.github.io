/*
  The website's words and links, from data/site-content.json. A file that does
  not fit stops the build and says where, so a broken page is never published.
*/
import raw from "../../data/site-content.json"
import { check, type Content } from "./site-schema"

const { content, problems } = check(raw)
if (!content) throw new Error(`data/site-content.json is not right: ${problems.map((p) => `${p.path}: ${p.message}`).join("; ")}`)

export default content as Content
