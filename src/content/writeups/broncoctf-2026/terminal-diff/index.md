---
title: Terminal Diff
category: misc
solved: 2027-01-01
written: 2027-01-01
challengeAuthor: shwhale
difficulty: easy
tags: [linux, ascii-art, terminal, text-processing]
description: apparently the difference between gibberish and a flag was literally my terminal width T__T
coverAlt: The hidden spiral of letters rendered using fold and sed
archive: true
uid: practice:kcgkdxxireoy
date: 2027-01-01
---

>I used to be too big picture, never focusing on the details (keeping track of like 90 things at once). Then, I starting looking into things a little bit too much (this phase only lasted like 7 days). Nowadays though, I am primed to look at things with just the right width (and height too). Anyways, here's the flag! You should be able to read it just fine, as long as you align with my mindset.
## first look

the description gives some hints about 90, 7 days, being primed, and getting the dimensions right. i didn't immediately know what to do with those tho, so i just opened the file first

```bash
cat flag.txt
```

and basically got one looong mess of slashes, underscores, arrows and even some braille characters?? T__T

there were a lot of patterns like `/\/\`, `____`, `>>`, `<<`, `vvvv` and `^^^^`. it looked more like ascii art that wasn't aligned properly rather than an actual encrypted message

since the challenge is called terminal diff, i checked my terminal size too

```bash
stty size
```

```text
48 136
```

this means my terminal has 48 rows and 136 columns. if the artwork was designed for a different width, the terminal would wrap the text at the wrong places and everything would look messed up

## figuring out the width

first i wanted to know how many characters were actually in the file

```bash
wc -m flag.txt
wc -c flag.txt
wc -l flag.txt
```

```text
3396 flag.txt
4140 flag.txt
1 flag.txt
```

the options here are different btw:

- `-m` counts characters
- `-c` counts bytes
- `-l` counts newline characters

why are the first two numbers different?? the file also contains unicode braille characters. in UTF-8, an ordinary ascii character like `A` takes 1 byte, but something like `⣀` takes 3 bytes even though it counts as 1 character

so using the byte count as the width calculation wouldn't make sense here

the description also made me think of prime factors, so i tried

```bash
factor 3396
```

```text
3396: 2 2 3 283
```

hmmm but remember that the newline at the very end also counts as a character. since there's one newline and the artwork itself is one long line, the actual artwork has 3395 characters

if we factor that number instead:

```bash
factor 3395
```

```text
3395: 5 7 97
```

anddd

```text
3395 = 35 × 97
```

97 columns and 35 rows seemed like a much more reasonable layout. the official solution also confirms the width is 97

now i could technically resize my terminal until its width was 97 columns, but doing it manually was honestly kinda annoying WKWKWK

## wrapping the text without resizing

there's actually a command for this!!

```bash
fold -w 97 flag.txt
```

`fold` wraps long lines at a certain width, and `-w 97` tells it to wrap at 97 display columns. the file itself stays unchanged

imagine we have this text:

```text
ABCDEFGHIJKL
```

if we fold it at width 4, it becomes

```text
ABCD
EFGH
IJKL
```

same exact idea with the challenge, except there are 97 columns instead of 4. the ascii and braille characters in this file each occupy one display column

![the original symbols begin to form a properly aligned picture](./assets/04-30-56.png)

the image finally started making sense, but the letters were still kinda hard to read because of all the slashes and underscores

## making the letters easier to see

i tried replacing the slashes with a single symbol first using `tr`

```bash
fold -w 97 flag.txt | tr '/\\' '#'
```

`tr` stands for translate. it replaces characters from the first set with characters from the second set. here both forward slash and backslash become `#` (GNU tr repeats the last replacement character when needed)

also, the `|` is a pipe. it takes the output of the command on the left and sends it as input to the command on the right

![slashes replaced with hashes](./assets/04-31-44.png)

then i removed the underscores visually by turning them into spaces

```bash
fold -w 97 flag.txt | tr '/\\' '#' | tr '_' ' '
```

importanttt, i'm not deleting the underscores here. replacing them with spaces keeps the width of the artwork the same. if i deleted them completely, the remaining characters would shift to the left and ruin the alignment again

![hashes and spaces make the letters more visible](./assets/04-32-13.png)

the arrows and the braille artwork are still there because i'm only replacing the characters that make up the letters and their background

## the block version

i also tried making the letters solid instead of using hashes, which was soo much easier on my eyes

```bash
cat flag.txt | fold -w 97 | sed 's#[/\\]#█#g; s/_/ /g'
```

![first attempt with solid blocks](./assets/04-33-43.png)

