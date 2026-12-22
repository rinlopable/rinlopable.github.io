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

1. pick a group folder in `src/content/writeups/`, one per competition
   (`example-ctf-2026`), platform (`cryptohack`) or your own notes (`notes`).
2. for a competition or platform, copy `_template/event.yaml` into it once. `team` is optional and
   not shown; each write-up is about a challenge you solved yourself.
3. copy `_template/challenge.md` to `<group>/<challenge>.md`, or to
   `<group>/<challenge>/index.md` when it has images (put them in `assets/`
   and write `![alt](./assets/x.png)`).
4. write it, delete `draft: true`, check it locally, then commit and push.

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

`draft: true` write-ups are never loaded into a production build, pictures included
(`src/lib/published-only.ts`, checked by `tests/drafts.test.ts`). anything in `public/`
is always deployed, so keep write-up assets next to the write-up. a committed draft is
still readable in this public repository.

## activity calendar

the homepage shows a calendar once there is at least one real activity. it is
built from `data/activity/manual.json` and the `solved` / `date` fields of
published write-ups, plus the files written by the commands below. the site itself
fetches nothing; only `activity:sync` talks to a platform, and only when you run it.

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
| **import** a ctf | `activity:ctfd import <file>.json` | see ctf competitions below |
| list ctf solves and ids | `activity:ctfd list` | |
| publish / hide a ctf's names | `activity:ctfd names "<event>"` | check the event's rules first |
| **remove** a ctf | `activity:ctfd remove "<event>"` | |
| after writing a ctf write-up | `activity:ctfd` | links it to its solve |
| log something by hand (calendar only) | `activity:add [platform] [count] [date]` | names typed here are public |
| list / edit / remove those | `activity:list`, `activity:edit <id>`, `activity:remove <id>` | |
| check everything | `test`, then `build` | |

to fix a date or name on a ctf solve, `remove` the event and import it again (an import never
replaces a saved date).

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

### ctf competitions (CTFd)

1. log in to the event, open `https://<event>/api/v1/users/me/solves` and save the page as
   `data/activity/private/exports/<event>.json`. do it soon, events get taken down.
2. if that shows a login page or an error, make an access token in the event's settings and
   run this in your own terminal (never paste the token anywhere else):

   ```powershell
   curl.exe -H "Authorization: Token <token>" -H "Content-Type: application/json" https://<event>/api/v1/users/me/solves -o data/activity/private/exports/<event>.json
   ```
3. `bun run activity:ctfd import <event>.json`, type the event name, check the preview, confirm.

use your own solves, not the team list. times are turned into WITA days. challenge names stay
private; after checking the event's rules, `bun run activity:ctfd names "<event>"` publishes
them for that event (run it again to hide them). also `list`, `remove "<event>"`.

for a write-up about one of these, put it in `src/content/writeups/<event-name-in-kebab-case>/`,
give it the challenge name as `title` (or `uid: ctfd:<event-folder>/<id>`, ids from
`activity:ctfd list`), set `solved`, and run `bun run activity:ctfd`. it then counts as that solve,
not an extra one. the build warns about a write-up that is not linked.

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

## roadmap

- activity sync: importers for picoctf and ctfd exports next (each verified
  first)
- activity calendar, later: maybe a scheduled sync with github actions
- custom open graph images
- more mascot moments: magnifier cat for empty search results, sleeping cat on
  an empty projects page
