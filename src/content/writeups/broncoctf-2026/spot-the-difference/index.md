---
title: Spot the Difference
category: misc
solved: 2026-12-29
written: 2026-12-29
challengeAuthor: tiffany_ttn
difficulty: Beginner
tags: [linux, diff, regex, text-processing]
description: two files full of random characters and apparently the differences were the interesting part
archive: true
uid: practice:lzyomsgwxwzv
date: 2026-12-30
---

>My friend said that she updated file1 to send me a top-secret message, but I don't get it. File2 is still just a bunch of random characters?
## the chall

we're given `file1.txt` and `file2.txt`, and the hint is that one of them was updated to hide a secret message. both of them just look like a bunch of random characters tho

first things first, let's see what we're actually dealing with

```bash
file file1.txt file2.txt
```

```text
file1.txt: ASCII text
file2.txt: ASCII text
```

```bash
wc -l file1.txt file2.txt
```

```text
 350 file1.txt
 351 file2.txt
 701 total
```

`wc -l` counts the newline characters in each file (basically the line count for these files). interesting, they're not even the same length

then i used `head` to look at the first 10 lines of both files:

```bash
head file1.txt file2.txt
```

| line | file1.txt | file2.txt |
| --- | --- | --- |
| 1 | x | x |
| 2 | e | **E** |
| 3 | c | **C** |
| 4 | 2 | 2 |
| 5 | V | V |
| 6 | K | K |
| 7 | w | w |
| 8 | G | G |
| 9 | g | **b** |
| 10 | w | w |

ohh so they're actually quite similar. some letters just changed case (`e` to `E`), but line 9 changed from `g` to `b`, which is a completely different letter

the name is literally spot the difference, but comparing 350 lines by hand sounds like a horrible way to spend my time

## diff to the rescue

`diff` is a Linux command that compares two files and tells us what changed between them

```bash
diff file1.txt file2.txt
```

here's the beginning of my actual output:

```diff
2,3c2,3
< e
< c
---
> E
> C
9c9
< g
---
> b
18,19c18,19
< d
< H
---
> r
> h
```

it looks a little confusing at first, so let's look at `9c9`

| part | what it means |
| --- | --- |
| `9c9` | line 9 in the first file changed to line 9 in the second |
| `< g` | the old character, from file1 |
| `---` | separates the two versions |
| `> b` | the new character, from file2 |

the `c` means change. there's also `a` for add and `d` for delete. if we see `2,3c2,3`, it means a whole range of lines changed instead of just one

the interesting thing about the output was that there were SO many case changes. `e` became `E`, `c` became `C`, `H` became `h`... but if we look past those, the different characters from file2 start looking suspiciously familiar: `b`, `r`, `o`, `n`

where have we seen that before lol

## let's ignore the case flips

there's actually an option for this, so no need to make a whole script just to compare uppercase and lowercase letters

```bash
diff -i file1.txt file2.txt
```

`-i` means ignore case, so `e` and `E` are treated as the same letter. it won't ignore `g` and `b` bc those are different letters entirely

the output got a lot cleaner:

```diff
9c9
< g
---
> b
18c18
< d
---
> r
37c37
< 6
---
> o
69c69
< V
---
> n
101c101
< e
---
> c
133c133
< B
---
> o
150c150
< n
---
> {
```

there's our flag prefix! the trick is that `-i` only changes how the files are *compared*, it doesn't convert the original output to lowercase. so if a real difference contains a capital letter, like the `Y` at line 207, we still get the correct character

### why diff instead of just comparing each line?

remember how the files had different lengths? if a character gets inserted somewhere in one of the files, comparing line 1 to line 1, line 2 to line 2, etc. can get messy bc the rest of the lines might now be shifted

here's a tiny made-up example:

| position | file1 | file2 |
| --- | --- | --- |
| 1 | a | a |
| 2 | b | X |
| 3 | c | b |
| 4 | d | c |
| 5 | — | d |

only `X` was added, but a comparison based on positions would mark everything after `a` as different. `diff` can align the matching lines and report the insertion instead

in the actual chall we can see both changed lines and added lines in the output of `diff -i`, so this is especially useful here

## getting rid of all the extra stuff