ok so the command might look a little scary at first but it's actually just doing three simple things. lemme break it down one by one

### 1. cat flag.txt

```bash
cat flag.txt
```

reads the file and prints its contents to standard output

### 2. fold -w 97

```bash
cat flag.txt | fold -w 97
```

the pipe forwards what `cat` prints to `fold`, so we get the file arranged into lines of 97 columns instead of one long line

we don't need to give `fold` the filename again because it's already receiving the text through the pipe. `fold -w 97 flag.txt` would work too, i just like seeing the pipeline go from left to right :)

### 3. sed

```bash
sed 's#[/\\]#█#g; s/_/ /g'
```

`sed` is a stream editor, which means we can use it to modify text as it passes through the pipeline

there are two substitutions inside the quotes

the first is `s#[/\\]#█#g`

| part | what it does |
| --- | --- |
| `s` | substitute (replace) |
| `#` | separator between the pattern, replacement and flags |
| `[/\\]` | matches either a forward slash or a backslash |
| `█` | the new character i want to use |
| `g` | replace every match on each line, not just the first one |

usually we see substitutions written as `s/old/new/g`, but sed lets us pick a different separator. using `#` is convenient here since the pattern itself contains a forward slash

inside the square brackets, we're making a character class (basically a list of possible characters to match). the two backslashes represent one literal backslash in the regex, because a backslash is normally used for escaping

then the semicolon separates the two sed instructions

the second substitution is `s/_/ /g`

- find every underscore
- replace it with one actual space
- keep doing that for every occurrence on each line

for example:

```text
before: __/\__/
after:    ██  █
```

notice how the length stays the same in display columns!! none of the letters should move around

i used sed for the solid blocks because `█` is a unicode character, and GNU tr isn't a great choice for translating characters into multibyte UTF-8 symbols

the full command only prints the modified output, it doesn't overwrite flag.txt (there's no `sed -i` or output redirection)

## reading the flag

![clearer view of the text spiral](./assets/04-34-29.png)

at this point i could see the letters but i was still struggling to figure out where to read them from T__T

turns out the text isn't supposed to be read like a normal paragraph. it's arranged in a spiral around the little braille drawing in the middle, and the arrows show the reading direction

- start at the top with `bronco{r`
- follow the top line towards the right
- go down the right side
- read the bottom from right to left
- go up the left side
- keep following the arrows inward until the closing brace

some of the letters are drawn sideways or upside down, which is why looking at a single row in isolation was so confusing

once i actually followed the whole spiral in the right direction, it worked!!

## more terminal experiments

even after getting the flag, i wanted to see if there was a simpler command to display the image

i tried combining the replacements into one tr command, but got a warning about an unescaped backslash at the end of the set

![experimenting with tr and backslash escaping](./assets/04-40-29.png)

backslashes are a bit annoying because they can have special meanings both in the shell and inside the tool's own pattern syntax. the warning was about the way the backslash was written, not about a broken challenge file

so i split the replacements instead

```bash
cat flag.txt | tr '/' '#' | tr '\\' '#' | tr '_' ' '
```

![separate tr commands](./assets/04-41-39.png)

this worked visually when the terminal was already wrapping at the right width. to make the result independent of that setting, we can put the fold command back into the pipeline

```bash
cat flag.txt | fold -w 97 | tr '/' '#' | tr '\\' '#' | tr '_' ' '
```

but honestly i still prefer the sed version with the solid blocks. it looks cleaner and i have fewer separate commands to type

```bash
cat flag.txt | fold -w 97 | sed 's#[/\\]#█#g; s/_/ /g'
```

![the final terminal-only rendering with solid blocks](./assets/04-42-09.png)

soo yeah, no python, no image conversion, just the terminal. can't believe the whole idea was literally getting the width right and following some arrows HAHAHA

## what i learned

- terminal dimensions can matter when dealing with ascii art
- character count and byte count aren't always the same
- a newline also counts as a character, so don't forget about it when calculating image dimensions
- `fold` is useful when the text needs a fixed width
- `tr` and `sed` can make an existing pattern much easier to see without modifying the original file

## references

- [official challenge repository](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/tree/main/Challenges/Misc/Terminal%20Diff)
- [author's intended solution](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/blob/main/Challenges/Misc/Terminal%20Diff/solution.md)
- [XESXOR's write-up](https://www.xesxor.com/writeups/custom-other-terminal-diff) (indexed content only; the full page wasn't accessible during research)

the official solution confirms the width and spiral reading method. only one external write-up was found with relevant indexed content, not three independently verified full write-ups. the terminal steps and screenshots above document my own solve

## flag

```text
bronco{resizing_the_whole_world}
```
