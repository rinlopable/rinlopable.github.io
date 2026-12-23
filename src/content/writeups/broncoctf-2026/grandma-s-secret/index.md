---
title: Grandma's Secret
category: crypto
solved: 2026-12-23
written: 2026-12-23
challengeAuthor: dot.t
difficulty: easy
tags: [adfgvx, polybius-square, columnar-transposition, dcode]
description: decrypting grandma's wifi password using ADFGVX
uid: practice:ppcjumhjjlou
archive: true
date: 2026-12-23
---

>Grandma wants to protect her wifi password. Can you find out what it is before grandpa does?

## initial analysis

so grandma gave us a letter with her encrypted wifi password, and honestly she gave us pretty much everything we need to decrypt it LOL

she literally mentioned the `ADFGVX` cipher in the letter, and there's this part about "alphabetically sorted SUGAR" which sounds a lot like a key

we also have a 6x6 table at the bottom of the letter and a bunch of letters that only consist of A, D, F, G, V and X

```text
GVXX FVXV AFXF XVGA DAFF
```

sooo we have the cipher, the ct, the key (`SUGAR`) and the substitution grid

## solving with dCode

i used [dCode's ADFGVX cipher](https://www.dcode.fr/adfgvx-cipher) and put in the ct along with this grid from the letter

|   | A | D | F | G | V | X |
|---|---|---|---|---|---|---|
| A | B | 3 | M | R | L | I |
| D | A | 6 | F | 0 | 8 | 2 |
| F | C | 7 | S | E | U | H |
| G | Z | 9 | D | X | K | V |
| V | 1 | Q | Y | W | 5 | P |
| X | N | J | T | 4 | G | O |

for the square grid input, we can just read the table from left to right (row by row)

```text
B3MRLIA6F082C7SEUHZ9DXKV1QYW5PNJT4GO
```

then put `SUGAR` as the permutation keyword and decrypt

i got an error at first bc i accidentally put two zeros in the grid T_T

turns out the one at row D column G is the number `0`, while the bottom right one is the letter `O`

fixed that anddd we got

```text
JELLYDONUT
```

no python needed for this one :D

## how ADFGVX actually works

ok but how did we even get JELLYDONUT from all those letters?

ADFGVX uses a combination of substitution and transposition, basically each plaintext char gets replaced with a pair of letters from the grid, then those letters get rearranged using a key

since we're decrypting, we have to undo the transposition first

### reverse transposition

remember the alphabetically sorted SUGAR clue? if we sort `SUGAR` alphabetically, we get `AGRSU`

our ct has 20 characters and the key has 5, so each column gets 20 / 5 = 4 characters

split the ct into groups of 4 and put each group vertically under its corresponding letter in the sorted key

| A | G | R | S | U |
|---|---|---|---|---|
| G | F | A | X | D |
| V | V | F | V | A |
| X | X | X | G | F |
| X | V | F | A | F |

now we just rearrange the columns back to the original key (`SUGAR`), keeping the contents of each column the same

| S | U | G | A | R |
|---|---|---|---|---|
| X | D | F | G | A |
| V | A | V | V | F |
| G | F | X | X | X |
| A | F | V | X | F |

instead of reading vertically, read it horizontally from left to right for each row

```text
XDFGAVAVVFGFXXXAFVXF
```

### reverse substitution

since each pair represents one plaintext char, split the result into groups of 2 this time

```text
XD FG AV AV VF GF XX XA FV XF
```

the first letter of each pair represents the row, and the second one represents the column in grandma's table

for example:

- `XD` → row X, column D → J
- `FG` → row F, column G → E
- `AV` → row A, column V → L

do the same for the rest and we get

| pair | XD | FG | AV | AV | VF | GF | XX | XA | FV | XF |
|---|---|---|---|---|---|---|---|---|---|---|
| pt | J | E | L | L | Y | D | O | N | U | T |

so that's why dCode needs both the keyword and the grid, one is for rearranging the letters and the other is for actually decoding them

and boom

## flag

```text
bronco{JELLYDONUT}
```

got it :D
