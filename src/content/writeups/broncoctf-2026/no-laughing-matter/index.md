---
title: No Laughing Matter
category: crypto
solved: 2026-12-30
written: 2026-12-30
challengeAuthor: yoshie
difficulty: Beginner
tags: [binary, ascii, encoding, cyberchef, python]
description: decoding a bunch of AHs into binary
uid: practice:jdgxijeubdui
archive: true
date: 2026-12-30
---

## challenge

> You see, that's not funny.

we're given a file called `aha.txt`, which contains a bunch of As and Hs

there are only two different characters and they're grouped into 8 characters each, so my first thought was binary

8 bits = 1 byte, which can represent an ASCII character

now we just need to figure out which one is 0 and which one is 1

## method 1 — cyberchef

i initially tried replacing A with 1 and H with 0 using CyberChef

my recipe was:

- Find / Replace: A → 1
- Find / Replace: H → 0
- From Binary

anddd it gave me gibberish lol

![failed attempt](./assets/failed.webp)

![failed output close-up](./assets/failed-output.webp)

since there are only two possible mappings, i just switched them around

- Find / Replace: A → 0
- Find / Replace: H → 1
- From Binary

and there it is!!

![successful decoding](./assets/success.webp)

![success output close-up](./assets/success-output.webp)

## why does it work?

since we already know that the flag starts with `bronco{`, we could've used the first character to figure out the correct mapping without guessing

```python
>>> format(ord('b'), '08b')
'01100010'
```

with the correct mapping, the binary value of `b` is 98 in decimal. reversing all its bits gives `10011101`, which is 157 and outside the standard ASCII range

## method 2 — python

CyberChef already solved it but i wanted to try doing the same thing with Python too

here's my `solve.py`

```python
data = open("aha.txt").read()

data = data.replace("A", "0")
data = data.replace("H", "1")

flag = ""

for b in data.split():
    decimal = int(b, 2)
    character = chr(decimal)
    flag += character

print(flag)
```

### what the code does

```python
data = open("aha.txt").read()
```

reads the entire file and stores its contents as a string

```python
data = data.replace("A", "0")
data = data.replace("H", "1")
```

basically the same thing as the two Find / Replace operations in CyberChef

we can use `.split()` to separate the binary groups into a list, then loop through each group and convert it into a character

```python
for b in data.split():
    decimal = int(b, 2)
    character = chr(decimal)
    flag += character
```

`int(b, 2)` converts a binary string into an integer, and `chr()` converts that integer into its corresponding character

```python
>>> int("01100010", 2)
98
>>> chr(98)
'b'
```

we keep appending each character to `flag` until there's nothing left to decode

ran the script with

```bash
python3 solve.py
```

and got the same flag as CyberChef hehe

## flag

```text
bronco{UFUNNYLMAOLOLXDIJBOLROFLHAHA}
```

## takeaway

if a challenge only uses two distinct symbols, especially when they're grouped into 8 characters each, binary substitution is definitely worth checking

also this is technically encoding rather than encryption since there's no secret key involved

pretty straightforward challenge, but a nice little Python refresher :D
