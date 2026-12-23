# rinverse Studio as a desktop app (Windows)

Double-click the shortcut and Studio opens in its own window: no terminal, no address bar. Closing the window stops the server. `bun run studio` still works as before.

## Install

1. Have the project set up: `bun install` has run at least once.
2. Double-click `studio\desktop\install.cmd`.

That makes "rinverse Studio" on the desktop and in the Start menu. It builds a small program with the C# compiler that is part of Windows. Nothing is downloaded.

To put it on the taskbar, right-click its taskbar button while it is open and choose "Pin to taskbar".

## Repair

Run `install.cmd` again, with the window closed. Do this after moving the project folder, reinstalling bun somewhere else, or when `studio\desktop\host.cs` or the cat changes. Other Studio code changes need nothing: they are used at the next start.

## Uninstall

Double-click `studio\desktop\uninstall.cmd`. It removes the two shortcuts and what the installer made in `%LOCALAPPDATA%\rinverse-studio`. Your project, drafts and backups are not touched.

## How it behaves

- A second double-click brings the open window forward. There is never a second server.
- The window comes back with its last size, position and maximised state. If that screen is unplugged, it opens on the main one.
- Unsaved changes: the usual "leave site?" question still appears, and Studio keeps running until you answer.
- Closing during a save, publish or backup: the window goes, the server finishes first and then stops. Opening it again in the meantime uses the same server.
- Locked: close the window and open it again.
- If `bun run studio` is already running, you are told so. If another program holds port 4310, a free port is used; the theme and sidebar choice are remembered per port, so they start from the default then.
- Links to other sites open in this window's own Edge profile, not your everyday one.

## When something is wrong

`%LOCALAPPDATA%\rinverse-studio\studio.log` holds the last start. It has no passwords, tokens or login links.

## How it keeps things private

- The server is the same one: it listens on `127.0.0.1` only, with the same one-time link, session and CSRF rules.
- The one-time link is never on a command line or in the log. It is written to `run\start.html` in your own AppData folder, opened from there, and the file is removed as soon as the link is used (two minutes at most).
- The window uses its own Edge profile and only ever closes windows of that profile.
