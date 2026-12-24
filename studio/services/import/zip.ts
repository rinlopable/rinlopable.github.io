/*
  A small zip reader for write-ups and their pictures. Everything stays in memory:
  an entry's name is never used to write a file. Anything unusual refuses the whole
  zip, so you never get half of one without knowing.
*/
import { inflateRawSync } from "node:zlib"
import { Invalid } from "../backup"

export const IS_ZIP = /\.zip$/i
const MAX_ENTRIES = 200
const MAX_UNPACKED = 100 * 1024 * 1024
const WANTED = /\.(md|markdown|png|jpe?g|gif|webp)$/i
/** what a computer adds on its own. left out without a word */
const JUNK = /(^|\/)(__MACOSX\/|\.[^/]*(\/|$)|Thumbs\.db$|desktop\.ini$)/i

export type Entry = { name: string; bytes: Uint8Array }

export function unzip(zipName: string, data: Uint8Array): Entry[] {
  const no = (why: string) => new Invalid(`“${zipName}” ${why}. nothing was imported`)
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const damaged = () => no("is damaged")

  // the list of files sits at the end, after at most 64 KB of comment
  let end = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw no("is not a zip, or is cut off")
  const count = b.readUInt16LE(end + 10)
  const start = b.readUInt32LE(end + 16)
  if (count === 0xffff || start === 0xffffffff) throw no("is a zip64. make a smaller, ordinary zip")

  const found: { name: string; method: number; crc: number; packed: number; size: number; at: number }[] = []
  let at = start
  let total = 0
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw damaged()
    const flags = b.readUInt16LE(at + 8)
    const method = b.readUInt16LE(at + 10)
    const crc = b.readUInt32LE(at + 16)
    const packed = b.readUInt32LE(at + 20)
    const size = b.readUInt32LE(at + 24)
    const length = b.readUInt16LE(at + 28)
    const mode = b.readUInt32LE(at + 38) >>> 16
    const local = b.readUInt32LE(at + 42)
    const raw = b.subarray(at + 46, at + 46 + length)
    let name: string
    try {
      name = new TextDecoder("utf-8", { fatal: true }).decode(raw)
    } catch {
      name = raw.toString("latin1")
    }
    at += 46 + length + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32)

    if (name.startsWith("/") || name.includes("\\") || /^[a-z]:/i.test(name) || name.split("/").includes("..") || /\p{Cc}/u.test(name)) throw no(`has a file that points outside of it (${name.slice(0, 60)})`)
    if ((mode & 0xf000) === 0xa000) throw no(`has a link in it (${name.slice(0, 60)})`)
    if (name.endsWith("/") || JUNK.test(name)) continue
    if (flags & 1) throw no("has a password. zip it without one")
    if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw no("is a zip64. make a smaller, ordinary zip")
    if (method !== 0 && method !== 8) throw no(`packs ${name.slice(0, 60)} in a way studio cannot read. make an ordinary zip`)
    if (!WANTED.test(name)) throw no(`has a file that is not markdown or a picture (${name.slice(0, 60)}). take it out and zip again`)
    total += size
    if (total > MAX_UNPACKED) throw no("unpacks to more than 100 MB")
    found.push({ name, method, crc, packed, size, at: local })
    if (found.length > MAX_ENTRIES) throw no(`has more than ${MAX_ENTRIES} files`)
  }

  return found.map(({ name, method, crc, packed, size, at }) => {
    if (at + 30 > b.length || b.readUInt32LE(at) !== 0x04034b50) throw damaged()
    const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28)
    if (from + packed > b.length) throw damaged()
    const body = b.subarray(from, from + packed)
    let bytes: Buffer
    try {
      // never more than it says: a small zip cannot turn into gigabytes
      bytes = method === 0 ? body : inflateRawSync(body, { maxOutputLength: Math.max(size, 1) })
    } catch {
      throw damaged()
    }
    if (bytes.length !== size || Bun.hash.crc32(bytes) !== crc) throw damaged()
    return { name, bytes: new Uint8Array(bytes) }
  })
}
