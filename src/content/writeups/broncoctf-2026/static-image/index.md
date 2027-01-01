---
title: Static Image
category: forensics
solved: 2027-01-01
written: 2027-01-01
challengeAuthor: shwhale
difficulty: easy
tags: [video-forensics, ffmpeg, imagej, frame-differencing]
description: reading the hidden characters manually in VLC, then finding a much cleaner way to recover them using FFmpeg and Fiji
coverAlt: the recovered flag arranged in a 5 by 5 montage
archive: true
uid: practice:dyahdssuasgi
date: 2027-01-01
---

>It's not often that you do static analysis outside of rev, is it?

## wait... there's text in the static??

soo we're given a video called `static.mp4`, and at first it literally just looks like TV static lol

but when i watched it in VLC i noticed somethinggg, there were letters appearing at certain points?? some were orange and pretty clear, while others were barely visible bc of all the noise T__T

## method 1: the manual way (VLC)

my actual solve was literally just speeding up the video in VLC and trying to read the letters one by one WKWKWK

some of the letters were really clear in orange, so i wrote them down in the order they appeared. the others were kinda hard to read tho, especially when they blended into the static

i did manage to get the flag this way :)) but omg trying to read some of those characters was painful 😭

## method 2: a much nicer way with FFmpeg + Fiji

anywayyy since the manual way was kinda annoying, i wanted to see if we could just get rid of the noise and have all the characters laid out in one image instead (also preferably without writing any scripts hehe)

let's start with the metadata

```bash
ffprobe -hide_banner static.mp4
```

we get this

```text
Duration: 00:00:25.00, start: 0.000000, bitrate: 18714 kb/s
Stream #0:0[0x1](und): Video: mpeg4 (Simple Profile) (mp4v / 0x7634706D), yuv420p, 300x300 [SAR 1:1 DAR 1:1], 18712 kb/s, 60 fps, 60 tbr, 15360 tbn (default)
```

`ffprobe` basically tells us what's inside the video without modifying anything. a few things we care about here:

- the video is 25 seconds long
- each frame is a 300 by 300 pixel image
- the video plays at 60 frames per second (FPS)
- there is only a video stream, no separate audio stream in the output

sooo how many images are actually inside this video?

$$
25 \times 60 = 1500
$$

yep, 1500 images. instead of dealing with the video as a whole, we can work with each of these frames individually :)

## getting all 1500 frames out

first let's extract the frames using FFmpeg so we can work with them in Fiji later

```bash
mkdir -p frames
ffmpeg -i static.mp4 -vf format=gray frames/%04d.png
```

a little breakdown of the command bc it might look confusing at first

| part | meaning |
|---|---|
| `mkdir -p frames` | creates a folder called `frames`; `-p` also allows it to already exist |
| `ffmpeg` | the tool that decodes the video |
| `-i static.mp4` | sets the input video |
| `-vf format=gray` | applies a video filter to convert the frames to grayscale |
| `frames/%04d.png` | saves each frame as a numbered PNG with at least four digits |

`%04d` is just a format for naming the files! `d` means an integer and `04` means we want at least 4 digits, filling the empty spaces with zeros. so instead of a bunch of weirdly named PNGs, we get this

```text
frames/
    0001.png
    0002.png
    0003.png
    ...
    1500.png
```

but why grayscale when the letters i saw were orange??

well, all we need for this method is how much the brightness of each pixel changes. with grayscale, each pixel is just a single value from 0 (black) to 255 (white), instead of 3 separate RGB values. much easier to work withhh

## time for Fiji!!

