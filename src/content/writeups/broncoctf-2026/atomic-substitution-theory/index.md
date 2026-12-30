---
title: Atomic Substitution Theory
category: crypto
solved: 2026-12-30
written: 2026-12-30
challengeAuthor: tiffany_ttn
difficulty: Beginner
tags: [substitution, periodic-table]
archive: true
uid: practice:adouyazjdhzz
date: 2026-12-30
---

>This text file is what happens when a chemist tries to send you a top secret message.
>
>Hint: all letters in the flag should be lowercase.
## initial analysis

we're given a single file called `secret.txt`

```bash
cat secret.txt
```

```text
(4, 17), (2, 16), (2, 15), (4, 9), { , (3, 2, 1), (5, 3), ...
```

considering the challenge name, the periodic table seemed like a good place to start

## decoding the coordinates

using [ptable](https://ptable.com/), we can look up the elements based on their period and group

| coordinates | element | decoded |
|---|---|---|
| (4, 17) | Bromine (Br) | br |
| (2, 16) | Oxygen (O) | o |
| (2, 15) | Nitrogen (N) | n |
| (4, 9) | Cobalt (Co) | co |

putting them together gives us `bronco`, so yep we're on the right track

some coordinates have three numbers instead of two though, like `(3, 2, 1)`

the first two numbers give us Magnesium (Mg), while the third tells us which character to take from its symbol

- `(3, 2)` → mg
- `(3, 2, 1)` → m
- `(3, 2, 2)` → g

## manual decoding

following the same pattern gives us most of the message, but `(9, 6)` is a weird one since the standard periodic table only has seven periods

## an easier alternative

instead of decoding every occurrence manually, we could use CyberChef's Find / Replace operation in Simple string mode

```text
find: (4, 17)
replace: br
```

repeat for each unique coordinate, then remove the remaining commas and spaces

i considered writing a python solver but it felt like overkill for this particular challenge lol

## flag candidate

```text
bronco{my_favorite_messages_have_at_element_of_surprise}
```

not verified yet, especially the unusual coordinate `(9, 6)`

## takeaway

sometimes the easiest solution doesn't involve writing code at all

recognizing the pattern and choosing the right tool can save a surprising amount of time

also apparently i need to revisit my high school chemistry lessons lmao
