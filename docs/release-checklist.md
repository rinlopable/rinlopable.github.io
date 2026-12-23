# v2.0 release checklist

Automated checks cannot cover these. Tick them by hand, in this order.

## 1. first studio backup

```powershell
bun run studio
```

- [ ] settings, backup: **back up now**. it says how many files it took
- [ ] "last one" shows just now, and "not in it yet" says nothing
- [ ] "where they are" is outside the project (normally `Documents\rinverse-backups`)
- [ ] **look now** under "is everything in order?": nothing wrong
- [ ] "all backups, and restoring", **preview restore** on it: nothing to restore. stop there
- [ ] copy the backup folder to a second place (usb or cloud drive of your own). it holds private data

## 2. git privacy review, before pushing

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
backups. The third should print nothing. To look for something private that was committed once and
removed later:

```powershell
git log --all --stat -- drafts .studio data/activity/private .env
```

## 3. iPhone Safari, before pushing (same wi-fi)

```powershell
bun run build
```

```powershell
bun run preview --host
```

Open the "Network" address on the phone. If windows asks, allow private networks only. This serves
the built public site, never studio. Stop it with Ctrl+C.

- [ ] home, writeups, projects, tags and solved pages, in light and dark, upright and sideways
- [ ] nothing scrolls sideways except the activity calendar
- [ ] tap a calendar day, a radar name, the theme button, the cat
- [ ] with reduce motion on (settings, accessibility, motion) nothing slides or fades
- [ ] once something is published: its write-up or project page, code, tables, formulas, and
      opening, zooming and closing an image

## 4. Firefox and screen reader

- [ ] Firefox: the same pages in both themes
- [ ] keyboard only: Tab reaches everything, the focus is always visible, Escape closes, focus returns
- [ ] browser zoom at 200%: nothing is cut off
- [ ] VoiceOver or NVDA: the headings list makes sense, links and buttons say what they do, the radar
      reads its numbers and its table is reachable

## 5. real platform connections (only when you start them)

Back up first. One platform at a time, under practice, "sync". **check** and **review** save nothing:
compare totals and a few names with your profile, then "not now". Save only when it all matches.

- [ ] cryptohack
- [ ] pwn.college
- [ ] picoCTF: choose the daily activity file, look, cancel
- [ ] ctfd: a finished competition that allows it, a short-lived token, "connect", "get my solves",
      compare, then "clear the table", "disconnect", and delete the token on their site
- portswigger, tryhackme and hack the box have nothing that connects. enter those by hand

Stop if a total is lower than expected, a name is not yours, or a question makes no sense.

## 6. google calendar .ics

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

## 7. after deploying

- [ ] github, actions: test, build and deploy are all green
- [ ] the live site opens after a hard reload, in both themes, on phone and computer
- [ ] home shows the same total solves and active days as studio's statistics for this year
- [ ] solved pages show counts only for picoCTF and PortSwigger, no names
- [ ] `/rss.xml`, `/sitemap-index.xml`, a link preview and a made-up address (404) work
- [ ] Lighthouse on the live home and solved pages
- [ ] to roll back: revert the commit and push again
