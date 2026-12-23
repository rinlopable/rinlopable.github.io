---
title: Shifting Away
category: crypto
solved: 2026-12-23
written: 2026-12-23
difficulty: easy
tags: [aesar-cipher, progressive-caesar, python, dcode]
challengeAuthor: yoshie
uid: practice:samhynmvznmf
archive: true
date: 2026-12-23
updated: 2026-12-23
---

---
title: Shifting Away
category: crypto
date: 2026-12-23
tags: [caesar-cipher, progressive-caesar, python, dcode]
description: A progressive Caesar cipher with a little issue involving special characters.
draft: true
---

>I'm slowly shifting, shifting afar Char after char, char after char I'm slowly shifting (shifting afar)
>
>And it feels like I'm fighting Underscores against the stream Braces against the stream
>
>(Source Material: Mr. Probz, 2013)
>
>bqmkyj{Ldfmam_Nfd_Abxjpb_Thhdqeia_Snqn_Vzey_Bok_TdudakQkwfy_Kkhxbte_Yo_Jnfvdeueqq}

## initial analysis

description said something about shifting? so i figured we need to shift the letters, and since we already know the flag starts with `bronco`, i tried comparing each char in the ct with `bronco`

| ct | b | q | m | k | y | j |
|---|---|---|---|---|---|---|
| pt | b | r | o | n | c | o |
| shift | 0 | +1 | +2 | +3 | +4 | +5 |

and turns out it has a pattern (0, +1, +2, ...), so we just need to shift each letter by its index

## method 1 — dCode

i was too lazy to make the code so i used the [progressive Caesar cipher website](https://www.dcode.fr/progressive-caesar-cipher) to find out the plaintext

settings i used:

- progressive shifting (N): `-1`
- start at 0: checked
- initial shift: `0`
- change of shift: each character (/C)

but it gave me some gibberish at first:

```text
bronco{Rknvkx_Zsr_Probiv_Odebpejc_Vrvt_Chni_Max_HskusdKfscw_Jkizexj_Ev_Rwpgpritgh}
```

and turns out it skipped the special characters! the `{` is at index 6 so the next letter should be shifted by 7 instead of 6

to fix this, i changed each special character (`{`, `_`, `}`) in the original ct to `A` so they get counted too

andd we got something

```text
broncoGSlowlyNButRSurelyYShiftingHAwayMIntoRTheVPascalSnakeHStringsPOfSCharactersD
```

we still neeed to change the weird characters between tho :/ gotta check their positions in the original ct, so it should be

```text
bronco{Slowly_But_Surely_Shifting_Away_Into_The_PascalSnake_Strings_Of_Characters}
```

kinda bothersome and idk what to do if the output is gibberish (we'd have to check the index of each placeholder anyway), so i tried making the python code

## method 2 — python

```python
#!/usr/bin/env python3

ciphertext = input("Ciphertext: ")

flag = ""

for i, char in enumerate(ciphertext): # get each index and char at the same time 
	if char.islower(): # checks if the char is lowercase or no
		position = ord(char) - ord('a') # so that the alphabet position starts from 0-25
		new_position = (position + i) % 26 # so that it gets wrapped again
		new_char = chr(new_position + ord('a')) # changes from ascii to alphabet 

	elif char.isupper():
		position = ord(char) - ord('A') # so that the alphabet position starts from 0-25
		new_position = (position + i) % 26 # so that it gets wrapped again
		new_char = chr(new_position + ord('A')) # changes from ascii to alphabet 

	else:
		new_char = char

	flag += new_char

print(flag)
```

### how the python code works

leaving some notes here bc i kinda forgot my python syntax T_T

#### getting the index and character

```python
for i, char in enumerate(ciphertext):
```

`enumerate()` gives us both the index (`i`) and the character (`char`), so we don't need a separate counter

using our actual ct:

| i | char |
|---|---|
| 0 | b |
| 1 | q |
| 2 | m |
| 3 | k |
| 4 | y |
| 5 | j |
| 6 | `{` |

notice how `{` still gets an index? this is exactly what we needed earlier with dCode

#### lowercase vs uppercase

```python
if char.islower():
    ...
elif char.isupper():
    ...
```

we check them separately since `a` and `A` have different ASCII values, and i don't want the capitalization of the flag to change either

#### ord(), modulo and chr()

```python
position = ord(char) - ord('a')
new_position = (position + i) % 26
new_char = chr(new_position + ord('a'))
```

`ord()` gives us the numeric code point of a character (the ASCII value in this case). subtracting `ord('a')` makes our alphabet start at 0 instead of 97, so a = 0, b = 1, ..., z = 25

for example `q` from our ct is at index 1

```text
position = ord('q') - ord('a')
         = 113 - 97
         = 16

new_position = (16 + 1) % 26
             = 17

new_char = chr(17 + 97)
         = chr(114)
         = 'r'
```

so why the `% 26`? if we look at `y` (index 4), the shift goes past z

```text
position = ord('y') - ord('a')
         = 121 - 97
         = 24

new_position = (24 + 4) % 26
             = 28 % 26
             = 2

new_char = chr(2 + 97)
         = chr(99)
         = 'c'
```

without modulo we'd get 28, but our alphabet only goes from 0 to 25. `% 26` wraps it back around (`y → z → a → b → c`)

`chr()` is basically the opposite of `ord()`, so after shifting we add 97 back to get the actual character, for uppercase letters it's the same calculation, just with `ord('A')` (65) instead

#### what about the special characters?

```python
else:
    new_char = char
```

if we reach `{` at index 6, both `islower()` and `isupper()` return false, so we just leave it as it is, but the next iteration still starts at index 7 bc we're using `enumerate()`

no placeholders this time :D

#### putting everything together

```python
flag += new_char
```

we started with an empty string (`flag = ""`), so every iteration adds the decrypted character to it

| i | ct | new_char | flag |
|---|---|---|---|
| 0 | b | b | b |
| 1 | q | r | br |
| 2 | m | o | bro |
| 3 | k | n | bron |
| 4 | y | c | bronc |
| 5 | j | o | bronco |
| 6 | `{` | `{` | `bronco{` |

then we just `print(flag)` once the loop is done

and boom:

```text
bronco{Slowly_But_Surely_Shifting_Away_Into_The_PascalSnake_Strings_Of_Characters}
```

got it :D
