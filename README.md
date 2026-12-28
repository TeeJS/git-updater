<p align="center">
  <img src="docs/logo.png" alt="git-updater" width="440">
</p>

**Install and update your apps straight from their own sources. Windows, macOS and Linux.**

A ton of great software ships on GitHub, on a vendor's own download page, or through a
package listing — and nothing keeps all of it updated. git-updater is a self-hosted
**Ninite replacement**: you pick the apps, it checks their latest releases and updates
them, portable apps and installed programs alike. No accounts, no store, nothing running
unless you ask — just your list, and for every app a plain statement of **where its file
comes from**.

## Get it

Grab the build for your machine from **[Releases](https://github.com/TeeJS/git-updater/releases)**.

| | Download | Run it |
|---|---|---|
| **Windows** | `git-updater-<v>-<arch>.zip` (x64, arm64) | unzip anywhere, run `git-updater.exe` |
| **macOS** | `git-updater-<v>-mac-arm64.dmg` (Apple Silicon) | open it, drag to Applications |
| **Linux** | `git-updater-<v>-linux-<arch>.tar.gz` (x64, arm64) | extract anywhere, run `git-updater` |

No setup and no admin rights, and closing the window exits everything — unless you turn on
the optional background mode in Settings (start at login, keep running in the tray).
Windows builds are Authenticode-signed (Thomas Schmitz, via Azure Trusted Signing); macOS
builds are Developer ID signed and notarized.

**On macOS, only notarized apps will run** — see [below](#on-macos).

An AppImage is published too. It needs `libfuse2`, which recent Ubuntu releases no longer
install by default, so on many current systems it will not start unless that is present.
The tarball has no such requirement, which is why it is the recommended Linux download.

## What it does

- **One box: a name, a GitHub URL, or any https address.** Press **Add an app** (next to
  *Check all*) and type `vlc`, paste a GitHub or GitLab/Codeberg project, or paste a
  vendor's download folder (`download.blender.org/release/`). The *Add an app* window lists
  the sources it found and, for each, the exact file this computer would get, the host it
  downloads from and whether it can be verified. You pick one; the window closes and the
  new row is checked. The Add row under the list works too, and opens the same window
  whenever there is a choice to make, so results never land somewhere you might not look.
  It figures out the right download by itself — platform, architecture, archive vs
  installer, even matching the format an app is already installed in (MSI vs EXE on
  Windows, deb vs rpm on Linux) so you never end up with duplicates.
- **Five kinds of source, always shown.** GitHub releases; GitLab and Gitea/Codeberg
  releases; **WinGet** listings on Windows and **Homebrew** listings on macOS (read as
  listings — git-updater fetches the vendor's own file and never runs `winget` or `brew`);
  and plain vendor download folders. Every row carries a source badge and the download
  host, the preview shows the full address, and the log records the host that actually
  served the file when a mirror was involved.
- **Popular apps and packs** (top right, next to *Settings*). A categorized checklist of
  well-known apps, each mapped to its real identity (the names people type, not package
  ids). Tick several, review where every file comes from, add them in one go. A *pack* is
  a named set of apps: a few are built in, you can save the apps on this computer as one,
  and export it as a file to set up another machine — a pack stores which apps, never
  which files, so the same pack works on Windows, macOS and Linux.
- **Your preferences decide.** Set a preferred source order (GitHub first, or WinGet
  first…) and a preferred type (portable or installer); when an app is available that way
  it is added without asking — no window, no choice — and the row still says where it came
  from.
- **Shows what you actually have.** *Current* comes from the system itself — the uninstall
  registry on Windows, the app bundle's own version on macOS, dpkg/rpm/flatpak/snap on
  Linux, or the portable folder — not from what some tool remembers doing. Next to it: the
  latest available version and a live status.
- **Updates on your terms.** Per-app Check/Update buttons, or *Check all* / *Update all*
  batches with live progress (Downloading 42% → Verifying → Installing). *Update all* only
  updates what you already have; a Settings switch, off until you turn it on, makes it also
  install the apps on your list that are not installed yet. Each row has an
  overflow menu: Edit, Force reinstall, Close app & update, View source, Preview selected
  file, Choose download…, Open folder, Stop tracking. *Choose download…* lists the latest
  release's files with why each does or does not suit this computer, and remembers your pick
  for later versions; a row that cannot pick a file by itself offers **Choose…** in place.
- **Scan this PC** (Windows and macOS; top right, next to *Packs*). Lists the programs you
  already have that git-updater recognizes — every app in Popular apps, whichever source it
  comes from, plus a catalog of 120+ GitHub-released tools — and takes the ones you tick to
  the same review step Popular apps uses before adding them, then returns to the main window
  with the new rows checked. Not offered on Linux, where your package
  manager already owns most of what it would find and accepting a suggestion would give
  you a second copy outside it. To add known apps you do not have yet, on any platform,
  use *Popular apps*.
- **Safe by default.** Anything that is not GitHub is fetched over HTTPS only, on every
  hop. A checksum is verified whenever one exists — pinned by a WinGet or Homebrew
  listing, or published beside the file — and a mismatch always stops the install. When a
  vendor publishes none the app says so, on the row and in the log; a Settings switch,
  *Only install files that have a checksum*, refuses those files outright. Portable
  updates are transactional — a failed or interrupted update restores the previous version completely,
  and your settings inside the app folder survive. Once the new files are in place, a
  backup folder that could not be removed is logged as a warning. The install is recorded
  and later updates can proceed. Installers that need admin rights fall
  back to their own window with a normal UAC prompt. On Windows, the Settings switch
  *Ask for administrator permission once per update run* installs them together at the end
  instead, behind one Windows prompt; git-updater itself never runs as administrator. On Debian
  and Ubuntu family Linux the same switch installs `.deb` updates together behind one password
  prompt. It needs `pkexec`: if that is not installed, Settings says so under the switch and offers
  to install it.
- **Two command-line programs, installed properly.** Google Antigravity CLI (Windows, macOS, Linux)
  and Agent Room (Windows) have no setup program. Added as *Installer*, git-updater puts the program
  in the folder its own install script uses, runs Google's `agy install` step so a new terminal finds
  `agy`, and puts the previous version back if anything fails. A checksum is required, and on Windows
  the publisher's signature is checked too. Agent Room's skill text still updates separately, with
  `agent-room update-skill`.
- **Quiet by default.** Out of the box nothing runs at startup, nothing phones home, and
  closing the window quits — on macOS too, where it does not linger in the dock. If you would
  rather it stayed available, Settings has two switches, both off until you turn them on:
  *start at login*, and *keep running in the tray* (closing the window hides it to an icon
  instead of quitting; right-click the icon for Open, Check now and Quit). On Windows a third,
  **Save memory while the window is closed** (shown once *keep running* is on), lets git-updater
  exit and leaves only a small signed tray program, `git-updater-tray.exe`, in the install
  folder: it holds the same icon and menu and starts git-updater when you open it, at sign-in
  and when a schedule is due. Opening then takes a moment. It can also check for
  updates on a schedule you write cron-style, such as `47 2 * * 2#1` for the first Tuesday of
  each month at 2:47 AM, and tell you with a notification. It never installs anything on its
  own unless you turn on the separate **Install** schedule, and even then it only touches apps
  you ticked in the **Auto-update** column that are already installed. It never opens an
  installer window or permission prompt: an installer that needs your permission is skipped
  and reported as "needs you". A running app is only ever asked to close, unless you turn on
  **Force close apps that do not close** (off by default; a forced close can lose unsaved
  work). If an app still does not close, the message names the program that is running. On
  Windows, an app's background service does not count as the app being open. *Start at login* can do the same work once at sign-in: **When it starts at sign-in**
  offers *Just open*, *Check*, *Check and ask me* or *Check and update*, with the same rules,
  and can quit again when nothing is left for you. It even tells you when
  git-updater itself has a new release. Settings has two more switches for that, both off:
  *check for git-updater updates when it opens*, and *auto-update git-updater* (updated by the
  Install schedule like a ticked app, then it restarts, quietly if the window is hidden).

## Favorites

Your own apps and packs, added to the Popular apps window beside the built-in list, from one
file you write by hand: `favorites.yaml`, in the same folder as your settings.

| | |
|---|---|
| Windows | `%APPDATA%\git-updater\favorites.yaml` |
| macOS | `~/Library/Application Support/git-updater/favorites.yaml` |
| Linux | `~/.config/git-updater/favorites.yaml` |

**Settings → Edit favorites file** (or **My favorites…** in Popular apps) opens it in your
editor. The first time, it is created with commented examples, so the file explains itself.
git-updater only reads this file, so you can copy it to another computer or keep it in a
synced folder.

```yaml
apps:
  - VLC media player              # an app already in Popular apps: pinned to "My favorites"
  - sharkdp/fd                    # any GitHub project, as owner/repo
  - name: My Tool                 # anything else: a name and at least one source
    category: My tools            # optional; "My favorites" when left out
    description: Syncs my notes   # optional; one line, shown when you hover over the app
    repo: someone/my-tool         # GitHub
    winget: Vendor.MyTool         # Windows
    brew: my-tool                 # macOS
    site: https://example.org/downloads/my-tool/    # a vendor's download folder

packs:
  - name: Work laptop
    description: What goes on every work computer
    apps: [VLC media player, 7-Zip, My Tool, sharkdp/fd]
```

| Field | Meaning |
|---|---|
| `name` | What the app is called. Required unless `repo` is given. |
| `category` | The heading it appears under. An existing one is joined; a new one is added. |
| `description` | One line, up to 100 characters, shown when you hover over the app. Every built-in app has one; on a pinned app (`- name: 7-Zip` with a `description`) yours replaces it under My favorites. |
| `repo`, `winget`, `brew`, `site` | Where it comes from. At least one. The app is offered wherever one of them applies. |
| `aliases` | Other names that find it when typed into Add an app. |
| `platforms` | Limit it to some of `windows`, `mac`, `linux`. |
| `type` | `installer` or `portable`, when only one makes sense. Otherwise your setting decides. |

- A pack names each app the way it is named in the file or in Popular apps, or as `owner/repo`.
- A favorite is not added to your list by itself: tick it in Popular apps, or add a pack.
  Either way you review where every file comes from first.
- A row can name an app and its sources, nothing else: no install switches, paths or commands.
- An entry that cannot be used is skipped, and Popular apps says which one and why.
- JSON is accepted too.
- **Private GitHub repositories work**, as favorites or added any other way, when the GitHub
  token in Settings can read them: create it with those repositories selected and *Contents*
  set to *Read-only*. The token is only ever sent to `api.github.com`.

Two ways to skip the typing: **Save as pack…** in Popular apps saves the apps you have ticked,
and **Copy as favorite** in an app's ⋯ menu copies the ready-made line for it.

## On macOS

**Only notarized apps will run.** git-updater will install any app you point it at, but
on Apple Silicon macOS refuses to LAUNCH anything that is not notarized — including an app
signed with a valid Developer ID that was simply never notarized, which it treats exactly
as it treats an unsigned one. git-updater cannot change that, and does not try to.

**Downloads keep their quarantine flag.** macOS attaches it, Apple's own copy tool carries
it across unchanged, and git-updater does not strip it. One consequence worth knowing: an
app you had previously approved by hand is replaced whole by an update, and the new copy
arrives carrying the download's own quarantine — so your earlier approval does not carry
over with it.

**An update that would damage an app is rolled back.** A macOS application is sealed, and
a single stray file inside it stops macOS accepting it. If an update leaves a bundle whose
signature no longer verifies, git-updater puts the previous version back rather than
leaving you with the damaged one.

**git-updater updates itself in place on Windows and Linux**, where the new version is
installed in its own folder and the launcher switches to it on next start. Run from the
AppImage, it replaces the AppImage file itself (same name, same place) and starts it again;
if that file is in a folder you cannot write to, it offers the download instead. On macOS it
tells you a new version exists and sends you to the release page instead: an app bundle is
the unit macOS launches, so there is nowhere to put a launcher that is not itself inside
the thing being replaced.

## Quick start

1. Open Settings (top right) and pick your **portable apps folder** (`C:\PortableApps`,
   `~/Applications`, `~/Apps` — wherever you like).
2. **Add an app** (next to *Check all*) → type an app's name or paste its address → **Find**
   → in the list, press *Add as Portable* or *Add as Installer* on the source you want.
   To add several at once, use **Popular apps** (top right) instead.
3. **Check all**, then **Update all**. An app you don't have yet gets its own **Install** button.
   That's it.

Prefer beta builds for a specific app? Tick *include beta (pre-release) versions* when
adding it.

### Compact view (optional)

Lots of apps? Tick **Compact** in the header. Each app becomes one line (status dot, name,
current → available version, its button), and the lines flow into as many columns as the
window is wide enough for. The source and type are in the name's tooltip and the **⋯** menu,
which also has the auto-update switch. Untick it to get the full list back.

### Categories (optional)

Want games in `C:\Games` and everything else in `C:\Apps`? Turn on **Settings → Apps and
display → Group apps into categories**. It is **off by default**, and while it is off nothing
about the app changes.

- Add a category in Settings with a name and a folder, then use **⋯ → Move to …** on an app.
  The list groups apps by category; click a header to collapse it.
- Moving a portable app to another category, or changing a category's folder, moves the app's
  files too. You are shown exactly which folders will move first. If one cannot be moved (the
  app is running, the new folder already has files), nothing is changed.
- Want one app somewhere else entirely? **⋯ → Edit…** and set its **Folder**; leave it empty for
  the default.
- Drag apps into your own order within a group (when no column is sorted), and drag category
  headers to reorder them.

Turning the switch off again never moves a file: apps stay where they are and keep updating.

## For developers

```bash
npm install && npm start   # run from source
npm test                   # engine tests
npm run dist               # build the portable zips (signed when the machine has the signing setup)
```

`npm run dist:mac` and `npm run dist:linux` build the other two (each must run on that OS).

There's also a headless CLI (`node bin/watch.js check|update`) for scripting. Config lives in
git-updater's own folder — `%APPDATA%\git-updater\` on Windows, `~/Library/Application
Support/git-updater/` on macOS, `~/.config/git-updater/` on Linux. Per-app overrides (asset
patterns — also settable from a row's *Choose download…* — custom install dirs, installer switches), architecture notes, and design details
are in **[docs/INTERNALS.md](docs/INTERNALS.md)**.

## License

MIT. See [LICENSE](LICENSE).
