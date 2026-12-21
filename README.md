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
2. for a competition or platform, copy `_template/event.yaml` into it once.
3. copy `_template/challenge.md` to `<group>/<challenge>.md`, or to
   `<group>/<challenge>/index.md` when it has images (put them in `assets/`
   and write `![alt](./assets/x.png)`).
4. write it, delete `draft: true`, check it locally, then commit and push.

only `title`, `category` and `date` are required. the url is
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

## pixel art

category icons are drawn as text grids in `src/lib/pixel-art.ts` (one character,
one pixel). a new category needs a line in `src/lib/categories.ts` plus a 16x16
and a 24x24 drawing; the build fails until both exist. check them at
`http://localhost:4321/preview/icons` (local only).

`bun run build` passes `--force` to astro, so deleted write-ups can't linger in
the local content cache.

## roadmap

- activity calendar (solves and publications, from `getActivities()`)
- custom open graph images
- more mascot moments: magnifier cat for empty search results, sleeping cat on
  an empty projects page
