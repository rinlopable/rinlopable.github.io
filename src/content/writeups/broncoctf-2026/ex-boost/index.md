---
title: EX-BOOST
category: forensics
solved: 2027-01-01
written: 2027-01-01
challengeAuthor: blunderous_wonders
difficulty: beginner
tags: [steganography, bit-planes, stegonline]
coverAlt: Tiger, Snake and Crane with their red, green and blue heat bars
archive: true
uid: practice:ntryyfhgwdxo
date: 2027-01-01
---

>Lost Judgment has been one of my favorite visuals in the Yakuza Series, especially the styles and their colors. As much as Fully Baked loves Boxer, I much prefer the RGB trifecta.
>
>But what's with the heat bar amount on each style? Are they trying to tell me something?
>
>format: bronco{}, if you find multiple parts, no spaces.

i got the RGB part pretty quickly but what was i supposed to do with 0.5 of a bar 😭

[EX-BOOST](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/tree/main/Challenges/Forensics/EX%20Boost) gave us 3 images from Lost Judgment. the two things that stood out to me in the description were “RGB trifecta” and the question about the heat bars

![Tiger, Snake and Crane from left to right. the bars wrap around each icon](./assets/styles.png)

i counted 0.5 for Tiger, 3 for Snake and 4 for Crane at first. then i looked at the ends of the bars again. Tiger has a bit of red in the first one and Snake’s third bar isn’t full either

so what if we only count the **fully filled bars**?

| file | color | full bars |
| --- | --- | ---: |
| Tiger.png | red | 0 |
| Snake.png | green | 2 |
| Crane.png | blue | 4 |

## what does red 0 even mean?

say we zoom in on one pixel and its color is `RGB(173, 84, 210)`. those are the amounts of red, green and blue in that one pixel. each goes from 0 to 255 and fits in 8 bits

| channel | value | binary |
| --- | ---: | --- |
| red | 173 | `10101101` |
| green | 84 | `01010100` |
| blue | 210 | `11010010` |

for Tiger we only care about the red part. the **0** in `Red 0` tells us which bit of 173 to look at. we count from the right starting at 0

| bit position | 7 | 6 | 5 | 4 | 3 | 2 | 1 | **0** |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| red (173) | 1 | 0 | 1 | 0 | 1 | 1 | 0 | **1** |

so we got a single `1` from one pixel. how do we get a whole image out of that tho?

imagine a tiny 3 × 3 image where the only two colors are `RGB(172, 84, 210)` and `RGB(173, 84, 210)`. they look almost identical, but look at the last bit of red

- 172 → 1010110**0**
- 173 → 1010110**1**

now we do the same thing for all 9 pixels. we keep each bit in the same spot as its pixel and draw a white square for 0 and a black one for 1

| red values | last bit of each value | Red 0 |
| :---: | :---: | :---: |
| `173 173 173` | `1 1 1` | ⬛⬛⬛ |
| `172 173 172` | `0 1 0` | ⬜⬛⬜ |
| `172 173 172` | `0 1 0` | ⬜⬛⬜ |

there’s a T in there and we only had to change red by 1 to draw it

that whole black and white image is a **bit plane**. for `Green 2` we’d do the same thing with the third bit from the right of every green value. for `Blue 4` it’s the fifth bit from the right of every blue value

## back to Tiger

i uploaded `Tiger.png` to [StegOnline](https://georgeom.net/StegOnline/upload), clicked **Browse Bit Planes** and went to `Red 0`. i could actually read `F33L` in there??

so i did the same for `Snake.png` on `Green 2` and `Crane.png` on `Blue 4`. here’s what the last one looked like

![StegOnline showing Blue 4 selected and H34T in the preview](./assets/blue-4.png)

the description also gave us the order to put them in. RGB again lol

![the three bit planes in RGB order read F33L, TH3 and H34T](./assets/planes.png)

`bronco{F33LTH3H34T}`
