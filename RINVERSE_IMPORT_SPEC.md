# rinverse import specification

How to write a Markdown file that rinverse Studio imports cleanly. You can give this whole file to a write-up generator.

Every example below is made up.

## Instructions for a generator

1. Output one UTF-8 `.md` file per write-up: frontmatter first, then the text.
2. Fill only what you know. **Leave a field out** instead of guessing. Never invent a solve date, an event name, a challenge author or a competition.
3. Set `kind` only when you were told how the challenge was solved. An event name does not prove that someone played it.
4. Keep the writer's own words, punctuation, emoticons and tone.
5. Do not add `draft`, `published` or `date`.
6. Refer to pictures with relative paths, and hand over the picture files with the `.md`.

## Frontmatter syntax

YAML between two lines of three dashes, at the very top of the file:

```yaml
---
title: "Lantern Cipher"
category: crypto
event: Demo CTF 2026
---
```

Quote any value that contains `:`, `#`, `[`, `{` or starts with a quote. Field names are not case sensitive, and `-`, `_` and spaces in them are ignored (`challengeAuthor`, `challenge_author` and `Challenge Author` are the same field).

A block Studio cannot read is left at the top of your text and reported.

## Fields

Needed before a draft can be saved: **title**, **category**, **event**. When one is missing, Studio asks you for it. Nothing else is required.

| Field | Other names | Value | What happens |
|---|---|---|---|
| `title` | | text | the draft's title. missing: the first `#` heading, then the file name |
| `category` | `categories` | see below | required |
| `also` | `secondaryCategories` | list of categories | secondary categories |
| `event` | `eventName`, `ctf`, `competition` | text | the event or place the write-up is filed under |
| `year` | | 4 digits | added to a **new** event name that has no year |
| `kind` | `classification` | `practice`, `archive`, `competition`, `note` | a suggestion for the review screen |
| `archive` | | `true` | same as `kind: archive`, when `kind` is absent |
| `platform` | | text | for practice: picks the platform, and names the folder when `event` is absent |
| `solved` | | date | the day it was solved |
| `written` | | date | the day the text was written. shown only, never counted |
| `difficulty` | | text, 30 characters at most | kept in lower case |
| `points` | | number | |
| `tags` | | list | lower case, words joined with `-`. letters outside a-z are dropped |
| `description` | | one or two sentences | the public summary |
| `challengeAuthor` | | text | who made the challenge |
| `cover` | `image` | relative picture path | |
| `coverAlt` | | text | |

### Categories and their other names

| Saved as | Also accepted |
|---|---|
| `crypto` | cryptography, cryptographic, kriptografi |
| `rev` | reverse, reversing, reverse engineering, re, rekayasa balik |
| `web` | web exploitation, web security, web hacking, eksploitasi web |
| `forensics` | forensic, digital forensics, dfir, forensik |
| `pwn` | pwning, binary, binary exploitation, exploitation |
| `misc` | miscellaneous, lain-lain |
| `notes` | only exactly `notes` |

### `kind`

| Value | Also accepted | Meaning | Effect |
|---|---|---|---|
| `competition` | | solved while playing | publishing the write-up counts the event as one you played |
| `practice` | | solved on a practice platform | the draft gets `archive: true`, so it never counts as taking part |
| `archive` | `archived`, `archived ctf`, `ctf archive` | a past CTF, solved afterwards | same |
| `note` | `notes` | not a challenge | no event needed: it is filed under `notes` |

Without `kind`, the review screen says "not set" and nothing is assumed. Any other value is reported and ignored.

### Read but not saved

Studio names these on the review screen.

| Field | Why |
|---|---|
| `stage`, `round` | set it on the competition page |
| `url` and any unknown field | there is no place for it. put a source link in the text |
| `published`, `uid` and other publishing fields | a file can never publish itself or claim an existing solve |

- `draft` is ignored: an import is always a private draft.
- `date` is not a publication date here. Studio only offers it as a possible solve date, and you decide.
- `author`, `writer`, `solver`, `team` are treated as private names. They are not put in the draft. `author` alone is ambiguous, so Studio asks; use `challengeAuthor`.

## Dates and time zones

- Use `YYYY-MM-DD`: `solved: 2026-05-09`.
- With a time, add the zone: `solved: "2026-05-09 23:30 WIB"`. Understood: `WIB`, `WITA`, `WIT`, `UTC`, `GMT`, `Z`. Studio converts to your Studio time zone (default `Asia/Makassar`), which can move the day.
- A time without a zone is read as your Studio time zone, and you are told. Offsets such as `+08:00` are not understood.
- `20/05/2026` and `20 May 2026` are read too. A date such as `05/10/2026` can mean two things, so it is only offered, not used.
- An unknown date stays empty. It is never filled with today.

## Events, solves and duplicates

