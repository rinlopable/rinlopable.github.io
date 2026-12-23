# v2.0 release checklist

Automated checks cannot cover these. Tick them by hand before and after pushing.

## before pushing

- [ ] `bun test`, `bun run typecheck:studio`, `bun run check:studio` and `bun run build` pass
- [ ] in studio: **back up now** (settings, backup & recovery), and check the folder is outside the project
- [ ] review what git will publish (see "git privacy review" below)

## git privacy review

```powershell
git ls-files
```

```powershell
git log origin/main..HEAD --stat
```

```powershell
git ls-files -ci --exclude-standard
```

The first two should list nothing from `drafts/`, `.studio/`, `data/activity/private/`, `.env` or
backups. The third should print nothing (no tracked file that is meant to be ignored). To look for
something private that was committed once and removed later:

```powershell
git log --all --stat -- drafts .studio data/activity/private .env
```

## calendar files (google calendar)

Use a separate, empty google calendar made for this test, and delete it afterwards.

- [ ] import `tests/fixtures/ics/manual-test-1.ics` into it. with the time zone set to
      Asia/Makassar, Lagoon is 16 Jan 09:00, Midnight Cup is 24 Jan 00:00, All Day Jam is 30 Jan
- [ ] studio, calendar, upcoming: **import .ics** the same file. four competitions, same times,
      and Lagoon and Reef shown as overlapping
- [ ] import it again: everything is "same", nothing is added
- [ ] import `manual-test-2-changed.ics`: Lagoon moves to 23 Jan, Reef becomes cancelled, and Lagoon
      now overlaps Midnight Cup instead
- [ ] set a registration deadline on one, **export all** with deadlines ticked, and import that
      file into the google calendar. check for doubled entries
- [ ] export the test calendar from google and import it into studio: times unchanged
- [ ] delete the four made-up competitions and the test calendar

Studio never writes reminders into a calendar file. Set reminders in google calendar itself.

## real platform connections (only when you start them)

- [ ] back up first
- [ ] one platform at a time, from studio, sync. read the review before saving anything
- [ ] counts match the platform's own profile page
- [ ] nothing private (names of challenges that stay private, usernames, tokens) shows in the preview
- [ ] ctfd: paste the token for one session only, then lock studio

## iPhone Safari

- [ ] home, a write-up, a project, solved pages, in light and dark, upright and sideways
- [ ] nothing scrolls sideways except code, tables, formulas and the activity calendar
- [ ] tap a calendar day, a radar name, an image (open, pinch, close), the theme button
- [ ] with reduce motion on (settings, accessibility, motion) nothing slides or fades

## screen reader (VoiceOver on iPhone, or NVDA on Windows)

- [ ] headings list makes sense on a write-up
- [ ] links and buttons are named by what they do
- [ ] the radar chart reads its numbers, and its table is reachable
- [ ] opening an image is announced, and closing returns to where you were

## Firefox

- [ ] the pages above, and keyboard only. page fades are not expected there

## after deploying

- [ ] the live site opens, a hard reload shows the new version
- [ ] `/rss.xml`, `/sitemap-index.xml` and a link preview work
- [ ] Lighthouse on the live site
- [ ] to roll back: revert the commit and push again
