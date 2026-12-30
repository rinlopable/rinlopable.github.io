---
title: Bundle 99
category: forensics
solved: 2026-12-30
written: 2026-12-30
challengeAuthor: yoshie
difficulty: medium
tags: [zip, png, metadata, exiftool, krita]
uid: practice:nrchocugqmmj
archive: true
date: 2026-12-30
---

>Yoshie found this random file laying around. Do you have any idea what this "bundle" is?
>
>Apparantely someone told him it's the 99th bundle of brushes?
>
>What is that supposed to mean...
>
>P.S. This challenge can be solved without downloading any software, but you'll have to hunt for a way to run the related program online and send the bundle to it.

## checking the file

we're given a file called `Bundle_99` with no extension, so naturally the first thing i did was check its actual file type

```bash
file Bundle_99
```

```text
Bundle_99: Zip data (MIME type "application/x-krita-resourcebundle"?)
```

apparently it's a Krita resource bundle, which is basically a ZIP archive containing drawing resources

```bash
unzip -l Bundle_99
```

```text
mimetype
paintoppresets/Brush 99.kpp
preview.png
META-INF/manifest.xml
meta.xml
```

## extracting the bundle

```bash
unzip Bundle_99 -d extracted
cd extracted
cat meta.xml
xdg-open preview.png
```

nothing particularly useful in the bundle metadata, just a description about 99 bundles of brushes on the wall

![the preview image](./assets/preview.webp)

and the preview is literally an emoji laughing at me LMAO

## investigating the brush

```bash
file "paintoppresets/Brush 99.kpp"
```

```text
paintoppresets/Brush 99.kpp: PNG image data, 200 x 200, 8-bit/color RGBA, non-interlaced
```

so the brush preset is actually stored in PNG format. i made a copy with the png extension and opened it

```bash
cp "paintoppresets/Brush 99.kpp" brush.png
xdg-open brush.png
```

![the brush preset thumbnail](./assets/brush.webp)

just a pencil thumbnail, nothing suspicious visually

## checking the metadata

```bash
exiftool brush.png
pngcheck -v brush.png
```

pngcheck shows something interesting

```text
chunk zTXt at offset 0x0003a, length 1650, keyword: preset
chunk tEXt at offset 0x006b8, length 11, keyword: version
```

`zTXt` stores compressed text inside a PNG using zlib. exiftool automatically decompresses it for us, so there's no need to write a script

inside the massive `Preset` metadata field, there's a brush definition containing this

```xml
<Brush font="Segoe UI,9,-1,5,50,0,0,0,0,0" spacing="0.2" pipe="false" type="kis_text_brush" BrushVersion="2" text="bronco{1m4n4rt15ttru5t}"/>
```

turns out it's a text brush and the text itself is the flag lol

## extracting just the flag

instead of reading that entire wall of XML, we can use grep

```bash
exiftool brush.png | grep -o 'bronco{.*}'
```

`-o` prints only the matching text and `.*` matches any number of characters. this is the short version, but it can match too much if there are more closing braces on the same line

for a more precise match we can use

```bash
exiftool brush.png | grep -oE 'bronco\{[^}]+\}'
```

`[^}]+` matches one or more characters that aren't a closing brace

these are shortcuts for extracting the flag already visible in the exiftool output

## flag

```text
bronco{1m4n4rt15ttru5t}
```

## takeaway

file extensions aren't always a reliable way to identify a file, and PNGs can contain way more than just pixels

also exiftool + grep is such a useful combo for forensics, no python needed for this one hehe
