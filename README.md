# rinverse

regina's site: ctf write-ups and projects. live at https://rinlopable.github.io

built with Astro and native CSS, on top of
[astro-erudite](https://github.com/jktrn/astro-erudite) by enscribe (MIT, see `LICENSE`).

```sh
bun install
bun run dev      # http://localhost:4321
bun run build    # type check + static build into dist/
```

## publishing a write-up

write in `drafts/`, publish into `src/content/writeups/`. both use the same layout.

1. pick a group folder, one per competition (`example-ctf-2026`), platform (`cryptohack`) or your
   own notes (`notes`): `drafts/<group>/`.
2. for a competition or platform, copy `_template/event.yaml` into it once. `team` is optional and
   not shown; each write-up is about a challenge you solved yourself.
3. copy `_template/challenge.md` to `drafts/<group>/<challenge>.md`, or to
   `drafts/<group>/<challenge>/index.md` when it has images (put them in `assets/`
   and write `![alt](./assets/x.png)`).
4. write it and check it with `bun run dev`.
5. to publish: move that write-up (with its `assets/`) to the same path under
   `src/content/writeups/`, delete `draft: true`, add `date`. copy the group's `event.yaml` there
   too (without it the write-up is not counted as a competition solve), and take unpublished
   challenge names out of its `order`. for a competition, run `bun run activity:ctfd`. then test,
   build, commit and push.

only `title`, `category` and `date` are required (a draft may leave `date` out). the url is
`/writeups/<group>/<challenge>/`, so pick names you won't want to change.

### dates

| field      | meaning                                       | counts as activity |
| ---------- | --------------------------------------------- | ------------------ |
| `solved`   | the day you solved it                         | yes                |
| `date`     | the day it was first written or published     | yes                |
| `imported` | the day an old write-up was moved to the site | no                 |
| `updated`  | last meaningful edit                          | no                 |

don't guess a date. leave it out. for an old PDF with no known date, set only
`imported`.

### formatting

- math: `$inline$` and `$$display$$`
- code: fenced blocks with a language; `title="solve.py"`, `{3-5}`, `collapse={1-8}`
- caption: a line of `*italics*` directly under an image
- collapsible: `<details><summary>title</summary>` + blank line + content + `</details>`
- footnotes: `text[^1]` and `[^1]: note`

`.mdx` is not supported.

### spoilers

blurred until the reader asks: hover peeks on desktop, click or tap (or Enter / Space) keeps it
open.

```md
the flag was :spoiler[`CTF{example}`] and the answer is :spoiler[$x = 2^{12}$].

:::spoiler
a whole block: a code fence, `$$` math or an image
:::
```

this is **only visual**. the text is still in the page source and in this public repo, so never
put a password, token or anything private in one. publish a flag only when the event is over and
allows it. preview at `/preview/spoilers/` while running `bun run dev`.

images in a write-up open in a large viewer on click; nothing to write for that.

### link previews

every published write-up gets its own 1200×630 social image at build time, from its title,
category and event (`src/lib/og.ts`); other pages share `/og/default.png`. drafts get none.
while running `bun run dev`, open `/og/<event>/<slug>.png` to see one, drafts included, or
`/og/_preview/long.png` for a very long title. a `cover` is never used here.

fonts are IBM Plex (`src/assets/fonts/OFL-IBM-Plex.txt`) and STIX Two Math
(`src/assets/fonts/OFL-STIX-Two.txt`), both under the SIL Open Font License.

### drafts

unfinished write-ups live in `drafts/`, which git ignores. only `bun run dev` reads that folder.
a `draft: true` write-up anywhere else is left out of production builds too, pictures included
(`src/lib/published-only.ts`, checked by `tests/drafts.test.ts`), but once committed it is
readable in this public repository. anything in `public/` is always deployed, so keep write-up
assets next to the write-up.

`drafts/` is only on this computer, so back it up:

```powershell
Compress-Archive -Path drafts -DestinationPath "$HOME/Documents/rinverse-drafts-$(Get-Date -Format yyyy-MM-dd).zip"
```

## activity calendar

the homepage shows a calendar once there is at least one real activity. it is
built from `data/activity/manual.json` and the `solved` / `date` fields of
published write-ups, plus the files written by the commands below. the site itself
fetches nothing; only `activity:sync` and the sync page in studio talk to a platform, and only when you
ask for it.

```sh
bun run activity:add                        # guided
bun run activity:add picoctf 3              # three solves today
bun run activity:add htb 1 2026-03-14       # backfill
bun run activity:list                       # ids for the two below
bun run activity:edit <id>
bun run activity:remove <id>
```

type `q` at any question to cancel. nothing is written until you confirm. then
check the site locally, commit and push.

### cheat sheet

run these from the repo root. `q` cancels any question; nothing is saved until you confirm.
`bun run` is left out of the middle column.

| i want to | command (`bun run …`) | notes |
| --- | --- | --- |
| **sync** cryptohack / pwn.college | `activity:sync cryptohack`, `activity:sync pwncollege` | `--fresh` refetches, `--review` asks about duplicates again |
| first-time setup | `activity:setup`, `activity:setup pwncollege add <dojo>` | `remove <dojo>` keeps history |
| **import** picoctf heatmap | `activity:import picoctf` | needs `private/exports/picoctf.json` |
| **add** solves (stats + calendar) | `activity:solved add <platform>` | `picoctf` `portswigger` `tryhackme` `htb` |
| **edit** / **remove** a solve | `activity:solved edit <platform>`, `… remove <platform>` | found by name |
| list solves | `activity:solved list <platform>` | shows private names |
| rebuild their public files | `activity:solved` | |
| **record** ctf solves by hand | `activity:ctfd add` | many at once, see competitions below |
| **edit** / **remove** one ctf solve | `activity:ctfd edit "<event>"`, `… remove-solve "<event>"` | `edit` also links a write-up |
| **import** a ctf | `activity:ctfd import <file>.json` | optional, while the site is up |
| list ctf solves and ids | `activity:ctfd list` | |
| publish / hide a ctf's names | `activity:ctfd names "<event>"` | check the event's rules first |
| **remove** a ctf | `activity:ctfd remove "<event>"` | |
| after publishing a ctf write-up | `activity:ctfd` | asks before linking by title |
| log something by hand (calendar only) | `activity:add [platform] [count] [date]` | names typed here are public |
| list / edit / remove those | `activity:list`, `activity:edit <id>`, `activity:remove <id>` | |
| check everything | `test`, then `build` | |

**backup** (`data/activity/private/` is not in git; it holds your username and private names, so
keep the zip outside the repo):

```powershell
Compress-Archive -Path data/activity/private -DestinationPath "$HOME/Documents/rinverse-private-$(Get-Date -Format yyyy-MM-dd).zip"
```

**restore** on a new computer, from the repo root (overwrites files of the same name):

```powershell
Expand-Archive -Path "$HOME/Documents/rinverse-private-<date>.zip" -DestinationPath data/activity -Force
```

if a command says a list "is missing solves", restore the newest backup rather than starting over.

### syncing

```sh
bun run activity:setup               # usernames, saved only on this computer
bun run activity:sync                # every enabled platform
bun run activity:sync cryptohack     # one platform
bun run activity:setup pwncollege add <dojo id or url>
bun run activity:setup pwncollege remove <dojo id or url>
bun run activity:sync --review       # answer the duplicate questions again
bun run activity:sync --fresh        # ignore the one-hour reply cache
```

the same can be done in studio, under practice, with a review before anything is saved.

usernames and raw replies live in `data/activity/private/`, which git ignores.
synced solves are written to `data/activity/<platform>.json` after a preview and
a yes. records are only ever added; an empty or failed reply changes nothing.

when synced solves meet an unnamed count you typed for the same day, sync asks
whether they are already included, additional, or to be reviewed later.

supported:

- cryptohack, through the api documented in its
  [faq](https://cryptohack.org/faq/).
- pwn.college, per configured dojo, through an endpoint that is public but
  undocumented (see [its source](https://github.com/pwncollege/dojo)). no rule
  was found that allows or forbids this, so it stays off until you enable it.
  removing a dojo keeps what was already imported. the same solve in two dojos
  counts once, using `data/activity/private/pwncollege-ledger.json`; back that
  file up if you move computers.

### picoctf

CyLab Security Academy offers no export, but your own profile's week view shows
solves per day. only those dates and numbers are imported, never names.

1. get `picoctf.json`: run `scripts/picoctf-snippet.js` in the browser console
   on your profile page, or write it yourself as `{ "2026-07-08": 10 }`.
2. move it to `data/activity/private/exports/`.
3. `bun run activity:import picoctf`

importing again adds new days and raises changed ones; a day is never lowered
or removed. a day's number already includes manual entries and write-ups for
that day.

picoctf and portswigger don't give a date per solve, so you add it yourself. names stay in
`data/activity/private/<platform>-solved.json`, and only counts go to `data/solved/`
(shown at `/solved/<platform>/`).

`add` also asks when you solved it (enter for today, a date, or `u` for unknown). dated solves
appear on the calendar as nameless counts in `data/activity/<platform>-solved.json`, and are part
of, not on top of, picoCTF's daily totals. undated ones are only counted in the statistics.

```sh
bun run activity:solved add picoctf         # or portswigger
bun run activity:solved edit picoctf
bun run activity:solved remove picoctf
bun run activity:solved list picoctf
bun run activity:solved                     # just rebuild counts and calendar
```

`tryhackme` and `htb` work the same way: `bun run activity:solved add tryhackme` (or `htb`).

### ctf competitions

`/solved` counts competitions from two places, each challenge once: published write-ups in a
competition folder, and solves you record. a recorded solve needs no write-up and no working
event website. `activity:competition` is another name for `activity:ctfd`.

```sh
bun run activity:ctfd add "Example CTF 2026"
```

then one line per solve, and an empty line to finish. leave the date empty (or `u`) if unknown:

```text
name | category | 2026-03-14
another one | web
```

challenge names stay in `data/activity/private/ctfd.json`; `data/competitions.json` gets the
event name and, per solve, a random id, the category and the date. after checking the event's
rules, `names "<event>"` publishes that event's names (run it again to hide them). also `list`,
`edit`, `remove-solve`, `remove`.

**linking a write-up.** a link is never guessed: the command asks when a title matches, `edit`
lets you pick one, or put `uid: solve:<id>` (ids from `data/competitions.json`) or
`uid: ctfd:<event-folder>/<challenge id>` in the write-up. until it is linked, a write-up in a
category that has an unlinked solve is counted as that solve, not as an extra one, and the build
warns. the event's folder name must be the event name in kebab-case.

**importing from CTFd**, while the site is still up:

1. log in, open `https://<event>/api/v1/users/me/solves` and save the page as
   `data/activity/private/exports/<event>.json`.
2. if that shows a login page or an error, make an access token in the event's settings and
   run this in your own terminal (never paste the token anywhere else):

   ```powershell
   curl.exe -H "Authorization: Token <token>" -H "Content-Type: application/json" https://<event>/api/v1/users/me/solves -o data/activity/private/exports/<event>.json
   ```
3. `bun run activity:ctfd import <event>.json`, type the event name, check the preview, confirm.

use your own solves, not the team list. times are turned into WITA days. a solve with the same
name and category as a recorded one is only merged if you say so.

### data format

```json
{
  "id": "m4k2q",
  "day": "2026-03-14",
  "source": "picoctf",
  "kind": "solve",
  "count": 3
}
```

| field      | meaning |
| ---------- | ------- |
| `day`      | local date (Asia/Makassar), stored as is |
| `source`   | `picoctf` `pwncollege` `cryptohack` `tryhackme` `htb` `rootme` `portswigger` `ctf` `other` |
| `kind`     | `solve`, `room`, `event` |
| `count`    | how many activities this record stands for |
| `title`, `category`, `event` | optional, shown publicly |
| `uid`      | optional stable name such as `htb:machine`, used to merge the same solve |
| `writeup`  | optional `<group>/<challenge>` of the write-up about it |

this repo is public: no tokens, account ids, timestamps or flags. the build
rejects unknown fields and anything that looks like a flag. keep raw account
exports in `data/activity/private/` (ignored by git). only name retired hack
the box content.

### counting rules

- a solve and publishing its write-up are two activities.
- records with the same `uid` or `writeup` are one solve; the earliest day wins.
- an unnamed count (`3 solves`) already includes solves that day which are known
  from write-ups or imports for the same platform, so it is never added twice.
- matching titles are never merged; the build prints a `[activity]` warning.
- a write-up without `solved` adds no solve, and `imported` dates never count.

the two views count different things on purpose:

- **calendar**: activities per day. dated solves, rooms, picoctf's daily totals (which can
  include things that are not solves), hand-logged entries and published write-ups.
- **`/solved`**: unique challenges, rooms and labs, dated or not. it leaves out hand-logged
  `activity:add` entries and write-ups. practice platforms and competitions are listed apart.

cell levels are set by `LEVELS` in `src/lib/activity.ts` (1, 2, 3–4, 5+).

`bun test` runs the counting and command tests.

## pixel art

category icons are drawn as text grids in `src/lib/pixel-art.ts` (one character,
one pixel). a new category needs a line in `src/lib/categories.ts` plus a 16x16
and a 24x24 drawing; the build fails until both exist. check them at
`http://localhost:4321/preview/icons` (local only).

`bun run build` passes `--force` to astro, so deleted write-ups can't linger in
the local content cache.

## studio

a local dashboard for the content in this repository. it is not part of the website.

```powershell
bun run studio
```

it prints a link that works once, within two minutes (press enter for a new one). `ctrl+c`
stops it. it listens on `127.0.0.1` only. `STUDIO_PORT` changes the port (default 4310).

it has a dashboard, a write-up editor, an import center, a competition manager, a practice
manager, version history, a publish review, and backups.

### writing

"new writeup" asks for a title, event and category. the editor has write, split and preview
modes, a focus mode, and a details panel for everything that would go in the frontmatter.
it saves a moment after you stop typing; until then a copy stays in the browser. if the file
changed somewhere else (vs code, another tab), saving pauses and asks. published articles are
never edited directly: changes go to a working copy in `drafts/_working/`.

images: paste, drop or pick a png, jpg, gif or webp (10 MB at most). they land in the
article's `assets/` folder.

| keys | does |
| --- | --- |
| `ctrl+s` | save now |
| `ctrl+b`, `ctrl+i`, `ctrl+shift+x` | bold, italic, strikethrough |
| ``ctrl+` ``, `ctrl+k` | inline code, link |
| `ctrl+alt+1` to `4` | heading 1 to 4 |
| `ctrl+alt+m`, `ctrl+alt+shift+m`, `ctrl+alt+h` | inline math, display math, inline spoiler |
| `ctrl+alt+w`, `s`, `p` | write, split, preview |
| `ctrl+shift+f`, `esc` | focus mode, leave it |
| `ctrl+f`, `ctrl+z`, `ctrl+y` | find, undo, redo |

### history

"history" in the editor lists earlier versions, compares one with now (details and text), and
restores it. what you had stays in the list, and nothing is deleted automatically. restoring
a published article only changes its working copy.

### importing old writeups

"import center" reads a .pdf or .docx on this computer, next to an editor. you choose the
sections that are yours, fix the text, fill in the details and look at the pictures. after a last review
each chosen section becomes a private draft. nothing is chosen, guessed, rewritten or published for you.

drafts are all it makes, unless you tick "also put these in my competition solves" in that review. then you say per
challenge: my solve, the same as one i have, or only a draft. you see the new totals first, and
drafts and solves are saved together or not at all. "said twice?" lists lines such as `points: 100`
that are in the details already, so you can take them out of the text.

first it asks where the document is from: the event, its dates, the day most were solved. what
the document says is filled in for you to check. every challenge gets these, one challenge can
always differ, and changing them later never touches what you edited yourself. "compare details"
shows all chosen challenges in one table. pictures with something drawn over them stay out until
you decide.

it needs a separate converter, which is private and not in this repository. import center says
what to do when it is missing. the website and the rest of studio work without it. how it
connects, and how long unfinished imports are kept: [studio/services/import](studio/services/import/README.md).

### competitions

"competitions" keeps your ctf solves, with or without a write-up. add a competition (a name is
enough), then "add solves": type rows, paste from a spreadsheet, or open a csv or a ctfd export.
with a team export you tick which solves are yours. every save first shows what changes: totals,
calendar days, duplicates and files. "undo" and "earlier versions" bring a list back.

the list lives in `data/activity/private/ctfd.json`, the same file `bun run activity:ctfd` uses.
only the event name, category and day of a solve become public. challenge names, exact times, team
details, ranks and notes stay on this computer. removing a solve never removes its write-up.

**from its ctfd** on a competition reads your solves from the site while it is up. make an access
token there (settings, access tokens) and paste it in studio, never anywhere else. it is kept in
memory, sent to that one https site, and forgotten when you lock, stop studio, or do nothing for
half an hour. solves of teammates are left out; from a team's list you choose the person. everything
still goes through the table and the review. if the site is gone or has no tokens, open a file.

showing challenge names is still done with `bun run activity:ctfd`.

### practice

"practice" has your platforms, one by one, and a backlog of things to try.

- **add solves**: type rows, paste from a spreadsheet, or open a csv. only a name is needed. an
  unknown date stays empty: the solve counts, but is not on the calendar.
- **a total**: when you only know the platform's number, "set a total". solves you list later are
  part of that number, unless you say one is new. then it goes up by one.
- **synced platforms** (cryptohack, pwn.college) come from "sync". you can add notes, tags and
  links to those solves, and a sync never touches them.
- **add platform**: any other one. it starts private: not on the website, and not in its numbers.
  "show it on the website" publishes its name, counts per category and days, never challenge names.
- **backlog**: want to try, in progress, stuck. never public, counts nowhere. "solved it" makes the
  record and takes your notes along. "revisit" is only a mark, so nothing counts twice.
- **write-ups** are optional: start a draft from a solve, or link one you have.

picoctf, portswigger, tryhackme and hack the box use the same private lists as
`bun run activity:solved`, so both keep working. everything else is in
`data/activity/private/practice.json`. a public platform of your own also gets `data/practice.json`
and nameless days in `data/activity/practice.json`.

### syncing in studio

practice, then "sync". set the accounts up once with `bun run activity:setup`.

1. **check** asks a platform. nothing is saved, and one that fails does not stop the other.
2. **review** shows the new solves, the totals before and after, the days and the files.
3. **save** makes a backup and writes it. "undo" and "earlier versions" bring the old list back.

a solve is recognised by its id, so syncing twice adds nothing. you are asked when only you can know:
a new name for an old solve, something you typed by hand before, another date, or an item in your
backlog. solves the platform stops listing stay, unless you remove them there. an empty, broken or
incomplete answer is never used. notes, tags, drafts and competitions are not touched.

"look for updates when i open studio" is off by default. it asks at most every six hours and only
tells you. the history is in `.studio/sync.json`: dates and counts, no challenge names, usernames or replies.

| platform | how | dates |
| --- | --- | --- |
| cryptohack | sync, its documented public api | day of each solve |
| pwn.college | sync, a public but undocumented api | time of each solve, kept as a day |
| ctfd competitions | access token, for this session | time of each solve, private |
| picoctf | by hand; daily counts from a file (`activity:import picoctf`) | per day, not per challenge |
| portswigger | by hand | none |
| tryhackme, hack the box | by hand: their terms do not allow bots | what you write down |

### publishing

"review & publish" shows everything first: the address, dates, social card, article, the
files that become public, and checks. errors block; warnings are your call. nothing in the
article is ever changed for you. spoilers only hide text on screen, so the source still has it.
click a line number to jump there in the editor. pictures are not checked, so look at them.

a write-up is tied to its recorded solve by an id, not by its title or folder name. if studio
cannot tell which solve it is about, it asks instead of guessing, so nothing is counted twice.

publishing makes a backup, moves the article and the images it uses into
`src/content/writeups/`, updates `event.yaml` and the competition data, and runs the site
build. if the build fails, every file is put back and you see the likely cause. if studio or the computer stops half-way,
the dashboard offers to finish or undo it. then commit and push yourself: studio never runs
git and never deploys.

- **update**: edit a published article, then "review changes". the first publication date stays.
  changing the slug changes the address, and the old one stops working (there is no redirect).
- **unpublish**: in the details panel. the article and its images go back to `drafts/`; the
  recorded solve stays. it does not erase git history or copies elsewhere.

### backups

one is made the first time you open studio each day, if something changed, and before a
delete, a restore, a publish or a change to your competitions or practice. a backup is a folder of copies with
checksums, in `Documents/rinverse-backups` (change it with `STUDIO_BACKUP_DIR` or `"backupDir"`
in `.studio/settings.json`; it must be outside the project). a restore shows what it would
change first, asks, saves a safety copy, and never deletes anything. backups include private
data, so treat that folder as private.

`bun run typecheck:studio` checks studio's types. `bun run check:studio` clicks through the most
important parts in the edge or chrome you already have, on a made-up project. ci does not run it.

## roadmap

- activity calendar, later: maybe a scheduled sync with github actions
- more mascot moments: magnifier cat for empty search results, sleeping cat on
  an empty projects page
