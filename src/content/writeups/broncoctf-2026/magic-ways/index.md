---
title: Magic Ways
category: forensics
solved: 2026-12-29
written: 2026-12-29
challengeAuthor: ".tidalw"
difficulty: easy
tags: [png, magic-bytes, hexeditor, crc32, zlib, python]
description: repairing a corrupted PNG and recovering its height from IDAT
uid: practice:ovsgzbwzoyel
archive: true
date: 2026-12-29
---

>I rubbed this lamp and out came challenge.png. But, I can't open it for some reason. Help me out and maybe I'll grant you a wish (flag).
## checking the file

so we're given `challenge.png`, but apparently `file` doesn't think it's a PNG lol

```bash
file challenge.png
```

```text
challenge.png: data
```

so i checked the first 64 bytes with `xxd -l 64 challenge.png`

```text
00000000: dead beef 0000 0000 0000 000d 4948 4452  ............IHDR
00000010: 0000 01f4 0000 0000 0802 0000 0000 0000  ................
00000020: 0000 0019 3d49 4441 5478 9ced dd77 7c14  ....=IDATx...w|.
00000030: 65c2 07f0 996d d9be e9d9 f464 494f 2801  e....m.....dIO(.
```

we can already see `IHDR` and `IDAT`, which are chunks used in PNG files, but the first 8 bytes are definitely not a PNG signature

## fixing the magic bytes

opened the file using `hexeditor challenge.png` and replaced the first 8 bytes

```diff
- DE AD BE EF 00 00 00 00
+ 89 50 4E 47 0D 0A 1A 0A
```

then i used `pngcheck -v challenge.png` to see if anything else was broken

```text
chunk IHDR at offset 0x0000c, length 13: invalid image dimensions (500x0)
ERRORS DETECTED in challenge.png
```

ok so the signature wasn't the only problem, the height was literally 0

## fixing IHDR (attempt 1)

IHDR contains the image dimensions, bit depth, color type and a few other settings. the first 4 bytes of its data represent the width and the next 4 represent the height

| offset | bytes | meaning |
|---|---|---|
| `0x10–0x13` | `00 00 01 F4` | width = 500 |
| `0x14–0x17` | `00 00 00 00` | height = 0 |

we tried assuming the image was square first, so i changed the height to `00 00 01 F4` using hexeditor

running pngcheck again gave me another error

```text
  chunk IHDR at offset 0x0000c, length 13
    500 x 500 image, 24-bit RGB, non-interlaced
  CRC error in chunk IHDR (computed 44b448dd, expected 00000000)
ERRORS DETECTED in challenge.png
```

CRC is basically there to check if the contents of a chunk have changed. it covers the type and data, and since i just changed the height, the old CRC obviously isn't gonna match

but where exactly do we put it?

PNG chunks follow this structure

```text
length (4 bytes) | type (4 bytes) | data (length bytes) | CRC (4 bytes)
```

from pngcheck, the IHDR type starts at `0x0c` and its data is 13 bytes long. we can calculate the CRC offset by skipping the type and data

```python
>>> hex(0x0c + 4 + 13)
'0x1d'
>>> hex(0x1d + 3)
'0x20'
```

so i replaced the 4 bytes at `0x1d–0x20` with `44 B4 48 DD`, the computed CRC from pngcheck

```text
  chunk IHDR at offset 0x0000c, length 13
    500 x 500 image, 24-bit RGB, non-interlaced
  chunk IDAT at offset 0x00025, length 6461
    zlib: deflated, 32K window, default compression
  chunk IEND at offset 0x0196e, length 0
No errors detected in challenge.png (3 chunks, 99.1% compression).
```

except when i actually opened the image, the viewer said

```text
IDAT or fDAT chunk does not have enough data for image.
```

so even tho pngcheck reported no errors, there wasn't enough pixel data for a 500x500 image. our assumption about the height was wrong

## getting the height from IDAT

ok so instead of guessing the height again, why not just count how many rows are actually in the IDAT data?

we already know the width is 500 and the image is 24-bit RGB, meaning each pixel takes 3 bytes (one each for red, green and blue). since the image is non-interlaced, each row also has one extra byte at the beginning for the PNG filter type

```text
bytes per row = 1 + (500 * 3) = 1501
```

from the previous pngcheck output, the IDAT type starts at `0x25` and its data is 6461 bytes long. skipping the 4-byte type gives us `0x29`, which is where the compressed data starts

this is the `solve.py` i used to calculate the height

```python
import zlib

data = open("challenge.png", "rb").read()

idat = data[0x29:0x29 + 6461]

raw = zlib.decompress(idat)

print("Decompressed size:", len(raw))
print("Height:", len(raw) // 1501)
print("Remainder:", len(raw) % 1501)
```

### what the code does

`open("challenge.png", "rb").read()` reads the whole file as bytes (`rb` = read binary), so now we can access any byte in the file using its offset

```python
idat = data[0x29:0x29 + 6461]
```

this part is just slicing. remember that IDAT starts at `0x25`? that's where the letters `IDAT` are, not the actual compressed data

```python
>>> hex(0x25 + 4)
'0x29'
>>> hex(0x29 + 6461)
'0x1966'
```

so we're taking everything from `0x29` up to (but not including) `0x1966`. python doesn't include the ending index when slicing, which is nice bc that's exactly where the IDAT CRC starts

```python
raw = zlib.decompress(idat)
```

now we decompress those 6461 bytes using `zlib` and store the result in `raw`. we don't need to turn it into an actual image yet, we just need to know how many bytes there are

but why 1501 tho?

```text
one row: [filter byte] [R G B] [R G B] ... [R G B]
                       <------- 500 pixels ------->
```

each pixel has 3 bytes bc this is a 24-bit RGB image (8 bits each for red, green and blue). so 500 pixels take up 1500 bytes, plus that one filter byte at the start of every row

```python
print("Decompressed size:", len(raw))
print("Height:", len(raw) // 1501)
print("Remainder:", len(raw) % 1501)
```

`len(raw)` tells us the total number of decompressed bytes, `//` gives us the number of whole rows and `%` tells us if there are any bytes left over

here's what i got when i ran `python3 solve.py`

```text
Decompressed size: 300200
Height: 200
Remainder: 0
```

300200 / 1501 = 200 exactly, no leftover bytes. so the height was 200 this whole time

this script is specific to our file btw, the offsets and row size would be different for another PNG. if there are multiple IDAT chunks, we'd need to join their data before decompressing, and interlaced images need a different row calculation

## fixing IHDR again

```python
>>> hex(200)
'0xc8'
```

went back to hexeditor and changed the height at `0x14–0x17` again

```diff
- 00 00 01 F4
+ 00 00 00 C8
```

and ofc the CRC we fixed earlier was no longer valid

```text
  chunk IHDR at offset 0x0000c, length 13
    500 x 200 image, 24-bit RGB, non-interlaced
  CRC error in chunk IHDR (computed 917b84bf, expected 44b448dd)
ERRORS DETECTED in challenge.png
```

same process as before, replaced the CRC at `0x1d–0x20` with the new computed value

```diff
- 44 B4 48 DD
+ 91 7B 84 BF
```

opened the image again after fixing the CRC, and this time it worked

## flag

```text
bronco{wh4t_ar3_mag1c_byt3s}
```
