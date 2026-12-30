---
title: Emojibius
category: crypto
solved: 2026-12-30
written: 2026-12-30
challengeAuthor: ".tidalw"
difficulty: easy
tags: [polybius-square, substitution, emoji, python]
description: decoding emoji pairs using a table hidden in plain sight
archive: true
uid: practice:fftuiyhwykfv
date: 2026-12-30
---

>Our intelligence agency has intercepted a strange transmission. It looks like Gen-Z developed a new language. We found a cryptic image of an elderly person on a nearby server?? Can you recover the secret message?
>
>Hint: Sometimes you can tell what's written all over someone's face.
## checking the files

we're given two files, `artifact.png` and `intercepted_signals.txt`

```bash
cat intercepted_signals.txt
```

```text
🍎🍎 🍎🦊 🍎🍐 🍎🐶 🍎🎈 🍎🍐 🦊🍎 🦊🦊 🦊🍐 🦊🐶 🦊🎈 🍐🍎 🍐🦊 🍐🍐 🍎🦊 🍐🍐 🍎🎈 🍎🦊 🍐🍎 🍎🐶 🍐🐶 🍐🎈 🐶🍎
```

there are only 5 different emojis and they're always grouped in pairs. 5 × 5 gives us 25 possible combinations, which looks a lot like a Polybius square

## finding the key

opened the image using `xdg-open artifact.png` and well, the key was literally written all over someone's face LMAO

![the emoji order and character grid highlighted](./assets/artifact-annotated.webp)

![close-up of the character grid](./assets/grid-detail.webp)

the emojis on the forehead tell us their order, while the characters on the cheek form a custom 5x5 grid. there's an extra mark to the right of the last row, but we only need the five columns corresponding to our five emojis

| | 🍎 | 🦊 | 🍐 | 🐶 | 🎈 |
|---|---|---|---|---|---|
| 🍎 | b | r | o | n | c |
| 🦊 | { | e | m | 0 | j |
| 🍐 | 1 | s | _ | g | 3 |
| 🐶 | } | a | d | f | h |
| 🎈 | i | k | l | p | q |

## method 1 — manual decoding

first emoji = row, second emoji = column

for example, 🍎🦊 means the first row and second column, which gives us `r`

| pair | character |
|---|---|
| 🍎🍎 | b |
| 🍎🦊 | r |
| 🍎🍐 | o |
| 🍎🐶 | n |
| 🍎🎈 | c |
| 🍎🍐 | o |

and we already have `bronco`, so the coordinates make sense

i tried decoding the whole thing manually and ended up with `bronco{em0j1s_r_cr1rg3}` at first. turns out i misread 🍎🐶 as `r` instead of `n`

23 pairs later my eyes were actually suffering lol, so let's automate this instead

## method 2 — python

```python
data = open("intercepted_signals.txt").read()

emoji = ["🍎", "🦊", "🍐", "🐶", "🎈"]

table = [
    "bronc",
    "{em0j",
    "1s_g3",
    "}adfh",
    "iklpq"
]

flag = ""

for pair in data.split():
    row = emoji.index(pair[0])
    col = emoji.index(pair[1])
    flag += table[row][col]

print(flag)
```

### understanding the loop

`data.split()` separates the ciphertext into individual emoji pairs, so the loop takes one pair at a time

say we're currently decoding 🍎🦊

```python
pair = "🍎🦊"
```

`pair[0]` is 🍎 and `pair[1]` is 🦊. we use `.index()` to find their positions in the emoji list

```python
row = emoji.index(pair[0])  # 0
col = emoji.index(pair[1])  # 1
```

remember that Python indexing starts at 0, not 1

```python
table[0]     # "bronc"
table[0][1]  # "r"
```

so `table[row][col]` first selects the row, then selects a character from that row. pretty much like accessing a 2D array, except our rows are strings

`flag += table[row][col]` appends that character to the flag. repeat for every pair and we're done

```bash
python3 solve.py
```

## flag

```text
bronco{em0j1s_r_cr1ng3}
```

## takeaway

if a ciphertext uses five different symbols in pairs, check whether it's using Polybius square coordinates. the symbols don't have to be numbers, and the table doesn't have to follow the alphabet either

also pls automate repetitive lookups before your eyes give up :D
