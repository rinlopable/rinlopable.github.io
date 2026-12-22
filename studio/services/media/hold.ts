/*
  Images on their way in. A paste, a chosen file and every edited result stay in
  this process's memory until you say where they go: an original you still want to
  redact is never written anywhere. Locking studio or half an hour forgets them.

  All drawing is done here with sharp, which the website already uses. Nothing is
  sent to another computer.
*/
import { sha256 } from "../../server/store"
import { Invalid } from "../backup"
import { slugFrom } from "../writeups"
import { type Format, HIDDEN, type Look, look, MIME, telling, withoutNotes } from "./image"

export const MAX_HELD = 25 * 1024 * 1024
const MAX_TOTAL = 200 * 1024 * 1024
const KEEP_MS = 30 * 60_000
const MAX_PIXELS = 80_000_000

type Held = { bytes: Buffer; name: string; look: Look; at: number; redacted?: true }
export type Box = { x: number; y: number; w: number; h: number }
export type Edit = {
  key: string
  crop?: Box
  /** black for good: these pixels are gone from the result */
  redact?: Box[]
  /** take the notes out */
  clean?: boolean
  format?: "webp" | "webp-small" | "png"
  /** for webp-small, 60 to 100 */
  quality?: number
}

const drawer = async () => (await import("sharp")).default

/** a small copy for a list, made when asked and never saved */
export async function thumbnail(bytes: Uint8Array) {
  const sharp = await drawer()
  return sharp(bytes, { limitInputPixels: MAX_PIXELS }).autoOrient().resize(400, 300, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
}

export const suggestName = (name: string) => slugFrom(name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\.[^.]*$/, "")).slice(0, 60).replace(/-+$/, "")

export function createHold(now: () => Date) {
  const held = new Map<string, Held>()

  function tidy() {
    const time = now().getTime()
    for (const [key, h] of held) if (time - h.at > KEEP_MS) held.delete(key)
    let total = [...held.values()].reduce((n, h) => n + h.bytes.length, 0)
    for (const [key, h] of held) {
      if (total <= MAX_TOTAL) break
      held.delete(key)
      total -= h.bytes.length
    }
  }

  function get(key: string) {
    tidy()
    const h = held.get(key)
    if (!h) throw new Invalid("studio does not hold that picture any more. choose or paste it again")
    h.at = now().getTime()
    return h
  }

  const about = (key: string, { bytes, name, look, redacted }: Held) => ({
    key, name, ...(redacted && { redacted }), size: bytes.length, format: look.format, width: look.width, height: look.height, animated: look.animated,
    hidden: look.hidden, hiddenWords: look.hidden.map((h) => HIDDEN[h]), telling: telling(look.hidden).map((h) => HIDDEN[h]),
  })

  function take(bytes: Uint8Array, name: string, redacted?: true) {
    if (bytes.length > MAX_HELD) throw new Invalid("that is over 25 MB")
    const seen = look(bytes)
    if (!seen) throw new Invalid("that is not a png, jpg, gif or webp image")
    if (seen.broken) throw new Invalid("this image is damaged or not complete")
    if (seen.width * seen.height > MAX_PIXELS) throw new Invalid("that image has too many pixels for studio")
    const copy = Buffer.from(bytes)
    const key = sha256(copy)
    // last in, last out
    held.delete(key)
    held.set(key, { bytes: copy, name: suggestName(name), look: seen, at: now().getTime(), ...(redacted && { redacted }) })
    tidy()
    return about(key, held.get(key)!)
  }

  async function edit({ key, crop, redact = [], clean, format, quality = 90 }: Edit) {
    const from = get(key)
    const { look: seen } = from
    const drawn = Boolean(crop || redact.length || format)
    if (!drawn && !clean) return { ...about(key, from), before: from.bytes.length, exact: true }
    const exact = !drawn && withoutNotes(from.bytes)
    if (exact) return { ...take(exact, from.name, from.redacted), before: from.bytes.length, exact: true }
    if (seen.animated) throw new Invalid("studio does not draw on moving images: only their first picture would be left")

    const inside = (b: Box) => {
      const ok = [b?.x, b?.y, b?.w, b?.h].every((v) => typeof v === "number" && Number.isFinite(v))
      if (!ok) throw new Invalid("that box is not a box")
      // whole pixels, and outwards: a half redacted pixel is not redacted
      const left = Math.max(0, Math.floor(b.x))
      const top = Math.max(0, Math.floor(b.y))
      const right = Math.min(seen.width, Math.ceil(b.x + b.w))
      const bottom = Math.min(seen.height, Math.ceil(b.y + b.h))
      if (right <= left || bottom <= top) throw new Invalid("that box is outside the picture")
      return { left, top, width: right - left, height: bottom - top }
    }
    if (redact.length > 200) throw new Invalid("that is too many boxes")
    const blacks = redact.map(inside)
    const part = crop && inside(crop)

    const sharp = await drawer()
    const { data, info } = await sharp(from.bytes, { limitInputPixels: MAX_PIXELS }).autoOrient().toColourspace("srgb").raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true })
    if (info.width !== seen.width || info.height !== seen.height) throw new Invalid("studio reads this image in two ways. open it in another program first")
    // on the plain pixels, before anything is made of them: what was here is in no layer, no note and no small copy
    for (const { left, top, width, height } of blacks) for (let y = top; y < top + height; y++) {
      const start = (y * info.width + left) * info.channels
      data.fill(0, start, start + width * info.channels)
      if (info.channels === 4 || info.channels === 2) for (let x = 0; x < width; x++) data[start + x * info.channels + info.channels - 1] = 255
    }
    const picture = () => {
      const all = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
      return part ? all.extract(part) : all
    }
    // a screenshot and a photo pack best in different ways, and only trying tells
    const png = async () => (await Promise.all([false, true].map((adaptiveFiltering) => picture().png({ compressionLevel: 9, adaptiveFiltering }).toBuffer()))).sort((a, b) => a.length - b.length)[0]
    const to: Format = format ? (format === "png" ? "png" : "webp") : seen.format === "gif" ? "png" : seen.format
    const bytes = to === "png" ? await png()
      : await (to === "jpg" ? picture().jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
        : format === "webp-small" ? picture().webp({ quality: Math.min(100, Math.max(60, quality)), smartSubsample: true })
        : picture().webp({ lossless: true })).toBuffer()
    return { ...take(bytes, from.name, redact.length ? true : from.redacted), before: from.bytes.length, exact: to === "png" || (to === "webp" && format !== "webp-small") }
  }

  return {
    take, edit, get,
    about: (key: string) => about(key, get(key)),
    show: (key: string) => { const h = get(key); return { mime: MIME[h.look.format], data: h.bytes.toString("base64") } },
    clear: () => held.clear(),
  }
}
export type Hold = ReturnType<typeof createHold>
