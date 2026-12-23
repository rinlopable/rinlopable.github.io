# import center

turns an old document into private drafts. studio does not read documents itself: a separate
converter on your own computer does. it is not part of this repository, and neither are its
dependencies. the website, its build and its tests never need it, and without it everything
else in studio works as usual.

## where studio looks for the converter

1. `STUDIO_IMPORTER_DIR`
2. `"importerDir"` in `.studio/settings.json`
3. `Documents/rinverse-tools/importer`

that folder needs a `converter.json`:

```json
{ "name": "my converter", "protocol": 1, "command": ["path/to/program", "an-argument"] }
```

the program is a path inside that folder or a full path, never something found on `PATH`.

## how they talk

studio starts the command once per question, without a shell and with only the few environment
variables a program needs. it writes one JSON request to stdin and reads one JSON answer from
stdout. `progress <step> <done> <total>` lines on stderr move the progress bar.

```
{"action": "check"}                                                   → versions, missing
{"action": "info", "source": "…"}                                     → pages
{"action": "page", "source": "…", "workspace": "…", "page": 1, "width": 1200}
{"action": "read", "source": "…", "workspace": "…"}                   → pieces, pictures, sections, warnings
```

answers are `{"ok": true, "result": …}` or `{"ok": false, "error": "a sentence to show"}`. the
types are in `sections.ts`, and `tests/fixtures/fake-converter.ts` is a small working example.
studio checks what comes back: picture names, sizes and paths are never trusted.

## files

- `converter.ts`: finds the converter, asks it, and stops it when it takes too long
- `sessions.ts`: one unfinished import on disk, and what gets deleted when
- `sections.ts`: splitting, joining, moving and undoing. shared with the browser, no file access
- `metadata.ts`: what a document says about its event and challenges, and which value wins. no file
  access, no guessing from the text of a write-up
- `aliases.ts`: the names you go by, only in `.studio/settings.json`
- `drafts.ts`: the last review, duplicates, and writing the drafts all together or not at all
- `record.ts`: which chosen sections become solves in your competitions, and what is unclear
- `routes.ts`: the only addresses the browser can use for this

## where a detail comes from

`edited by you > your recorded solve > this challenge in the document > shared details > empty`

only your own edits are stored per section; the rest is worked out each time, so a changed shared
detail reaches every field you did not touch. two different values in the document, or a document
that disagrees with a recorded solve, wait for you. "author" alone is never taken as the
challenge's author. people are shown for review and stay out of a draft's details. the days of an
event are never used as solve dates, and file dates are never used at all.

importing records a solve only when you say so in the last review, per challenge. the exact solve time stays in the private draft, and moves to
your private list when you publish.

## what is kept, and for how long

everything is in `.studio/import/<random id>/`, which git ignores.

| what | until |
| --- | --- |
| a document that was not read to the end | you discard it, or 1 day |
| the .docx itself | right after reading |
| the pdf, a matching pdf, and page pictures | the drafts are made, you discard it, or 14 days without use |
| your choices, details, edits and the pictures from the document | the drafts are made, or you discard it |

old files go when studio starts, and so does a folder that windows could not delete earlier. the last bit of typing also waits in the browser tab
(sessionStorage) until it is saved. backups do not include unfinished imports.

while drafts are being written, `.studio/journal/import.json` lists them. if studio stops half-way,
the import center offers to finish or undo it. undo removes only files that it wrote and that did
not change since. solves recorded in the same go are in the same list, so both go back together.

## equations from google docs

The Auto-LaTeX Equations add-on turns latex into pictures and keeps the latex in the link on each
picture and in its alt text. A Word export keeps both, so a .docx import writes them back as
`$inline$` or `$$block$$` math (`equations.ts`). Only the add-on's own link addresses are believed,
nothing is fetched, and anything doubtful stays a picture until you decide. Inline or block follows
where the picture stood, not the delimiter in the link. The "equations" button on the import desk
and in the editor shows each picture beside its latex. A PDF keeps no alt text, so nothing is
recovered from it, and there is no reading of latex out of a picture's pixels.

