/*
  What an image file says about itself: its real format, its size in pixels, and
  what travels along with the picture that nobody sees. Read from the bytes, never
  from the file name. Removing it here leaves every pixel exactly as it was.
*/
export type Format = "png" | "jpg" | "gif" | "webp"
export const MIME: Record<Format, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" }

/** what is found, in words. the values themselves are never shown or logged */
export const HIDDEN = {
  gps: "a location",
  device: "the camera or phone",
  time: "when it was made",
  person: "a name or copyright",
  text: "hidden text",
  editing: "editing details",
  thumb: "a small older copy of the picture",
  extra: "leftover data behind the picture",
  software: "the program it was made with",
} as const
export type Hidden = keyof typeof HIDDEN

export type Look = {
  format: Format
  /** as it is shown, so already turned the way its orientation says */
  width: number
  height: number
  orientation: number
  animated: boolean
  hidden: Hidden[]
  /** the file ends early, or does not follow its format */
  broken?: true
}

const ascii = (b: Buffer, from: number, length: number) => b.toString("latin1", from, from + length)

export function formatOf(b: Uint8Array): Format | undefined {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png"
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg"
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "gif"
  if (String.fromCharCode(...b.slice(0, 4), ...b.slice(8, 12)) === "RIFFWEBP") return "webp"
}

/** a camera's notes: a small tree of numbered fields */
function readExif(b: Buffer, hidden: Set<Hidden>) {
  let orientation = 1
  try {
    const little = ascii(b, 0, 2) === "II"
    const u16 = (at: number) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at))
    const u32 = (at: number) => (little ? b.readUInt32LE(at) : b.readUInt32BE(at))
    const known: Record<number, Hidden> = {
      0x010f: "device", 0x0110: "device", 0xa430: "person", 0xa431: "device", 0xa433: "device", 0xa434: "device", 0xa435: "device", 0x927c: "device",
      0x0132: "time", 0x9003: "time", 0x9004: "time", 0x013b: "person", 0x8298: "person", 0x9c9d: "person",
      0x0131: "software", 0x010e: "text", 0x9286: "text", 0x9c9b: "text", 0x9c9c: "text", 0x9c9e: "text", 0x9c9f: "text", 0x02bc: "editing", 0x83bb: "text",
    }
    const folder = (at: number, depth: number) => {
      const n = u16(at)
      for (let i = 0; i < n; i++) {
        const field = at + 2 + i * 12
        const tag = u16(field)
        if (tag === 0x0112) orientation = u16(field + 8)
        else if (tag === 0x8825) { if (u16(u32(field + 8)) > 0) hidden.add("gps") }
        else if (tag === 0x8769 && depth === 0) folder(u32(field + 8), 1)
        else if (known[tag]) hidden.add(known[tag])
      }
      return u32(at + 2 + n * 12)
    }
    if (folder(u32(4), 0)) hidden.add("thumb")
  } catch {
    // damaged notes are still notes
    hidden.add("text")
  }
  return orientation >= 1 && orientation <= 8 ? orientation : 1
}

type Piece = { from: number; to: number; name: string }

/** a file as its pieces, and where the picture ends */
function pieces(b: Buffer, format: Format): { list: Piece[]; end: number; whole: boolean } {
  const list: Piece[] = []
  if (format === "png") {
    let at = 8
    while (at + 12 <= b.length) {
      const to = at + 12 + b.readUInt32BE(at)
      if (to > b.length) return { list, end: b.length, whole: false }
      list.push({ from: at, to, name: ascii(b, at + 4, 4) })
      at = to
      if (list.at(-1)!.name === "IEND") return { list, end: at, whole: true }
    }
    return { list, end: b.length, whole: false }
  }
  if (format === "webp") {
    const end = Math.min(b.length, 8 + b.readUInt32LE(4))
    let at = 12
    while (at + 8 <= end) {
      const size = b.readUInt32LE(at + 4)
      const to = at + 8 + size + (size % 2)
      if (at + 8 + size > end) return { list, end, whole: false }
      list.push({ from: at, to: Math.min(to, end), name: ascii(b, at, 4) })
      at = to
    }
    return { list, end, whole: 8 + b.readUInt32LE(4) <= b.length }
  }
  if (format === "jpg") {
    let at = 2
    while (at + 2 <= b.length) {
      if (b[at] !== 0xff) return { list, end: b.length, whole: false }
      while (b[at + 1] === 0xff) at++
      const marker = b[at + 1]
      if (marker === 0xd9) return { list: [...list, { from: at, to: at + 2, name: "end" }], end: at + 2, whole: true }
      let to = at + 2 + b.readUInt16BE(at + 2)
      // the picture itself follows, up to the next real marker
      if (marker === 0xda) while (to + 1 < b.length && !(b[to] === 0xff && b[to + 1] !== 0 && b[to + 1] !== 0xff && !(b[to + 1] >= 0xd0 && b[to + 1] <= 0xd7))) to++
      list.push({ from: at, to: Math.min(to, b.length), name: marker.toString(16) })
      at = to
    }
    // some programs leave the end mark out
    const ends = b.length >= 2 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9
    return { list, end: b.length, whole: ends }
  }
  // gif: blocks one after another, each a chain of short runs
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
  const chain = (at: number) => {
    while (b[at]) at += b[at] + 1
    return at + 1
  }
  let at = 13 + table(b[10])
  while (at < b.length) {
    const kind = b[at]
    if (kind === 0x3b) return { list: [...list, { from: at, to: at + 1, name: "end" }], end: at + 1, whole: true }
    const to = kind === 0x21 ? chain(at + 2) : kind === 0x2c ? chain(at + 11 + table(b[at + 9])) : Number.NaN
    if (!(to <= b.length)) break
    list.push({ from: at, to, name: kind === 0x2c ? "image" : b[at + 1] === 0xfe ? "text" : b[at + 1] === 0xff && ascii(b, at + 3, 8) === "XMP Data" ? "xmp" : "part" })
    at = to
  }
  return { list, end: b.length, whole: false }
}

