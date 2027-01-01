---
title: Suspicious-Remix
category: forensics
solved: 2027-01-01
written: 2027-01-01
challengeAuthor: blunderous_wonders
difficulty: beginner
tags: [audio-steganography, spectrogram, audacity, sonic-visualiser]
coverAlt: the hidden letters at the top of the Sonic Visualiser spectrogram
archive: true
uid: practice:vxtzbupdlhoe
date: 2027-01-01
---

>So there's this guy SG who just sent me a copy of their new remix. Knowing what they are like with their remixes, I don't trust it, in more ways than one. Whatever remix, I always feel like they modified the audio specifically for me somehow. Maybe you should have a listen.
>
>format: bronco{__}

there was a song playing but i could hear another weird sound in the background

[the challenge](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/tree/main/Challenges/Forensics/Suspicious-Remix) gave us a file called `sg_remix.wav`. the description also hinted that SG had modified the audio somehow, so i opened it in Audacity to see if there was anything hidden in it

![the stereo waveform in Audacity](./assets/waveform.webp)

a waveform shows how the amplitude of the audio changes over time. i wanted to see which frequencies were present at different points in the song, so i switched to the spectrogram through the track menu (... → Track visualization → Spectrogram)

![the first spectrogram with the strange pattern highlighted](./assets/first-spectrogram.webp)

there was a very structured pattern at the top from around 14 to 39 seconds

## i thought it was binary at first

i zoomed in on the suspicious part and focused on frequencies from 15 to 24 kHz. the file has a sample rate of 48 kHz so 24 kHz is the highest frequency we can represent (the Nyquist frequency)

![the 15–24 kHz view showing only part of each letter](./assets/audacity-15khz.webp)

we thought the two levels of horizontal lines could represent 0 and 1, or that the different lengths might mean dots and dashes

but then i started seeing actual letters?? i could already make out `THE FLAG IS THE RELE...` but the rest was kinda hard to read

the problem was the frequency range. by starting at 15 kHz we were cutting off the bottom of the letters, which made them look like a bunch of lines. i lowered the minimum to around 10 kHz and zoomed in again

![the same pattern with the lower part of the letters visible](./assets/audacity-10khz.webp)

now we can see the horizontal strokes at the bottom too. there wasn't anything to convert to binary or Morse code lol

## trying sonic visualiser

Audacity worked, but i wanted to see the whole thing without having to keep scrolling

```bash
sudo apt install sonic-visualiser
sonic-visualiser sg_remix.wav
```

i added a spectrogram layer (Layer → Add Spectrogram), zoomed into the part with the text and used these settings

| setting | value |
| --- | --- |
| color | Green |
| scale | dB |
| window size | 1024 |
| overlap | 50% |
| bins | All Bins |
| frequency scale | Log |
| visible time | 11.754–43.370 s |

![the complete sentence and the settings in Sonic Visualiser](./assets/sonic-visualiser.webp)

![close-up of the text embedded above the music](./assets/hidden-message.webp)

the full message was:

> THE FLAG IS THE RELEASE YEAR OF THE SONG THE LYRICS ARE FROM

i had already looked up a line from the lyrics while solving this in Audacity and it was Rick Astley's *Never Gonna Give You Up*. ofc it was a rickroll 😭

the song was released in 1987, which also matches the [official solution](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/blob/main/Challenges/Forensics/Suspicious-Remix/solution.md)

`bronco{1987}`

## another way with sox

i also found a [write-up on CTF Base](https://ctfbase.com/writeup/20260712_broncoctf2026_suspicious_remix) that uses SoX to export a spectrogram directly from the terminal. i haven't tried this one myself yet

```bash
sudo apt install sox
sox sg_remix.wav -n remix 1,2 trim 13 26 rate 48k spectrogram -z 80 -x 2000 -o fulltext.png
```

`remix 1,2` combines both audio channels, `trim 13 26` takes 26 seconds starting at second 13, and the spectrogram is exported as a PNG with an 80 dB dynamic range and 2000 pixels along the time axis

i'd probably just open Sonic Visualiser first next time tho
