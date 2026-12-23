/*
  The desktop icon is the site's own pixel cat, drawn from CatArt.astro, without
  the heart, the floor shadow and the face it only makes when petted.
*/
import sharp from "sharp"

export const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

/** the cat alone, one pixel for one unit of the drawing, trimmed and squared */
export async function catPixels(astro: string) {
  const svg = astro.match(/<svg[\s\S]*<\/svg>/)?.[0]
  if (!svg) throw new Error("the cat's drawing was not found")
  const still = svg
    .replace(/<g class="cat-heart">[\s\S]*?<\/g>/, "")
    .replace(/<g class="cat-happy-eyes">[\s\S]*?<\/g>/, "")
    .replace(/<path\s+fill="#9d88c5"\s+opacity=".17"[\s\S]*?\/>/, "")
    .replace(/<slot[^>]*\/>/g, "")
    .replace("<svg", '<svg width="48" height="52"')
  const drawn = await sharp(Buffer.from(still)).trim().png().toBuffer()
  const { width = 0, height = 0 } = await sharp(drawn).metadata()
  const side = Math.max(width, height)
  const left = Math.floor((side - width) / 2)
  const top = Math.floor((side - height) / 2)
  const png = await sharp(drawn)
    .extend({ left, right: side - width - left, top, bottom: side - height - top, background: "#00000000" })
    .png()
    .toBuffer()
  return { png, side }
}

/** whole multiples keep every pixel square. under the drawing's own size it has to be smoothed */
export async function catAt(cat: { png: Buffer; side: number }, size: number) {
  const times = Math.floor(size / cat.side)
  if (times < 1) return sharp(cat.png).resize(size, size, { kernel: "mitchell" }).png().toBuffer()
  const big = await sharp(cat.png).resize(cat.side * times, cat.side * times, { kernel: "nearest" }).png().toBuffer()
  const rest = size - cat.side * times
  const before = Math.floor(rest / 2)
  return sharp(big).extend({ left: before, right: rest - before, top: before, bottom: rest - before, background: "#00000000" }).png().toBuffer()
}

/** a classic bitmap entry, which the old compiler and every part of windows read */
async function bitmap(png: Buffer, size: number) {
  const rgba = await sharp(png).ensureAlpha().raw().toBuffer()
  const head = Buffer.alloc(40)
  head.writeUInt32LE(40, 0)
  head.writeInt32LE(size, 4)
  head.writeInt32LE(size * 2, 8)
  head.writeUInt16LE(1, 12)
  head.writeUInt16LE(32, 14)
  const colour = Buffer.alloc(size * size * 4)
  const rowBytes = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(rowBytes * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      const to = ((size - 1 - y) * size + x) * 4
      colour[to] = rgba[from + 2]
      colour[to + 1] = rgba[from + 1]
      colour[to + 2] = rgba[from]
      colour[to + 3] = rgba[from + 3]
      if (rgba[from + 3] === 0) mask[(size - 1 - y) * rowBytes + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  return Buffer.concat([head, colour, mask])
}

export async function ico(cat: { png: Buffer; side: number }) {
  const images = await Promise.all(SIZES.map(async (size) => {
    const png = await catAt(cat, size)
    return { size, data: size < 256 ? await bitmap(png, size) : png }
  }))
  const table = Buffer.alloc(6 + 16 * images.length)
  table.writeUInt16LE(1, 2)
  table.writeUInt16LE(images.length, 4)
  let offset = table.length
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    table.writeUInt8(size % 256, at)
    table.writeUInt8(size % 256, at + 1)
    table.writeUInt16LE(1, at + 4)
    table.writeUInt16LE(32, at + 6)
    table.writeUInt32LE(data.length, at + 8)
    table.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([table, ...images.map((i) => i.data)])
}