- An event name is matched against your events, ignoring case and punctuation. A match reuses that event; otherwise a new one is created.
- The address of a write-up comes from its title (`lantern-cipher`). Cyrillic, Greek, Japanese kana and Korean titles are written in latin letters. A title that cannot be (Chinese characters, for example) gets `challenge-YYYYMMDD`, numbered when taken, and you can change it.
- A solve you already have is linked by itself only when the file names the same event, the title matches its name, nothing the file says (category, date, points, difficulty, author) differs from your record, `kind` is absent or `competition`, and no other file in the batch claims it. Otherwise Studio only asks.
- Something already at the same address blocks saving until you change the address or discard the import.
- A write-up or solve with the same name elsewhere is shown, and you say whether it is something else.
- Folder names are only offered: a folder called `web`, or one called like an event of yours, shows a button. Nothing is filled from it by itself.
- In a competition event, a file without `kind` (and without a linked solve) makes Quick Import ask how it was solved before saving.
- A solve is recorded only when you press **save draft + record solve** and confirm the preview. If you may have it already, Studio does not add it twice; link it in the full import desk.

## Pictures

- `![what it shows](assets/screenshot-01.png)`; an optional title in quotes is kept.
- Reference style works: `![alt][name]` with `[name]: assets/file.png` on its own line.
- Paths are read from the folder of the `.md` file. **Drag the whole folder, or a zip**, to keep paths. When single files are chosen, only names are known, so a name must be unique.
- With several write-ups, one never takes a picture from another one's folder. Two pictures with one name are numbered (`shot-2.png`) and you are told.
- `png`, `jpg`, `gif`, `webp`, 10 MB each. Hidden camera notes (place, time, device) are removed where Studio can; otherwise it warns.
- Web addresses are left as they are and never downloaded.
- Not copied, and reported: `![[file]]` and `<img src="local file">`.

## ZIP files

One folder per write-up keeps everything apart:

```
demo-ctf.zip
  lantern-cipher/
    index.md
    assets/screenshot-01.png
  warm-kettle/
    index.md
    assets/screenshot-01.png
```

- Only `.md`, `.markdown`, `png`, `jpg`, `gif` and `webp`. A script, a challenge file or another zip inside refuses the whole zip. What macOS and Windows add by themselves (`__MACOSX`, `.DS_Store`, `Thumbs.db`) is left out.
- 200 files and 100 MB unpacked at most. No password, no links, no zip64, no paths that point outside.
- Put large code in the `.md` as fenced code.

## Markdown that works

The text is kept as written. Only local picture paths change (to `./assets/…`).

- Headings. Start sections at `##`; the title is already shown.
- Tables, links, lists, quotes, fenced code with a language.
- Inline math `$c \equiv m^e \pmod n$` and display math between lines of `$$`. Write LaTeX, not pictures of equations.
- Inline spoiler `:spoiler[text]`, block spoiler `:::spoiler` … `:::`.
- Callouts `:::note`, `:::tip`, `:::warning`, `:::caution`, `:::important`, closed by `:::`.
- Emoticons such as `:D` stay as text.

A spoiler only blurs on screen. The text is still in the page and in the public repository after publishing.

## Importing

Drag the `.md` file (its folder, or a `.zip`) onto **Home** or **Write-ups**, or press **quick import .md** on Write-ups. Check the screen, then **save private draft**. PDF and Word go through **import**.

Several `.md` files can be dropped together: 50 at most, 2 MB each, 100 MB in all.

## Privacy and publishing

- Everything is read on your computer. Nothing is uploaded.
- An import becomes a private draft in `drafts/`, which Git ignores.
- Nothing in a file can publish it. Publishing is a separate step with its own confirmation.

## Examples

### Practice

<!-- example: practice -->
````markdown
---
title: Warm Kettle
category: web
kind: practice
platform: picoCTF
solved: 2026-05-03
difficulty: easy
points: 100
tags: [cookies]
---

## the idea

the cookie just says `admin=false` lol.

```bash
curl --cookie "admin=true" http://example.test/
```
````

### Archived CTF

<!-- example: archive -->
````markdown
---
title: Old Ledger
category: forensics
event: Example Winter CTF
year: 2025
kind: archive
solved: 2026-05-05
also: [misc]
---

## looking around

| file | what it is |
|---|---|
| `ledger.bin` | a zip with the wrong name |

:spoiler[flag{made_up_example}]
````

### Competition

<!-- example: competition -->
````markdown
---
title: "Lantern Cipher"
category: crypto
event: Demo CTF 2026
kind: competition
solved: "2026-05-09 23:30 WIB"
written: 2026-05-12
challengeAuthor: example-author
points: 250
tags: [xor]
description: A repeating key and a little patience.
---

## the idea

the key repeats every four bytes: $k_i = k_{i \bmod 4}$, so

$$
c_i = p_i \oplus k_{i \bmod 4}
$$

:::tip
known plaintext gives the key away.
:::
````

### Standalone note

<!-- example: note -->
````markdown
---
title: How I Set Up My Lab VM
category: notes
kind: note
written: 2026-05-14
---

## snapshot first

take a snapshot before you break it :D
````

### With screenshots

Folder to drag:

```
paper-lock/
  index.md
  assets/
    screenshot-01.png
    screenshot-02.png
```

<!-- example: screenshots -->
````markdown
---
title: Paper Lock
category: rev
event: Demo CTF 2026
kind: competition
solved: 2026-05-10
cover: assets/screenshot-01.png
coverAlt: the main window of the program
---

## first look

![the main window](assets/screenshot-01.png)

## the check

![the compare instruction][cmp]

[cmp]: assets/screenshot-02.png
````
