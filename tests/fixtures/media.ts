/*
  Made-up pictures and write-ups with every case the media library has to handle.
  The pictures are drawn here: nobody took them, and the place in them is the sea.
*/
import sharp from "sharp"

export type Put = (path: string, content: string | Uint8Array) => void

/** lines of fake text on a dark page, like a terminal */
export function screen(lines: number, seed: number, width = 640, height = 360) {
  const rows = Array.from({ length: lines }, (_, n) => {
    const w = 120 + ((seed * 71 + n * 97) % (width - 220))
    return `<rect x="28" y="${34 + n * 26}" width="${w}" height="10" fill="${n % 3 ? "#8f8a9c" : "#c4a8ec"}"/>`
  })
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#17151c"/>${rows.join("")}</svg>`)).png().toBuffer()
}

/** words on a dark page, for pictures people look at */
export const terminal = (lines: string[], width = 760, height = 430) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#17151c"/><g font-family="Consolas, DejaVu Sans Mono, monospace" font-size="16" xml:space="preserve">${lines.map((l, n) => `<text x="26" y="${44 + n * 27}" fill="${l.startsWith("$") ? "#c4a8ec" : "#cfcad8"}">${l.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</text>`).join("")}</g></svg>`)).png().toBuffer()

/** a photo with a place, a phone and a time in it, taken sideways */
export const photo = async () =>
  sharp(await screen(8, 5, 400, 300)).jpeg({ quality: 92 }).withExif({
    IFD0: { Make: "Demo Phones", Model: "Demo One", Software: "demo camera", Artist: "Nobody Real" },
    IFD2: { DateTimeOriginal: "2026:01:02 03:04:05" },
    IFD3: { GPSLatitudeRef: "S", GPSLatitude: "1/1 2/1 3/1", GPSLongitudeRef: "W", GPSLongitude: "4/1 5/1 6/1" },
  }).withMetadata({ orientation: 6 }).toBuffer()

const crc = (b: Buffer) => { const out = Buffer.alloc(4); out.writeUInt32BE(Bun.hash.crc32(b)); return out }
/** a piece of text inside a png, where no viewer shows it */
export function withNote(png: Buffer, key: string, value: string) {
  const body = Buffer.concat([Buffer.from("tEXt"), Buffer.from(`${key}\0${value}`, "latin1")])
  const size = Buffer.alloc(4)
  size.writeUInt32BE(body.length - 4)
  // right after the header, which is always 25 bytes
  return Buffer.concat([png.subarray(0, 33), size, body, crc(body), png.subarray(33)])
}

export const ALPHA = `---
title: Alpha
category: web
cover: ./assets/login-page.png
coverAlt: the login page
draft: true
---

## first

![the login page](./assets/login-page.png) and once more: ![](./assets/login-page.png "a title")

<img src="./assets/burp-request.png" width="300">

\`\`\`md
![never a picture](./assets/login-page.png)
open notes-only.png by hand
\`\`\`

a [link][shot] to it.

[shot]: ./assets/burp-request.png
`
export const LIVE = "---\r\ntitle: Live\r\ncategory: crypto\r\ndate: 2026-01-01\r\n---\r\n\r\nintro  \r\n\r\n![curve](./assets/curve.png)\r\n\r\nend\r\n"

export async function mediaProject(put: Put) {
  const [login, burp, curve, spare] = await Promise.all([screen(9, 1), screen(6, 2), screen(11, 3), screen(4, 4)])
  put(".gitignore", "/drafts/\n/.studio/\ndata/activity/private/\n")
  put("drafts/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("drafts/demo-ctf/alpha/index.md", ALPHA)
  put("drafts/demo-ctf/alpha/assets/login-page.png", login)
  put("drafts/demo-ctf/alpha/assets/login-copy.png", login)
  put("drafts/demo-ctf/alpha/assets/burp-request.png", burp)
  put("drafts/demo-ctf/alpha/assets/notes-only.png", spare)
  put("drafts/demo-ctf/alpha/assets/desk-photo.jpg", await photo())
  put("drafts/demo-ctf/beta/index.md", "---\ntitle: Beta\ncategory: misc\ndraft: true\n---\n\n![shared](../alpha/assets/burp-request.png)\n\n![gone](./assets/gone.png)\n\n![own](./assets/own.png)\n")
  put("drafts/demo-ctf/beta/assets/own.png", login)
  put("src/content/writeups/demo-ctf/event.yaml", "name: Demo CTF\nkind: competition\n")
  put("src/content/writeups/demo-ctf/live/index.md", LIVE)
  put("src/content/writeups/demo-ctf/live/assets/curve.png", curve)
  put("src/content/writeups/demo-ctf/live/assets/left-behind.png", withNote(spare, "Comment", "made by nobody"))
}