Fiji is basically ImageJ with a bunch of image processing tools already included. i got the Linux x64 version with the bundled JDK from [the Fiji download page](https://imagej.net/software/fiji/downloads)

ofc Kali had to give me an error while extracting it first T__T (something about dangerous link paths in the bundled Java files)

![archive manager extraction warning](./assets/extract-error.png)

but extracting the official ZIP with `unzip` into a new folder worked just fineee

```bash
cd ~/Downloads
mkdir -p ~/apps/fiji-install
unzip -q fiji-latest-linux64-jdk.zip -d ~/apps/fiji-install
cd ~/apps/fiji-install/Fiji
./fiji-linux-x64
```

once Fiji opened, i went to `File > Import > Image Sequence` and selected the folder containing my PNGs

![image sequence import settings](./assets/import-settings.png)

- start: 1
- count: 1500
- step: 1
- scale: 100%
- sort names numerically: checked
- use virtual stack: unchecked
- open as separate images: unchecked

now we have an **image stack**!! think of it as a bunch of images stacked on top of each other. each image is called a slice, so in our case 1 slice = 1 video frame

instead of having to open 1500 separate windows (imagine T__T), we can just move the slider to see the other frames, or do calculations on the whole stack at once

## getting rid of the static (frame differencing)

okayy here's the interesting part

on their own the frames are mostly noise, but what if 2 frames have the same noise in the background and only the pixels inside a letter actually change? we can compare those two frames, get rid of whatever stayed the same and hopefully be left with the letter!

for this video, comparing frames that are 2 positions apart worked really well. just to show why that works, here's a little check done on the original video after the GUI solve (not something you have to calculate yourself to solve this)

| comparison | mean absolute brightness difference in the top 50 rows |
|---|---:|
| frame 34 vs frame 35 | 122.96 |
| frame 34 vs frame 36 | 0.06 |

look at that difference!! the brightness values go from 0 to 255, so an average difference of 0.06 in the top 50 rows basically means that part of frames 34 and 36 is the same. meanwhile, in the middle 150 x 150 area, the average difference is 92.14

so the background can stay the same while the letter changes. not every pair that's 2 apart will show a letter tho, some of them are still blank or noisy

nowww how do we compare 1498 pairs without doing that manually?

we can make 2 smaller stacks from our original one

go to `Image > Stacks > Tools > Make Substack`

![substack maker dialog](./assets/substack-maker.png)

in the slices box, enter

```text
1-1498
```

leave both checkboxes unchecked, so the frames are copied into a new stack without deleting anything from the original

then click on the **original stack** again, open Make Substack again and enter

```text
3-1500
```

why `1-1498` and `3-1500` specifically??

we need the stacks to contain the same number of frames, but stack B has to start 2 frames later than stack A. since frame 1500 is our last frame, frame 1498 is the last one that has another frame 2 positions after it

| slice in new stacks | stack A: 1–1498 | stack B: 3–1500 |
|---|---:|---:|
| 1 | frame 1 | frame 3 |
| 2 | frame 2 | frame 4 |
| 3 | frame 3 | frame 5 |
| 4 | frame 4 | frame 6 |
| ... | ... | ... |
| 1498 | frame 1498 | frame 1500 |

see the pattern? each row is one pair we want to compare, so Fiji can now do all of them for us hehe

i opened `Process > Image Calculator`

![image calculator with both substacks visible before choosing the operation](./assets/image-calculator.png)

these are the settings i used:

| setting | value |
|---|---|
| Image1 | Substack (1-1498) |
| Operation | Difference |
| Image2 | Substack (3-1500) |
| Create new window | checked |
| 32-bit (float) result | unchecked |

click OK and choose to process the entire stack

soooo what does Difference actually do?

it takes a pixel from one frame and a pixel at the exact same position in the other frame, then calculates the absolute difference between their brightness values

$$
D_i(x,y)=|F_i(x,y)-F_{i+2}(x,y)|
$$

where:

- $F_i(x,y)$ is the brightness of a pixel at coordinate $x,y$ in frame $i$
- $F_{i+2}(x,y)$ is the brightness at the same coordinate two frames later
- $D_i(x,y)$ is the corresponding pixel in the output difference image

for exampleee

| pixel in frame A | pixel in frame B | absolute difference |
|---:|---:|---:|
| 0 | 0 | 0 (black) |
| 255 | 255 | 0 (black) |
| 0 | 255 | 255 (white) |
| 255 | 0 | 255 (white) |
| 100 | 105 | 5 (almost black) |

see how 0 and 255 give us the same difference as 255 and 0? that's why we use the absolute difference, so it doesn't matter which frame is brighter

if a pixel in the noise stays the same, it becomes black. if it changes a lot, it becomes white (or at least brighter). this is done for every pixel in both frames, so all the matching background noise disappears and we're left with the letter

![the letter b clearly visible in the difference stack at slice 34](./assets/difference-frame.png)

OMG we can actually see the b now 😭

## but why is the b showing up so many times??

when i moved the slider the b kept showing up over and over again lol. which makes sense bc we still have 1498 frames

remember the 60 FPS from ffprobe? if a letter is displayed for 1 second, that means 60 frames belong to that letter. doesn't mean the letter has to be readable in every single one of those 60 frames tho

so what if we just take 1 frame from every second instead of trying to read them all?

i could see a really clear b at frame 34 (and at 37 too), so i chose 34 as the starting point. assuming there's one letter per second, the next letter should be clear 60 frames later, then another 60 after that

i selected the **Result of Substack (1-1498)** window (the difference stack, not the original video stack), opened Make Substack again and used

```text
34-1498-60
```

this is Fiji's `start-end-increment` format, aka

| value | meaning |
|---|---|
| 34 | start at a slice where the first letter is clear |
| 1498 | stop at or before the final slice of the difference stack |
| 60 | advance 60 slices after each selected image |

so we take frame 34, 94, 154, 214, 274, etc until 1474. in math terms it's just

$$
s_k = 34 + 60k, \qquad k=0,1,\ldots,24
$$

and how many frames does that give us?

$$
\left\lfloor\frac{1498-34}{60}\right\rfloor+1=25
$$

25 imagesss!! the floor brackets round down bc we can't take a fraction of a frame or go past the last one

btw 34 isn't a magic number LOL. it was just a frame where i could actually see the b clearly. and 60 was a guess based on the FPS and the possibility of 1 character per second, so we still need to check if it works

for a different video, i'd check the FPS first, look at where the letters change, then compare those frame numbers to work out the interval

## anddd the montage

we now have 25 images!! we can finally put them all together instead of scrolling through another stack :)

go to `Image > Stacks > Make Montage`

i used these settings

| setting | value |
|---|---:|
| Columns | 5 |
| Rows | 5 |
| Scale factor | 0.5 |
| Increment | 1 |
| Border width | 2 |

Make Montage basically takes the images and puts them into a grid from left to right, top to bottom. 5 x 5 = 25, so everything fits perfectly!!

the 0.5 scale makes each 300 x 300 image into a 150 x 150 tile, and the border separates the letters. also the increment here is 1, NOT 60 again, bc we've already done the sampling earlier. our new stack only has the 25 frames we actually need

![all 25 recovered characters arranged in a 5 by 5 montage](./assets/montage.png)

LOOK AT HOW CLEAN THAT IS OMG T__T

everything's there in order and i don't have to suffer through the orange letters in VLC anymore WKWKWK

## flag

```text
bronco{n0w_th4ts_dyn4m1c}
```