const PNG_NOTES = /^(tEXt|zTXt|iTXt|eXIf|tIME)$/
const iccOrBasic = (b: Buffer, p: Piece) => p.name === "e0" || p.name === "ee" || (p.name === "e2" && ascii(b, p.from + 4, 11) === "ICC_PROFILE")
const isNote = (b: Buffer, format: Format, p: Piece) =>
  format === "png" ? PNG_NOTES.test(p.name)
  : format === "webp" ? p.name === "EXIF" || p.name === "XMP "
  : format === "jpg" ? p.name === "fe" || (/^e[0-9a-f]$/.test(p.name) && !iccOrBasic(b, p))
  : p.name === "text" || p.name === "xmp"

export function look(bytes: Uint8Array): Look | undefined {
  const format = formatOf(bytes)
  if (!format) return undefined
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const hidden = new Set<Hidden>()
  let [width, height, orientation, animated, broken] = [0, 0, 1, false, false]
  try {
    const { list, end, whole } = pieces(b, format)
    broken = !whole
    if (whole && b.length > end) hidden.add("extra")
    if (format === "gif") {
      width = b.readUInt16LE(6)
      height = b.readUInt16LE(8)
      animated = list.filter((p) => p.name === "image").length > 1
      if (list.some((p) => p.name === "text")) hidden.add("text")
      if (list.some((p) => p.name === "xmp")) hidden.add("editing")
    }
    for (const p of list) {
      if (format === "png") {
        const data = p.from + 8
        if (p.name === "IHDR") [width, height] = [b.readUInt32BE(data), b.readUInt32BE(data + 4)]
        else if (p.name === "acTL") animated = true
        else if (p.name === "tIME") hidden.add("time")
        else if (p.name === "eXIf") orientation = readExif(b.subarray(data, p.to - 4), hidden)
        else if (/^(tEXt|zTXt|iTXt)$/.test(p.name)) {
          const key = ascii(b, data, 79).split("\0")[0].toLowerCase()
          hidden.add(key === "software" ? "software" : key.startsWith("xml:com.adobe") ? "editing" : /^(author|copyright)$/.test(key) ? "person" : /time|date/.test(key) ? "time" : "text")
        }
      } else if (format === "webp") {
        const data = p.from + 8
        if (p.name === "VP8X") {
          width = 1 + b.readUIntLE(data + 4, 3)
          height = 1 + b.readUIntLE(data + 7, 3)
          animated = (b[data] & 2) !== 0
        } else if (p.name === "VP8 " && !width) [width, height] = [b.readUInt16LE(data + 6) & 0x3fff, b.readUInt16LE(data + 8) & 0x3fff]
        else if (p.name === "VP8L" && !width) {
          const bits = b.readUInt32LE(data + 1)
          ;[width, height] = [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)]
        } else if (p.name === "EXIF") orientation = readExif(b.subarray(ascii(b, data, 4) === "Exif" ? data + 6 : data, p.to), hidden)
        else if (p.name === "XMP ") hidden.add("editing")
      } else if (format === "jpg") {
        const marker = Number.parseInt(p.name, 16)
        const data = p.from + 4
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) [height, width] = [b.readUInt16BE(data + 1), b.readUInt16BE(data + 3)]
        else if (p.name === "e1" && ascii(b, data, 4) === "Exif") orientation = readExif(b.subarray(data + 6, p.to), hidden)
        else if (p.name === "e1") hidden.add("editing")
        else if (p.name === "ed" || p.name === "fe") hidden.add("text")
        else if (isNote(b, format, p)) hidden.add("extra")
      }
    }
  } catch {
    broken = true
  }
  if (!width || !height) broken = true
  if (orientation > 4) [width, height] = [height, width]
  const order = Object.keys(HIDDEN) as Hidden[]
  return { format, width, height, orientation, animated, hidden: order.filter((k) => hidden.has(k)), ...(broken && { broken: true as const }) }
}

/** what could say something about a person. the name of a program does not */
export const telling = (hidden: Hidden[]) => hidden.filter((h) => h !== "software")

/** the same picture, bit for bit, without its notes. undefined when only drawing it again would do */
export function withoutNotes(bytes: Uint8Array): Buffer | undefined {
  const seen = look(bytes)
  if (!seen || seen.broken || seen.orientation !== 1) return undefined
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const { list } = pieces(b, seen.format)
  const start = seen.format === "png" ? 8 : seen.format === "webp" ? 12 : seen.format === "gif" ? 13 + (b[10] & 0x80 ? 3 * 2 ** ((b[10] & 7) + 1) : 0) : 2
  const parts = [Buffer.from(b.subarray(0, start)), ...list.filter((p) => !isNote(b, seen.format, p)).map((p) => Buffer.from(b.subarray(p.from, p.to)))]
  if (seen.format === "webp") {
    // its header says which notes there are, and how long the file is
    const flags = parts.find((p, i) => i > 0 && ascii(p, 0, 4) === "VP8X")
    if (flags) flags[8] &= ~(8 | 4)
    parts[0].writeUInt32LE(parts.reduce((n, p) => n + p.length, 0) - 8, 4)
  }
  return Buffer.concat(parts)
}