now we know the message is in the lines starting with `>`, but i don't exactly want to copy every single one of those characters manually either

this is where piping comes in. `|` takes the output of one command and passes it to the next command as input. we can keep filtering the same text until we're left with just the message

### 1. keep the lines from file2

```bash
diff -i file1.txt file2.txt | grep '^>'
```

`grep` searches text using a pattern, and `^` in a regular expression means the start of a line. so `^>` matches only lines that begin with `>`

the first few lines would now look like this:

```text
> b
> r
> o
> n
```

### 2. take just the characters

```bash
diff -i file1.txt file2.txt | grep '^>' | cut -c 3
```

`cut -c 3` keeps the third character on each line. why 3? look at what we have:

| position | 1 | 2 | 3 |
| --- | --- | --- | --- |
| character | `>` | space | `b` |

the actual letter is in position 3, so we can throw away the first two characters

```text
b
r
o
n
```

### 3. put everything together

the characters are still on separate lines, so we just need to remove the newline between each of them

```bash
diff -i file1.txt file2.txt | grep '^>' | cut -c 3 | tr -d '\n'
```

`tr -d '\n'` deletes newline characters. that's it, our slightly ugly wall of text is now one string

![How the first two actual differences pass through diff, grep, cut, and tr](./assets/pipeline.png)

there's a `%` at the end of my terminal output btw, which Zsh displays when a command doesn't print a final newline. it's not part of the flag. if we want the prompt to look normal again, we can add `; echo` after the command to print a newline

## flag

```text
bronco{y@yyy_Y0u_f0und_m3!!}
```

## other ways to do it

sooo the terminal pipeline worked perfectly for this one, but there's a couple of other ways that are actually worth learning for future challs

### replacing cut with sed

in [Molly Sohaney's writeup](https://mollysohaney.hashnode.dev/ctf-writeup-spot-the-difference-forensics-misc-broncoctf-2026), she uses `sed` instead of `cut` to remove the prefix from the diff output

the command i used earlier was:

```bash
diff -i file1.txt file2.txt | grep '^>' | cut -c 3 | tr -d '\n'
```

and here's the `sed` version:

```bash
diff -i file1.txt file2.txt | grep '^>' | sed 's/^> //' | tr -d '\n'
```

`sed` (stream editor) is a Linux tool for modifying text. one of its most useful features is substitution, which basically means replacing text with something else

the general format looks like this:

```bash
sed 's/old/new/'
```

the first part after `s/` is the pattern we want to find, and the second part is what we want to replace it with

for our chall, the pattern is `^> ` (the `>` and the space after it), and the replacement is empty

| part | what it means |
| --- | --- |
| `s` | substitute, or replace something |
| `^` | start of the line |
| `> ` | the prefix we want to match, including the space |
| empty replacement | replace that prefix with nothing |

both commands take the same input from `grep`:

```text
> b
> r
> o
```

| command | what it does to `> b` | result |
| --- | --- | --- |
| `cut -c 3` | takes character number 3 | `b` |
| `sed 's/^> //'` | removes the prefix at the beginning | `b` |

`tr -d '\n'` still does the same thing at the end of either pipeline, joining everything into one string

personally i'd still go with `cut` for this chall bc all we need is the third character. `sed` gets more interesting when the text we want to remove or replace doesn't always sit at the same position

### what about Python?

the other two writeups use Python's `difflib` library, which already comes with Python (yay, no pip install needed)

one of the tools in it is `SequenceMatcher`. it compares two sequences and figures out which parts match, which got replaced, which were inserted and which were deleted

why not just use `zip()` tho? it pairs up the first item of one list with the first item of the other, the second with the second, and so on. that sounds fine until an insertion shifts everything by one position, like in the example from earlier

here's how that very same example looks with and without alignment:

| | no alignment | with alignment |
| --- | --- | --- |
| file1 | `a b c d -` | `a - b c d` |
| file2 | `a X b c d` | `a X b c d` |
| result | almost everything after `a` looks different | only `X` is an insertion |

the `-` here is just a placeholder to show the missing character, it's not part of either example file. also, `zip()` stops at the end of the shorter list, so it wouldn't even compare the last `d` in file2

in our real chall the files have different lengths AND case flips, so let's handle both. the idea is to compare lowercase copies of the files, but take the resulting characters from the original file2 so we don't accidentally turn the uppercase `Y` in the flag into a lowercase `y`

here's a Python version based on [kudaliar's approach](https://blog.kudaliar.id/blog/broncoctf-2026-spot-the-difference/) and [Yogeshwar Peela's writeup](https://dev.to/exploitnotes/broncoctf-spot-the-difference-writeup-4505):

```python
from difflib import SequenceMatcher

f1 = open("file1.txt").read().splitlines()
f2 = open("file2.txt").read().splitlines()

matcher = SequenceMatcher(
    None,
    [c.lower() for c in f1],
    [c.lower() for c in f2],
    autojunk=False
)

flag = ""

for tag, i1, i2, j1, j2 in matcher.get_opcodes():
    if tag in ("replace", "insert"):
        flag += "".join(f2[j1:j2])

print(flag)
```

okay that looks a bit more intimidating than our one-liner hahahah, let's break it down

**reading the files**

```python
f1 = open("file1.txt").read().splitlines()
f2 = open("file2.txt").read().splitlines()
```

`open()` opens the file, `read()` gets its contents as text, and `splitlines()` splits that text into a list of lines. since our files have one character per line, the beginning of `f1` would look like `['x', 'e', 'c', '2', ...]`

**comparing the files**

```python
matcher = SequenceMatcher(
    None,
    [c.lower() for c in f1],
    [c.lower() for c in f2],
    autojunk=False
)
```

`[c.lower() for c in f1]` is a list comprehension. it goes through each character (called `c`) and creates a new list with the lowercase version of each one. the original lists are still there, unchanged

the first argument, `None`, means we're not providing a custom function to mark items as junk. `autojunk=False` also tells SequenceMatcher not to automatically treat very common items as unhelpful when finding matches. pretty relevant when our files are full of repeated individual characters

**getting the differences**

```python
for tag, i1, i2, j1, j2 in matcher.get_opcodes():
```

`get_opcodes()` gives us instructions describing how the first sequence differs from the second. each instruction has a tag and two ranges: `i1:i2` refers to file1 and `j1:j2` refers to file2

| tag | meaning |
| --- | --- |
| `equal` | the two parts match |
| `replace` | one part was replaced with another |
| `insert` | something was added to file2 |
| `delete` | something from file1 isn't in file2 |

we only care about `replace` and `insert` bc those give us characters on the file2 side of the diff

```python
flag = ""

for tag, i1, i2, j1, j2 in matcher.get_opcodes():
    if tag in ("replace", "insert"):
        flag += "".join(f2[j1:j2])

print(flag)
```

`f2[j1:j2]` gets a slice of the ORIGINAL second list, from index `j1` up to (but not including) `j2`. `"".join()` combines the selected characters without any separator, and `+=` adds them to the string we've been building

for example, the real difference at line 9 is `g` to `b`. Python indexes start at zero, so if the matcher identifies that single replacement as `replace, 8, 9, 8, 9`, `f2[8:9]` is `['b']`. joining it gives us `b`, the first character of the flag

i solved this using the Linux pipeline, so the Python script above is an alternative based on the other writeups and hasn't been run against my actual files here

### which one would i use again?

| method | when it's useful |
| --- | --- |
| `diff` + `cut` | simple extraction when the character is in a fixed position |
| `diff` + `sed` | removing or replacing text based on a pattern |
| Python `difflib` | when we want to inspect the alignment and control exactly what gets extracted |

for this specific chall, Linux wins for me. but i'm definitely keeping `sed` and `difflib` in mind bc i can see both coming in handy for other misc and forensics challs

## references

- [official BroncoCTF 2026 repository](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public)
- [Molly Sohaney — Spot the Difference](https://mollysohaney.hashnode.dev/ctf-writeup-spot-the-difference-forensics-misc-broncoctf-2026)
- [Yogeshwar Peela — Spot the difference](https://dev.to/exploitnotes/broncoctf-spot-the-difference-writeup-4505)
- [kudaliar — Spot The Difference](https://blog.kudaliar.id/blog/broncoctf-2026-spot-the-difference/)
