# git-updater — internals & advanced configuration

The details that used to crowd the README. User-facing overview: [../README.md](../README.md).

## Config shape (`config.json`)

Lives in git-updater's own config folder (`src/paths.js`):

| | config + state + logs | downloads + staging |
|---|---|---|
| Windows | `%APPDATA%\git-updater\` | `%LOCALAPPDATA%\git-updater\` |
| macOS | `~/Library/Application Support/git-updater/` | same |
| Linux | `$XDG_CONFIG_HOME` or `~/.config/git-updater/` | `$XDG_DATA_HOME` or `~/.local/share/git-updater/` |

Override the config file with `GITUPDATER_CONFIG`, or either directory outright with
`GITUPDATER_CONFIG_DIR` / `GITUPDATER_DATA_DIR`.

Each app is just a repo plus **portable or installer** — git-updater picks the right file for
the running platform automatically:

| | portable | installer |
|---|---|---|
| Windows | `.zip` / `.7z` / a portable `.exe` | `.exe` / `.msi` |
| macOS | `.dmg` / `.zip` (a `.app` bundle) | `.pkg` |
| Linux | `.AppImage` / `.tar.gz` / `.tar.xz` / `.zip` | `.deb` / `.rpm` |

```jsonc
{
  "portableRoot": "C:/PortableApps",     // portable apps install to <portableRoot>/<repo>
  "categories": [                         // optional: your own groups, each with its own folder
    { "name": "Games", "dir": "C:/Games" }
  ],
  "repos": [
    { "owner": "ShareX", "repo": "ShareX", "type": "portable" },
    { "owner": "TeeJS", "repo": "open-quake", "type": "portable", "category": "Games" }, // -> C:/Games/open-quake
    { "owner": "TeeJS", "repo": "tts-stt-windows", "type": "installer" }
  ]
}
```

The chosen file matches the machine's architecture (x64 / arm64 / x86; on macOS a `universal`
build is the fallback when there is no native one) and, for installers, the **flavor of the
existing install** — an MSI-installed app gets the `.msi`, a deb-installed app the `.deb`, never
a side-by-side duplicate. Installer technology (NSIS / Inno / MSI / pkg / deb / rpm) is
**detected from the downloaded file's bytes**; an unidentifiable installer is never guessed at —
its own installer window is opened instead, with the platform's normal authorization prompt.

The per-platform tables — extension sets, reject regexes, architecture tokens and scoring
bonuses — are all in `src/platform/assets.js`, which is pure data so `core.js` keeps its
"no IO" guarantee.

Optional per-app overrides (rarely needed):
- `"asset": "*-win-x64.zip"` (glob or `/regex/`) pins a specific file instead of auto-pick.
  The app sets this itself from **⋯ → Choose download…** (below); hand-editing is no longer
  the only way.
- Portable: `"install": { "dir": "D:/Custom" }` to override the folder (it wins over a category).
  With categories switched on this is the **Folder** field of **⋯ → Edit…** (see "Categories").
- Installer: `"install": { "kind": "inno", "args": ["/VERYSILENT"] }` — required when detection
  can't identify an unusual installer (`kind` is `msi` | `nsis` | `inno` | `exe` | `pkg` | `deb` | `rpm`;
  `exe` has no switches of its own and runs only with `args`).
- `"prerelease": true` follows beta releases; `"detect"` / `"process"` override the registry
  match / process name when they differ from the repo name.
- `"tagPrefix": "desktop-v"` pins release lookup to one train, for repos that publish several
  products' releases in one place (e.g. bitwarden/clients also ships `web-v*`/`browser-v*`/
  `cli-v*` — without this, "latest release" can resolve to the wrong product entirely).

### Choose download…

Auto-pick is a score, and some releases have no right answer to score: two `.deb`s for two
Ubuntu releases, a tarball beside an AppImage, or nothing that names this platform at all.
**⋯ → Choose download…** on a row lists the latest release's files, best fit for this
machine first, each with why it does or does not suit it (another system, another
processor, installer vs portable, runs under emulation) and which one would be picked
automatically. **Use this file** saves that choice and closes; **Pick automatically**
removes it. (Ported from PlayingKarrde/git-updater `12043aa`, reworked for sources.)

- **What is saved** is the `asset` override above — no second mechanism. The picked file's
  name has the release's version replaced by `*` (`core.assetPatternFor`), so the next
  release's equivalent file matches with no prompt: `OBS-Studio-32.2.2-Ubuntu-24.04-x86_64.deb`
  → `OBS-Studio-*-Ubuntu-24.04-x86_64.deb`. A name without the version, or one whose
  wildcard would also catch a sibling, is saved exactly; a name that would itself read as a
  glob or regex is saved as an escaped, anchored `/regex/`.
- **Which sources.** GitHub, GitLab and Gitea releases, and vendor folders
  (`sources.canChooseFile`). Not WinGet or Homebrew: their listing resolves to the one
  vendor file it hash-pins, chosen on stated facts rather than names, so there is no list
  and no name to remember. The menu item is not shown there and main refuses the call.
- **What may be chosen.** A GitHub entry takes its override literally, as it always has, so
  any listed file except one of the other package type can be chosen — each with the
  warning its row carries. Every other source only ever *narrows* what this machine and
  this package type can use (`selectSourced`), so only those files have a button; the rest
  are listed with the reason. `sources.fileChoices` proves each file's saved form by running
  the real selection with it, so a choice can never be saved that the next Check refuses.
- **Rows that need a choice.** When nothing fits automatically, or a saved choice stops
  matching (the project renamed its files) or now matches several files, the selection
  error carries `chooseFile` and a plain-words `chooseWhy` — but only when the chooser has
  something to offer. The runner returns that as a failed result with `chooseFile: true`
  and the row's versions, at Check as well as on Update, and the row shows **Choose a
  download** with a **Choose…** button where its status and button already are. "Only ships
  an installer / portable builds" keeps its own fix (change the type). A plain GitHub
  check still makes no extra request for this: the selection is tried on the release
  already in hand.
- **IPC.** `asset:choices` and `asset:choose`, main window only (`fromWindow`). Main keeps
  the listing it handed out; `asset:choose` takes `{ listId, index }` — a position in that
  listing, never a file name, pattern or URL from the renderer — re-proves the override
  against the entry on disk, and saves through `saveConfigFile`. An in-page `<dialog>` in
  `ui/index.html`, not a window: nothing new to sandbox or sender-check.
- **Bad values.** `config:save` rejects an `asset` that is new or edited and cannot be read
  (an unclosed `/regex/`, a non-string). One already in a hand-edited `config.json` does not
  block saving other settings or fail the whole run: its own row asks for a new choice.
- **Private repositories.** Only the override is stored. Every run resolves it against the
  release again, so the file still carries its API address for the token fallback.

You can track the same repo as **both** portable and installed — each is a separate entry with
its own update history.

## Sources

An entry with no `source` field is a GitHub entry and behaves exactly as it always has.
Any other app carries a `source` object and a `name`:

```jsonc
{ "type": "installer", "name": "VLC media player", "source": { "type": "winget", "packageId": "VideoLAN.VLC" } }
{ "type": "portable",  "name": "Blender",          "source": { "type": "brew",   "token": "blender" } }
{ "type": "portable",  "name": "Blender",          "source": { "type": "folder", "url": "https://download.blender.org/release/" } }
{ "type": "portable",  "name": "Runner",           "source": { "type": "gitlab", "host": "gitlab.com", "project": "gitlab-org/gitlab-runner" } }
{ "type": "portable",  "name": "Forgejo",          "source": { "type": "gitea",  "host": "codeberg.org", "owner": "forgejo", "repo": "forgejo" } }
```

`owner`/`repo` on such an entry are **derived, not stored on trust**: on every load and
save `src/sources/index.js` recomputes them from `source` as
`source.<type>` / `<percent-encoded canonical ref>`. A GitHub owner cannot contain a dot, so
the two namespaces cannot collide, and a hand-edited or imported entry cannot claim one
identity while pointing at another. Everything human-facing — the row label, the name used
to find the installed app, the process filter, the portable folder — comes from `name`
(`core.appName` / `detectName` / `processName` / `folderName`), never from the opaque key.

| Provider (`src/sources/`) | Reads | Checksum | Notes |
|---|---|---|---|
| `github.js` | the GitHub REST API, via the unchanged `src/github.js` | asset digest or a sums file in the release | a thin wrap; nothing about GitHub entries changed |
| `gitlab.js` | `/api/v4/projects/<path>/releases` | a sums file among the release links | only files the project attached; generated source archives are dropped |
| `gitea.js` | `/api/v1/repos/<o>/<r>/releases` (Codeberg, Forgejo, Gitea) | a sums file among the assets | |
| `winget.js` | Microsoft's index on `cdn.winget.microsoft.com` (V2 for search and the latest version, V1 for the hash-pinned manifest) | **pinned** by the manifest | read with `node:sqlite`, `adm-zip` and `js-yaml` (FAILSAFE schema). `winget` itself is never run |
| `brew.js` | `formulae.brew.sh/api/cask/<token>.json`, and a slimmed cached copy of the index for search | **pinned** by the cask, unless the cask says `no_check` | the record is merged with its variation for this macOS release and CPU before any decision. `brew` itself is never run |
| `folder.js` | a vendor's directory listing, pasted by the user | a sums file in the folder, or `<file>.sha256` from the origin | no per-app recipe; see the header of the file for the listing dialects it reads |

Both forge providers and the folder provider pick the **highest version**, not the first
row: real feeds list a maintenance release of an old series above the newest one.

**One selection for every path.** `sources.selectAsset` chooses the file for a machine and
is used by Add, Check, Preview, dry-run and Update, so a check can never promise an update
the install then refuses. Providers that state what a file is (WinGet, Homebrew) are chosen
on those facts — platform, architecture, type, installer kind, then the flavor already
installed, scope and locale. For the rest the existing filename picker runs **after**
builds the machine cannot run have been removed (its scoring only penalises them, and a
penalty still wins when the wrong build is the only one). x64 on arm64 Windows or macOS is
allowed as an emulated fallback and is always flagged as such; it is never taken without
the user seeing it. `runner.preflight` adds the listing's upgrade rule and the checksum
setting, and gives the same answer in check, dry-run and update.

**Network rules.** Providers never call `fetch`; they are handed `ctx.net`
(`src/sources/net.js`): HTTPS only, a byte cap, and **no redirects** — a listing or API
call that is redirected is refused before any request goes anywhere else. File downloads
from a non-GitHub source are HTTPS on every hop; a redirect (vendors front downloads with
mirror networks) is followed only after the next address has been validated. Node does that
with `redirect: 'manual'`. Electron's `net.fetch` cannot — a manual redirect there is
cancelled and exposes no `Location` — so the GUI injects a resolver built on `net.request`,
whose `redirect` event fires before the hop is followed; the engine's `checkHop` decides
each one and the address that finally answers is fetched directly with redirects refused.
The declared address and the host that actually served the file are both recorded.

**Checksums** resolve to one of three states: `pinned` (the listing states the hash of this
exact file), `published` (a digest or sums file beside it) or `none`. A declared but
malformed digest, or a listed checksum file that cannot be read, is an error rather than
`none`. `"requireChecksum": true` (Settings → *Only install files that have a checksum*)
refuses a `none` file from any source, GitHub included.

**Adding.** `sources.resolve(text)` turns what the user typed into candidates: an address
is matched by shape (GitHub, GitLab, Codeberg, a WinGet or Homebrew listing page) or, for
an unrecognised host, probed for a forge API and then for a download folder. A name is
looked up only in curated places — `src/shortcuts.json`, then the WinGet and Homebrew
indexes — never by free-text search of GitHub, which is how impostor repositories get
offered. `"sourcePreference": ["winget", "github"]` and `"typePreference": "portable"` let
an **established** identity (a shortcut, or the one package whose id is exactly what was
typed) be added without the chooser; anything looser always opens the *Add an app* window
with the options (below).

### The Add an app window

Search results never appear inline under the list, where a long list would push them out of
sight: every choice is made in one window, `ui/add.html` + `ui/add.js`. It opens three ways,
and there is only ever one:

- the **Add an app** button left of *Check all* (`results:open` with no search): opens the
  window empty with the search box focused, or focuses it if it is already open;
- **Find** in the Add row under the list, whenever a choice is left to make: main already
  holds that search (`lastSearch`), so `results:open(searchId)` shows it in the window
  without resolving a second time;
- a search there that finds nothing: the same window, with the text filled in and
  "Nothing found".

The Add row keeps its direct add for the two cases with no choice to make (a pasted address
naming exactly one source, with the Portable/Installer toggle as the type; or the saved
preferences' pick). Inside the window, an app is added without showing cards only when the
saved preferences decide **both** source and type: `autoPick` found it, `typePreference` is
set, that type is available natively, and it is not already tracked. A search handed over
from the Add row never auto-adds: that row has already applied its own rule. Otherwise the
cards are shown. After a successful add, the main process sends the main window the committed
keys and the "Added … — file from …" line; that window reloads its list, shows the line and
checks the new row, and the Add window closes. A failure stays in the Add window's status
line.

**Main owns the data.** The window names a result only by search id + index. The candidates,
the inspected previews (`results:inspect` stores them per index), the re-check of the saved
preferences for an automatic add, the committed config keys and the "Added" message all stay
in the main process; nothing security-relevant round-trips through the page. `results:add`
refuses a type that main has not previewed as available, and a search id that a newer
search has replaced. In the page, a generation counter keeps a slower, older search or
inspection from painting over a newer one. While an add is in flight, the search box, Find,
the beta checkbox, Close and every Add button are disabled.

**Its own bridge.** The window loads `electron/add-preload.js`: sandboxed, context-isolated,
seven methods (`getSearch`, `onSearch`, `search`, `inspectResult`, `openSourcePage`,
`addResult`, `close`), with no access to config, updates, the token or `source:add`. Its CSP
is `default-src 'none'` with `script-src 'self'` (no inline script). Navigation and
`window.open` are blocked. Source data reaches the page as text nodes only.

**Which window is calling.** Every `results:*` handler goes through `requireAddView` and the
main window's handlers through `requireMainWindow`. `source:add` accepts only the main
window or the Popular apps window. `fromWindow()` requires the expected `webContents` and its
main frame, then compares the frame's local file with the expected one. It does not compare
URL strings: Chromium writes the drive letter of a `file:` URL in upper case
(`file:///D:/…`) while `pathToFileURL(__dirname…)` keeps whatever case the app was launched
with. An exact string match therefore refused the main window, the Add window and Popular
apps all at once when the app was started from a `d:\…` path. The check now uses
`fileURLToPath`, case-folded on Windows, and ignores the query (the Packs tab loads
`popular.html?tab=packs`). Any parse failure counts as "not our window".
`test/ui-add-window.test.js` runs the real handlers and `ui/add.js` against fakes, including
that drive-case regression.

`src/shortcuts.json` maps the names people use to a WinGet id, a Homebrew cask and/or a
GitHub repo. It also feeds the Popular apps picker and packs (`src/packs.js`). A pack
stores which apps, never which files, so it resolves per platform; an imported pack is
rebuilt from the fields `validatePack` recognises (a shortcut id, or a provider's own
identity fields) and adds nothing until its review list is confirmed.

A row may also say `platforms` (where its GitHub repo ships builds), `type` (the only form it is
added in — Ghostscript is installer-only, because the release's zips are other products) and
`detect` (the inventory name to look for when the app's own name cannot find it — a packaged
Windows app is listed under its package identity, and `packaged` says so: ChatGPT is `OpenAI.Codex`,
which must not match the Codex command line tool; a saved row without `detect` follows the list) and `not` (installed names that look like the app
and are a different one: MacPaw's "Gemini 2" is not Google Gemini) and `ownWindow` (its setup refuses silent runs, so its own
window is opened, and a scheduled run reports "needs you"; NVM for Windows 2.1.0 stops with NVM4116
unless a terminal or a program it knows started it). Rows in the `.NET` and
`VC++ Redistributables` categories are Windows runtimes: the picker shows them under "Windows only" and they are not
offered on macOS or Linux. A `CATALOG` row with no shortcut is not in the picker, but is still
found by name from the Add box.

Two apps are neither a setup nor a folder: `src/program.js` lists the command-line programs whose
*Installer* form is one file put in a fixed folder (Antigravity CLI, Agent Room). A row matches by
source, so one added long ago follows the list. The download needs a verified checksum; on Windows the
helper's read-only `--verify` is asked about its signature (no helper, as in the CLI: the checksum
alone decides); it must start and state its version before the copy in use is renamed aside; a failure
puts that copy back. The installed version is always asked of the program, never read from
`state.json`, because both can be updated by something else. The running-app check is skipped: a
running program's file can be renamed on all three systems. `Portable` for the same source is untouched.

The list also keeps one known app from being read as another. An entry is matched to the
installed-app inventory loosely ("Brave" is `brave-browser`), so the entry `claude-code`
matched the installed desktop app "Claude" and showed its 6.x as the installed version of a
2.x tool. `ownedByAnother` refuses a loose match when the installed name is exactly one known
app and the entry's name means a different one; an entry the list does not know keeps the
loose match. The same check stops "close the app" from closing a different app. Separately,
`sameApp` in `src/detect.js` refuses a row whose extra word marks a companion (`handler`,
`helper`, `uninstaller`, `updater`, `update`): "Claude Code URL Handler" is not Claude Code.

**Favorites** (`src/favorites.js`): `<config dir>/favorites.yaml` holds the user's own apps and
packs. The main process re-reads it whenever its size or modified time changes
(`loadFavorites` in `electron/main.js`), hands the apps to `catalog.setFavorites`, and keeps
the packs beside the saved ones, flagged `fromFile`. The app never writes the file, except to
create the commented starter the first time it is opened. A favorite's id is `fav` + its
squashed name, so it can never collide with a built-in id; a pack saved inside the app stores
a favorite by its source, never by that id, because another machine may not have the file.

**How a WinGet installer is run** (`src/sources/winget.js`, `src/core.js` `installerCmd`):

- Plain switches (`/S`, `--silent`, `/mergetasks=!runcode`, `NAME=value`) become an argv array.
- A switch string that quotes a value or nests a second command line (the VC++ 2005
  redistributable, OpenOffice) is passed to the installer verbatim, never split and never through
  a shell. Unfilled WinGet placeholders, unbalanced quotes and shell metacharacters are refused.
- A manifest's `Upgrade` switches are added only when a version of the app is found installed.
- A Burn bundle that declares no switches gets WinGet's own default, `/quiet /norestart`.
- An installer inside a zip is unpacked (the one file the manifest names) and that file is run.
- The saved file always carries the extension of the declared installer type. An address
  such as `.../WinSCP-6.7.1-Setup.exe/download` used to be saved as `download`, and Windows
  will not start a program whose name has no extension (`spawnSync ... ENOENT`). The name is
  the nearest path segment with the right extension, else a `file=` query value with it, else
  the last segment with the extension added. Only the saved name changes, never the address.
- A packaged app (MSIX) is never run: it is opened in Windows' App Installer window, and found
  afterwards in the per-user package registry (`src/platform/win.js` `parsePackageKeys`).

## Verification & transactional installs

Downloads are verified against GitHub's asset digest, or a checksums file shipped in the release
(`SHA256SUMS`, `<asset>.sha256`, ...) when GitHub has none; a release with neither is logged as a
warning. Portable updates are **transactional**: the new version is staged next to the app folder
and swapped in by directory rename — on any failure (including a crash) the complete previous
version is restored, and your settings files inside the folder are carried across updates.

**Unix permissions are part of correctness, not a detail.** A build extracted without its
executable bit does not fail during the update — it reports success and then refuses to launch.
So `.tar.gz` / `.tar.xz` / `.tar.bz2` go through `src/tar.js` (a small reader that keeps mode
bits and symlinks) rather than 7-Zip, which drops them; zip entries get their recorded mode
re-applied after extraction, because adm-zip does not; and a bare `.AppImage` is chmod'd 755 on
the way in. On macOS, `.dmg` and `.zip` are handed to Apple's own `hdiutil` and `ditto`, since a
`.app` bundle's symlinks, modes and code signature do not survive a generic unzipper.

## Elevation & EDR posture

git-updater uses **no shell and no self-elevation** — no PowerShell, no `sh`, no generated
scripts (all EDR triggers). Every subprocess it does start is a signed first-party system tool
invoked with an argv array: `reg` / `tasklist` / `taskkill` / `msiexec` on Windows,
`system_profiler` / `defaults` / `ditto` / `hdiutil` / `installer` on macOS, `dpkg-query` /
`rpm` / `flatpak` / `snap` / `ps` on Linux. Process termination off Windows is a plain POSIX
signal, so it is not even a subprocess.

Portable installs under a user-writable `portableRoot` need no admin and just work. A package
that needs root — an elevated Windows installer, a macOS `.pkg`, a Linux `.deb`/`.rpm` — falls
back to **its own installer window** with the platform's normal authorization prompt (the row
shows "Waiting for installer…" and updates itself when it finishes). Running git-updater
elevated instead makes those installs fully silent.

Downloads are staged in git-updater's own data dir, never executed from the system temp dir.
No localhost server; the UI talks to the engine over Electron IPC only.

## macOS specifics

Everything here was MEASURED on macOS 26.6.2, Apple Silicon, against real vendor disk
images and a real Developer ID. Where something is reasoning rather than measurement it
says so. That distinction is not pedantry: several confident claims in this file's own
history turned out to be wrong, and the wrong ones survived because nobody could tell them
apart from the checked ones.

### Gatekeeper has two outcomes, not a spectrum

| bundle | result |
|---|---|
| notarized, Developer ID | accepted |
| Developer ID, **not** notarized | rejected |
| ad-hoc signed | rejected |
| notarized, one file added | rejected — "a sealed resource is missing or invalid" |

There is no unsigned executable on Apple Silicon; the floor is ad-hoc, which is refused.
So a Developer ID signature without a notarization ticket is worth exactly as much as no
signature at all, which is why the build refuses to produce one (see below).

Note what this does NOT restrict: git-updater installs an unsigned or ad-hoc app perfectly
well, and the differential guard below deliberately lets both through, because it refuses
only an app that verified BEFORE and does not after. Whether macOS will then launch what
was installed is macOS's decision, not this program's.

### Extraction

`.dmg` and `.zip` go to `hdiutil` and `ditto` rather than the engine's own extractor. An
application bundle carries symlinks, mode bits and a signature, and a generic unzipper
destroys all three. Measured on the real Claude.app: 14 symlinks through
`Electron Framework.framework` survive, the Mach-O comes out 755, and `stapler validate`
still passes on the extracted copy — so extraction does not cost notarization.

`ditto` copies `com.apple.quarantine` **verbatim**, identity and all: the same UUID
appears on the image and on the extracted app. Not stripping quarantine is therefore the
default rather than a policy this code implements.

Four real vendor images all had the same root layout — one `.app`, the `/Applications`
drag symlink, and dotfiles. A disk image whose payload is a `.pkg` is refused with advice
to switch the entry to Installer, because copying it would leave a package sitting in the
portable folder doing nothing while the row reported success.

The drag symlink is skipped by **where it leads, not by its name**. Blender names it with a
single space so only the icon shows; the skip used to look for the name `Applications`, and
`ditto` follows a link it is handed, so that image copied the whole of `/Applications`
(21 GB, 229,015 files on the machine that found it) into the portable folder beside the app.
Any top-level link that resolves outside the mounted image, or nowhere, is not payload
(`leavesImage`). A copy made before this fix is listed in that app's manifest, so the next
update of the app drops it as a stale shipped file.

### Two guards that exist because the failures are silent

**The flattener stops at a bundle.** `stripDirs` strips version-named wrapper folders by
descending into any lone directory. A `.app` is a directory, so `stage/Foo.app` became
`stage/Foo.app/Contents` and what got installed was a Contents folder with no bundle
around it. See `BUNDLE_DIR` in `src/install.js`.

**Carry-over never writes inside a bundle.** Preserving user files across an update is
right for a portable Windows app, where settings sit beside the executable. On macOS the
app folder *is* the bundle, and one foreign file breaks its seal. Confirmed end to end
with a three-way control: same app, same image, same code path, the only variable being
whether a file existed inside the old bundle.

On top of that, `installPortable` verifies **differentially** — codesign the extracted
payload, swap with the old version parked rather than deleted, codesign the result, and
treat only a valid-then-invalid transition as damage, restoring the previous version. It
is not an absolute check on purpose: plenty of projects ship an unsigned or ad-hoc `.app`,
and refusing those would quietly drop support for software a user can install by hand.
`--verify --strict`, not `--deep`: measured on an 854 MB, 3422-file bundle, plain verify
is ~155ms and already catches an injected file, `--strict` ~356ms, `--deep` ~686ms for no
extra catch, and `--deep` is deprecated by Apple.

### "Close the app and Retry" is a Windows mechanism

`install.js` detects a running app by the directory rename failing with `EBUSY`/`EPERM`.
A POSIX rename of a running application's directory **succeeds**.

What was measured, on a real signed Electron app: it survived the swap for at least 30
seconds across four processes, including having its old directory deleted underneath it,
with no crash and no crash report. A fresh read at the live path returns the new version
while the process keeps executing code loaded before the swap.

What was NOT measured: the mechanism. An attempt to show the old inodes still mapped
returned nothing usable, which is a limitation of the tool on macOS rather than evidence
of absence. And no failure has been provoked from the mismatch.

So the honest statement is that it did not crash and the bad case could not be forced —
**not** that it is safe. Old code, new files, one path.

So on macOS and Linux the only protection is the running-app check in `src/runner.js`,
which runs twice — before the download and again immediately before the swap, because a
download is ample time for the user to launch the app.

### Self-update: launcher on Windows/Linux, Squirrel.Mac on macOS

Windows and Linux are safe because of **indirection**: the running process reads from
`app-x.y.z`, an update writes a new sibling directory, and the launcher repoints. Nothing
replaces what is being read from.

A `.app` bundle is the unit macOS launches, so there is nowhere to put a launcher outside the
thing being replaced — the launcher model does not fit. macOS instead self-updates the way
every other Electron app does: **Squirrel.Mac**, driven by `electron-updater`
(`electron/macupdate.js`). It downloads the signed+notarized `.zip`, verifies it against the
`latest-mac.yml` manifest read straight off our GitHub releases, swaps the bundle with its own
helper after the app quits, and relaunches. `src/selfupdate.js` (the launcher model) is not
used on macOS; `electron/main.js` branches to `macupdate` behind an `IS_MAC` guard, so
electron-updater never loads on Windows or Linux.

The in-place macOS swap is safe. An earlier version of this project claimed it would break the
signature continuity Gatekeeper re-checks; measured, and false — a swapped-in bundle verifies
as valid, the running process survives, and a relaunch picks up the new version. That is the
mechanism Squirrel.Mac relies on.

### The build refuses to ship an unnotarized app

`mac.notarize: true` is a request. With no credentials electron-builder logs a skip and
**exits 0**, producing a correctly signed, hardened, entitled app that Gatekeeper refuses.
`build/verify-mac-build.js` checks the artifact with
`codesign --test-requirement==notarized` — the only check that asks the right question,
since `codesign -v` passes on a signed-but-unnotarized app — and fails the build.

Set `GITUPDATER_ALLOW_UNNOTARIZED=1` for a local build you are not shipping. A partial
credential set is reported by name rather than ignored, because that is what a
misconfigured CI looks like and it reads as configured.

Targets are **arm64 only**. Intel is out of scope. The asset picker still prefers a
native-arch build and falls back to universal, and penalises an x64-only upstream release
only lightly, because Rosetta runs it.

## Auth (optional)

All tracked repos are public, so no token is needed. Set `GITHUB_TOKEN` only to lift the
~60-request/hour unauthenticated GitHub rate limit.

## Download size limit

Each download (an app's release asset, or git-updater's own update) is held to a size cap:
`config.downloadLimitMiB` (default **500**), switched off with `config.downloadLimitEnabled: false`
(Settings → Downloads). A bigger asset is refused, by its declared size when GitHub sends one and
otherwise as soon as the streamed bytes pass the cap, with a message that says where to raise it.
`core.downloadLimitBytes` turns the two keys into a byte count (or `null` for no cap) and rejects
an invalid number when the config is saved.

With the cap raised or off, an installer can be several GiB, so `verifyDigest` and
`detectInstallerKind` read the file in 1 MiB chunks rather than all at once. The Inno / NSIS marker
strings can sit anywhere in an installer, so the scan carries the last few bytes of each chunk into
the next and still prefers Inno over NSIS wherever each appears.

## CLI

```bash
node bin/watch.js check                     # what's new, no download
node bin/watch.js update                    # check + download + apply
node bin/watch.js update --dry-run          # print the plan, run nothing
node bin/watch.js update --only owner/repo  # or owner/repo#installer
node bin/watch.js list-assets owner/repo    # inspect a release's assets
```

## Release & signing

`npm run dist` (or `dist:win`) produces the portable zips and Authenticode-signs
`git-updater.exe` via the `sign.js` hook (Azure Trusted Signing: SignTool + Trusted Signing
dlib, silent auth from the local `Connect-AzAccount` session). Machines without the `.signing/`
setup build unsigned with a warning.

`npm run dist:mac` produces `.dmg` and `.zip` for x64 and arm64, Developer ID signed with the
hardened runtime and `build/entitlements.mac.plist`, then notarized via notarytool.

Notarization only runs when one of three credential sets is in the environment: `APPLE_API_KEY`
+ `APPLE_API_KEY_ID` + `APPLE_API_ISSUER` (recommended), `APPLE_ID` +
`APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`, or `APPLE_KEYCHAIN` + `APPLE_KEYCHAIN_PROFILE`.
With none of them the step is skipped with a warning and the build still "succeeds".

### Two signing-config traps, both of which fail silently

Neither of these errors or warns. They produce a build that looks fine and is not.

- **`mac.notarize` reads backwards in the schema.** electron-builder 26's description says the
  boolean is "whether to disable" the notarize integration. It is not. Verified in the source of
  both 25.1.8 (`macPackager.js`) and 26.15.3 (`mac/MacTargetHelper.js`): only an explicit
  `=== false` skips notarization, and `true` behaves the same as omitting it. `notarize: true`
  is correct. Do not "fix" it to `false`.
- **`win.sign` moved in electron-builder 26.** The top-level key no longer exists in that
  schema; app-builder-lib reads `win.signtoolOptions.sign`. The old key is not an error and
  produces no warning — it is ignored, so the build would ship UNSIGNED. Already migrated, in
  the same commit that bumped the dependency. `sign.js` itself is unchanged: the hook is still
  `function | string | null` and still receives a configuration whose `path` is the file to
  sign. **If the pin ever moves back below 26, this has to move back with it.**

### Azure Trusted Signing is now native, and sign.js could retire

electron-builder 26 added `win.azureSignOptions` (required keys: `certificateProfileName`,
`codeSigningAccountName`, `endpoint`, `publisherName`), which is the service `sign.js` drives by
hand today. The schema says it and `signtoolOptions` **cannot both be set** — if both appear,
signing silently defaults to Azure Trusted Signing. So the project sets only `signtoolOptions`
and keeps the hook.

Replacing 76 lines of SignTool and dlib plumbing with four config keys is attractive, but it
changes how release binaries get signed, and the failure mode is a build that looks successful
and is not trusted. It is deliberately NOT bundled with the dependency bump. Do it on its own,
and verify with `signtool verify /pa /v` on a real artifact before publishing.

`mac.hardenedRuntime`, `entitlements`, `entitlementsInherit` and `notarize` are all still
top-level properties of `mac` in 26, so no equivalent migration is needed there. `mac.sign`
exists in 26 but is a `function | string | null` custom-signing hook — the analogue of the old
`win.sign`, not a container for these settings. (The v27 docs do describe nesting them under
`mac.sign`; that is a later change.) `hardenedRuntime` already defaults to true, so setting it
explicitly is documentation rather than behavior.

`npm run dist:linux` produces `.AppImage` and `.tar.gz` for x64 and arm64. No signing.

Each target must be built on its own OS — a signed, notarized macOS app cannot be
cross-built from Windows. Publish with `gh release create vX.Y.Z dist/*`.

**Self-update** (`src/selfupdate.js`) follows the Squirrel.Windows layout: nothing a process is
running from is ever renamed or deleted. The exe at the install root is the **launcher**; updated
versions live in `<root>\app-<version>\`. A flat unzip-and-run install simply *becomes* the
launcher on its first update — its files are never touched again.

- *Check all* also checks git-updater's own releases (`GITUPDATER_SELFUPDATE_OWNER`/`_REPO`
  override the repo) and shows it in the header, right after the version: an **Update to <version>** button, or
  "up to date" in the accent colour. There is no banner and nothing to dismiss.
- **Update** runs entirely in the running process: download to `%LOCALAPPDATA%\git-updater\
  self-update\<tag>\`, verify (digest or checksums file), extract into a stage dir under the
  root, rename that fresh folder to `app-<tag>` — the same "fresh install" rename every tracked
  portable app already does — then write `last-apply.json` and start the launcher with
  `--wait-pid <own pid>` and exit. A failure at any step leaves the running version untouched.
- **macOS uses a different mechanism** (`electron/macupdate.js`, not `src/selfupdate.js`).
  There is no launcher-and-sibling layout; `electron-updater` (Squirrel.Mac) checks
  `latest-mac.yml` on our GitHub releases, and on **Update** downloads+verifies the signed
  `.zip`, swaps the `.app` bundle via its own helper after the app quits, and relaunches. The
  header status is identical — `selfupdate:check` returns `canApply: true` on macOS, and the same
  `update:progress` stream and `last-apply.json` marker are reused. `selfupdate:openRelease`
  remains as a fallback link. `electron/main.js` reaches all of this behind an `IS_MAC` guard,
  so electron-updater never loads on Windows or Linux.
- **A copy running from an AppImage replaces the image file** (same module, same two calls
  from `electron/main.js`: `prepareUpdate` then `relaunchViaLauncher`). The launcher model has
  nowhere to work there: `process.execPath` is inside the image's mount (`/tmp/.mount_*`), a
  read-only squashfs, so staging `app-<tag>` beside it failed with EROFS, and the mount is gone
  when the process exits anyway. What happens instead:
  - *Detection* (`appImageFile`): Linux, `$APPIMAGE` set, **and** our own executable inside
    `$APPDIR`. `$APPIMAGE` alone is not trusted, because every child of an AppImage inherits
    it: a tarball install started from an AppImage terminal or editor would otherwise rename
    our release over that other program.
  - *Asset* (`appImageAsset`): the release's `.AppImage` for this architecture
    (`…-linux-x86_64.AppImage` / `…-linux-arm64.AppImage`), refused outright if only the other
    architecture's is there. `selfUpdateAssets`, which drops AppImages, is still what a tarball
    install uses. The download limit, the digest check and the beta channel are the same code
    path as every other self-update.
  - *Replace* (`replaceAppImage`): the verified download is copied **beside** the image
    (`.git-updater-selfupdate-appimage-<pid>`), given the old image's mode, flushed, and renamed
    over it. The path never changes, so the desktop entry, the login entry and the user's own
    shortcut keep working; the cost is that a file named `git-updater-0.3.0-…AppImage` can
    contain a later version. A leftover temporary file is removed by `cleanupLeftovers()`.
  - *Relaunch*: the same path is started with `--wait-pid`, with `APPIMAGE`, `APPDIR`, `ARGV0`
    and `OWD` removed and the old mount's entries taken out of `PATH`, `LD_LIBRARY_PATH`,
    `XDG_DATA_DIRS` and `GSETTINGS_SCHEMA_DIR` (`relaunchEnv`; the lists are what
    electron-builder's runtime and AppRun set). A run started with `--appimage-extract-and-run`
    is given `APPIMAGE_EXTRACT_AND_RUN=1`, since the flag itself never reaches the app.
  - *An image that cannot be replaced* (its folder is not writable, e.g. `/opt`, or the file was
    moved while running): `canApply()` is false, so the header button reads **Download
    <version>** and opens the release page, and the scheduled install sends a notification
    saying so instead of failing on every run.

  None of this has been run against a real AppImage yet. `test/selfupdate-appimage.test.js`
  describes the environment (`env`, `platform`, `execPath`, `arch` are arguments) and uses
  plain files for the image and its mount.
- On every start (`electron/main.js`, before the single-instance lock): if `--wait-pid` is
  present, wait for that process to exit (it holds the lock). Then, if a newer `app-*` folder
  exists that isn't the one we're running from, spawn its exe and exit — that's the launcher
  hand-off (Electron boots twice; ~1s). Otherwise run normally.
- On a normal start, `cleanupLeftovers()` removes `app-*` folders older than the running version
  (nothing runs from them any more), stale stage dirs, and day-old downloads. The next `load()`
  consumes `last-apply.json` and warns if the version that came up isn't the one expected.

A directory rename can fail with EPERM on Windows even when nothing is legitimately using
the path — real-time antivirus scanning a freshly extracted 150MB build is the usual cause.
Reported in the field on the 0.2.0 self-update, renaming a staging directory the same
process had created moments earlier. Every rename in the swap now retries with backoff
(`renameWithRetry` in `src/install.js`), which is the same mitigation `sign.js` already
used at build time. A rename blocked because the app is genuinely running still fails
after the last attempt, so "close it and Retry" is delayed rather than lost.

Why not swap in place **on Windows**: a running Electron process can't have its own directory
renamed (dozens of open DLL/resource handles), and renames done from inside Electron hit EPERM
even from a sibling copy — a known class of in-place-update failures under antivirus.
New-folder-plus-launcher sidesteps it entirely. Cost: the launcher copy stays on disk (~270 MB)
next to the current version. (macOS has no such open-handle problem — Squirrel.Mac swaps the
whole bundle after the app quits, which is why macOS uses that instead; see above.)
`bin/watch.js` (headless CLI) does not self-update — apply is GUI-only.

### Self-update on managed / EDR machines (learned on a FortiEDR work PC)

Two failure modes surfaced only on a corporate machine with TLS-inspecting security
software, and both are now handled — neither reproduces on a clean network, which is why
they shipped unnoticed:

- **Download fails with `net::ERR_HTTP2_PROTOCOL_ERROR`.** `net.fetch` (Chromium) negotiates
  HTTP/2, and a TLS-inspecting middlebox (FortiEDR/FortiGate SSL inspection) mangles the h2
  stream mid-download — nothing is actually *blocked*. Fixed by
  `app.commandLine.appendSwitch('disable-http2')` in `electron/main.js`, which forces
  HTTP/1.1. **Keep using `net.fetch`** for the download — it trusts the OS certificate store
  and proxy, which is what lets it work behind SSL inspection at all. Do **not** switch
  self-update downloads to Node's `https`: it uses its own CA bundle and would fail cert
  validation behind the same middlebox. This applies to every download, so tracked-app
  installs benefit too.

- **The rename is held past the retry budget.** On the ~150 MB self-update payload a
  real-time scan can hold handles longer than `renameWithRetry`'s default window.
  `selfupdate.moveIntoPlace()` gives the stage → `app-<tag>` rename a long retry window
  (~19 s) and then falls back to a recursive **copy** into place — a copy needs only read
  access, which the scanner allows concurrently, whereas the exclusive move does not. A
  non-lock error still surfaces instead of being masked by the copy.

**Chicken-and-egg:** a fix to the self-update path can't be delivered *by* self-update — the
broken installed build is the one doing the updating. Each such fix needs a one-time manual
drop-in (unzip over the install folder; config/state live elsewhere and are untouched)
before the mechanism can carry future updates on its own.

### Self-update beta channel

`config.selfUpdatePrerelease` (a Settings toggle, **off by default**, and separate from the
per-app "include beta versions" checkbox) opts git-updater's *own* updates into prereleases.
Off, `checkForUpdate` uses GitHub's `/releases/latest`, which excludes prereleases — stable
users never see betas. On, it considers the newest release including prereleases
(`getLatestRelease({prerelease})` on Windows/Linux; `autoUpdater.allowPrerelease` on macOS),
so the update path can be exercised via betas without cutting a stable release. Release-side
mechanics are in [RELEASING.md](RELEASING.md).

### Check on open

`config.checkOnOpen` (a Settings checkbox, **off by default**) runs the "Check all" path
once, after the first window render: `selfCheck()` for git-updater itself plus
`checkApps()` for every tracked app. It is a pure convenience trigger — check-only, no
auto-update or auto-install, so the app keeps its "no network at startup unless asked"
posture. The `booted` flag in the UI script makes it a one-shot per app start: `load()`
re-runs on config changes (scan window adds, folder save) and those must not re-trigger it.

### Background mode (start at login, keep running in the tray)

git-updater is quiet by default: nothing runs at startup, and closing the window quits (on macOS
too). Two opt-in settings in **Settings -> Background**, both off by default, change that; the
logic is in `src/background.js`, which has no Electron import (the decisions are pure and the
stateful parts take Electron's `app`, `Tray`, `Menu` and `nativeImage` as arguments, so
`test/background.test.js` runs them with fakes).

- **`config.startAtLogin`** registers a login item. Windows and macOS use Electron's
  `app.setLoginItemSettings` (a registry Run value on Windows, a login item on macOS, so it shows
  in Task Manager's Startup apps list); Linux writes an XDG autostart entry
  (`~/.config/autostart/git-updater.desktop`). It points at the **stable launcher**
  (`launcherPath(ROOT)`, or `$APPIMAGE`), never an `app-<version>` folder, because a self-update
  swaps versions. The entry passes `--auto-start`, and the launcher forwards that one flag when it
  hands off to the newest version. At launch `reconcileLogin()` rewrites the entry only if it no
  longer matches, and never touches the system when the setting is off. `config:save` writes the
  login list before saving the config, so a refusal (a development run, a system that ignores it)
  reaches the checkbox and nothing is saved.
- **`config.keepRunning`** shows a tray icon (menu bar on a Mac) whenever it is on, live, no
  restart. Closing the window then hides it instead of quitting (`shouldHideOnClose`); Quit in the
  tray menu, Cmd+Q and a system shutdown set a `quitting` flag so they are never intercepted. The
  icon's menu is Open, Check now (the window runs the same check as "Check all") and Quit; a click
  opens the window except on Linux, where indicators ignore clicks and the menu does the work.
  Launching git-updater again also brings the window back.

A login start with the tray on starts **hidden** (no window, just the icon); without the tray it
opens **minimized to the taskbar**, so it is never an invisible process. On Linux it is always
minimized, because a tray icon needs a desktop extension on some desktops.

No shell, no scheduled task, no second process and no listening port is involved. A real-Electron
smoke test of `electron/main.js` (window hides on close with the tray on, quits with it off, the
login-start modes, the tray following `config:save`) was run with config, data and Chromium user
data redirected to a temp folder.

### The main window remembers its size and position

The main window (only that one) comes back where it was left: size, position and whether it was
maximized. The state is `window-state.json` next to `config.json`, not in it, because `config.json`
writes a `.bak` on every save and would collect one per resize. The rules are in
`src/windowstate.js`, which has no Electron import (`test/windowstate.test.js` drives it with plain
rectangles and a fake window); `electron/main.js` only reads the displays and hands over the window.
Ported from PlayingKarrde's fork.

- **Opening.** A saved position is used only while its title bar still lands on a connected display.
  After a monitor is unplugged or a resolution drops, the position is left out and the window is
  centred the way a first run is, keeping its size. The size is capped at the work area of the
  display it opens on and never goes below the window's minimum. A missing, corrupt or unreadable
  file is simply a first run.
- **Saving.** Half a second after a move or resize stops, and at once on close. Hiding to the tray is
  a close too, so that is covered, and Quit from the tray changes nothing because a hidden or
  minimized window is not read. What is saved is the un-maximized bounds plus a `maximized` flag, so
  un-maximizing after a restart returns to the earlier size.
- **No creep.** At 125% or 150% display scaling Windows hands back a new window a few pixels off what
  it was asked for; saving that would grow or shift the window a little on every run. So the bounds
  the window was *asked* to open with are what get written, until the size (or, separately, the
  position) is more than 8 px away from what it opened with.
- **A maximized window can forget.** On macOS, maximize then minimize then restore makes Electron
  report the maximized bounds as the normal ones. A maximized window whose normal bounds equal its
  current ones is not believed; the last ones known are kept.

Checked in a real window on macOS with every folder in a temp directory: move and resize, close,
reopen; maximize and back; a state on a display that is not there; an oversized, an undersized and a
cut-off file; hide to the tray and Quit; a minimized login start. The Windows scaling case is covered
by reasoning and unit tests only.

### Scheduled check (cron-style)

**Settings -> Schedule** can check for updates on a schedule, off by default. It only **checks and
tells you**; it never downloads or installs anything (the scheduled install is separate, below, and
only touches apps you tick). The schedule is a cron line in this computer's local time:

```
minute hour day-of-month month day-of-week
47 2 * * 2#1        the 1st Tuesday of every month at 2:47 AM
0 9 * * *           every day at 9:00
0 8 * * MON-FRI     weekdays at 8:00
0 23 L * *          the last day of the month at 23:00
```

`src/cron.js` is a small parser with no dependency: `*`, numbers, `a-b`, `a-b/n`, `*/n`, comma lists,
month and weekday names, plus two extensions, `weekday#n` (the nth weekday of the month) and `L`
(day-of-month: the last day). The classic rule is kept on purpose: when **both** day fields are
restricted, a day matches when **either** does, which is why "the first Tuesday" is written
`2#1` and not `1-7 * 2` (that would also run every Tuesday). A time that does not exist on a
daylight-saving day (2:47 AM on the spring-forward day) is skipped. `validate()` refuses a bad
schedule with a message, refuses one that never runs, and refuses one that fires **more often than
once an hour** (GitHub allows 60 requests an hour without a token). The Settings screen shows the
next three run times, computed by the same parser through the `schedule:preview` IPC, so what you
see is what will happen.

`src/schedule.js` is the engine: a timer inside the one running app (a tick every 30 seconds, one
15 seconds after start, and one when the computer wakes; no scheduled task, no helper process). It
keeps when each schedule last ran in `schedule-state.json` next to `config.json`. Switching a
schedule on, or editing it, starts counting from then, so a past time is never run. If the app
was off or the computer asleep at the scheduled time, the check runs **once** when it next notices
(the "Run a missed schedule" checkbox, **off by default**: the missed time is dropped). The time is
marked as run **before** the check starts, so a crash or a slow check never makes it run twice.

A finished check sets the tray tooltip ("git-updater: 3 updates available"), shows a system
notification when it found updates (a click opens the window), and is kept in memory so the window
shows what it found next time it opens (`schedule:last`; rows already checked in the window are not
overwritten). It runs while git-updater is running, so to rely on it turn on **Start at login** and
**Keep running in the tray**. `config:save` refuses an invalid schedule when it is switched on or
edited, and only then, so a hand-edited bad value can never block saving every other setting.

Above each cron line, **Repeat every:** has Hours / Days / Weeks / Months dropdowns that write the line
(`buildCron` in the `// --- cron builder` block of `ui/index.html`, tested against `src/cron.js` in
`test/ui-repeat.test.js`). One unit is active at a time, the minute, hour, weekday and day of the month
already in the line are kept, and only numbers cron can repeat evenly are offered: hours 1, 2, 3, 4, 6, 8,
12 (`0 */6 * * *`); days 1-6 (`0 12 */3 * *`: cron counts days within a month, so it restarts on the 1st,
and the screen says so); weeks 1 (`0 13 * * MON`) and 2 (`MON#1,MON#3`, the 1st and 3rd, said on the
screen); months 1, 2, 3, 4, 6, 12. There is no minutes dropdown because a schedule never runs more
often than hourly. `describeCron` is the reverse, so typing a line moves the dropdowns and a saved line
shows in them when it has one of these shapes (otherwise they read 0).

### What a start at sign-in does (`loginAction`, `loginQuit`)

One line under **Start git-updater when I sign in**: *When it starts at sign-in:* **Just open**
(`loginAction` absent or `open`, the default and what every older install does), **Check**,
**Check and ask me** (`ask`) or **Check and update** (`update`), plus **then quit when finished**
(`loginQuit`). The rules are pure functions in `src/autoupdate.js` (`loginAction`, `needsUser`,
`quitAfterLogin`, `askText`); `signInRun()` in `electron/main.js` does the running.

- It runs once per process, and only when the start really was the sign-in one
  (`background.isLoginLaunch`, the `--auto-start` flag or macOS's own report). A quiet restart
  after a self-update is not one, so a sign-in run that updates git-updater does not start over.
- It first waits up to a minute for the network (`net.isOnline()`), because a computer that has
  just signed in is often not connected yet and every app would report as failed.
- **Check** is `backgroundCheck()`, the scheduled check: every app, one notification.
- **Check and update** is `backgroundInstall('sign-in update')`, the scheduled install with all of
  its rules (only ticked, installed apps; portable first; installers that need permission are
  "needs you"; auto-close and force close as set; git-updater itself last if *Auto-update
  git-updater* is on). Only the name in the log differs.
- **Check and ask me** checks those same apps, and if any has an update asks once: a notification
  with **Update** and **Not now**. Electron has notification buttons on Windows and macOS only, so
  on Linux the same question is a small message box (Not now is the default button). Dismissing
  the notification is Not now; clicking its body opens the window and leaves the choice there.
- **then quit when finished** quits only when the run finished and nothing is left for the user:
  no update waiting (Check), nothing that needs permission, is running, or failed, and Not now
  counts as finished. It never quits with **Keep running in the tray** on (the box is greyed out
  and says why), and never once the window is on screen, because then the user is using it.

Not checked on real hardware: the notification buttons on Windows and macOS. The Linux run was
driven for real (starts with `--auto-start`, quits or stays as the rules say).

### Force close (`forceClose`)

**Settings -> Updating -> Force close apps that do not close**, directly under *Automatically
close apps and re-open when complete*, off by default, greyed out while that one is off. It only
ever applies on top of auto-close: `closeForUpdate()` in `src/runner.js` asks the app to close
first, always, and only if it is still running and `opts.forceClose` is set stops it outright
(`detect.closeApp(name, { force: true })`), then updates and re-opens it like any closed app. The
window's update, the scheduled install and the sign-in update all read it from the saved config in
the main process (`forceClose: autoClose && !!cfg.forceClose`); it is never taken from the window.
The line next to the box says the cost in plain words: a forced close can lose unsaved work.

What counts as the app being open is decided in `src/detect.js` (`ownProcesses`), by process name.
A Windows background service never counts: `tasklist` lists it in session 0 (`parseTasklist` marks
it `service`). `codex-windows-sandbox-service.exe` used to make Codex read as running when it was
closed. When an app does not close, `closeApp` returns the program names still running, and
`refused` when a forced close of one of them failed (it may be running as administrator). The
message and the log say both.

### The setup of an app's part (`withoutPartSetups`)

On Windows, `core.pickAsset` ignores the setup of one of an app's parts when choosing an installer.
`openai/codex` has no installer, only a setup for its sandbox
(`codex-windows-sandbox-setup-x86_64-pc-windows-msvc.exe`), and the word "setup" used to win. It
counts as a part's setup only if the words before "setup" end in `sandbox`, `helper`, `service` or
`runner`, and the name without them is another file in the release. Codex then "only ships portable
builds", so a Check switches an installer entry to Portable and says so.

### Compact view (`compactView`)

The **Compact** box in the header, remembered in `config.json` like the sort order. It changes
how a row is drawn and nothing else: `renderRepos()` picks `renderCompactRow` or `renderRow` for
the same sorted, filtered, grouped rows. A compact row is one 28px line: status dot, name,
`current → available`, the row's button and its ⋯ menu (both built by the shared `rowActions`).
While something is happening to an app, or it failed, the line says that instead of the versions,
since the status is otherwise only the dot's colour.

- Layout is CSS only, all of it behind `body.compact`: `.wrap` loses its 900px limit, and `#rows`
  becomes a multi-column block (`columns: 400px`), so the number of columns follows the window:
  one below roughly 900px wide, two at the 920px first-run width (412px each), three from about
  1320px, four from about 1740px. A category header spans all
  columns (`column-span: all`) with its apps in columns under it. Settings keeps its 900px width.
- What the line leaves out is in the name's tooltip (type, source, file host, checksum, folder)
  and at the top of the ⋯ menu; the menu also gains *Turn auto-update on/off*, because the
  Auto-update column is not drawn. The column headers are not drawn either, so sorting and
  "Update selected" are for the full list; the sort last chosen there still applies.
- The header has to stay on one line at the 720px minimum width, so where *Scan this PC* is shown
  the word "Compact" is dropped below 850px and only the box (with its tooltip) stays.

The same change fixed a row-height bug in the ordinary list: "· no checksum" could wrap inside the
source line and make that row 70px instead of 52px. The source line is now one line always; the
host gives way with an ellipsis first.

### Auto-update column and the Install schedule

Each app row has an **Auto-update** checkbox (`repo.autoUpdate: true` in `config.json`; unticking
deletes the key rather than storing `false`). It is sortable and filterable (the Auto-update
dropdown, also remembered with "Remember my filters"), survives editing the app, and is what the
scheduled install reads. The second cron line in **Settings -> Schedule**, **Install**
(`scheduleInstallEnabled` / `scheduleInstallCron`, off by default, same parser, hourly floor, local
time and "Run a missed schedule" as the check), installs updates for the ticked apps. The default
lines suggested when a schedule is first switched on are `0 12 * * *` (Check: every day at noon) and
`0 13 * * MON` (Install: Mondays at 1 PM), hours a computer is likely to be on. The two schedules are independent jobs in the one scheduler
(`schedule-state.json` keeps `checkLastRun/checkCron` and `installLastRun/installCron`).

What the run does, in `backgroundInstall()` in `electron/main.js` (the choices are pure functions in
`src/autoupdate.js`, tested in `test/autoupdate.test.js`):

- **Which apps:** only ticked apps that are already installed on this PC (`computeInstalled`); a
  schedule never installs a new app. Portable apps run first, then installers.
- **One run at a time:** the scheduler skips the install job while another update is running
  (`canRun`), and each app takes the same per-app lock a window update takes.
- **Nothing is forced or prompted.** It calls `runner.run(config, { only, autoClose, unattended: true })`.
  `unattended` makes the runner treat every installer as non-interactive: no installer window and no
  UAC prompt. An installer kind it cannot run silently, or one that fails for permission (exit
  1603 / elevation), is not retried with a window; it throws `needs you: ...`, which the run reports as
  "needs you" and leaves for you to do from the window.
- **Running apps follow the existing "Automatically close apps and re-open when complete" setting.**
  On: a graceful close, the update, then the app is re-opened (`launchApp`). Off: the app is skipped
  ("is running") and reported. It force-closes one only when *Force close apps that do not close* is on.
- **One notification per run**, e.g. "Updated 4 apps: a, b, c and 1 more. 1 needs you: d. Click to
  open git-updater." (none when everything was already current), plus a log line with the same
  counts. The window reloads its list when it receives `schedule:done` for the install kind.
- **Stopping early:** a GitHub rate limit or a rejected token (`stopRun`) ends the run there, so the
  rest of the apps are not tried and the log says why.
- **git-updater itself** (`selfAutoUpdate`, Settings -> Updating -> "Auto-update git-updater", off by
  default) is the same as ticking an app: it is updated by this run, **last**, because applying the
  update restarts the process (`backgroundSelfUpdate()` -> `performSelfUpdate()`, the same code the
  window's Update button runs, on the same beta-channel and download-limit settings). A development
  run skips it. If the window is not on screen (hidden in the tray, or minimized) the update is
  **quiet**: the apply marker (`self-update/last-apply.json`) records `quiet: true`, and the new
  process reads it once at startup (`selfupdate.takeQuietRestart`, only within five minutes of the
  update) and starts as a login start does (hidden with the tray on, otherwise minimized) with one
  notification saying what version it is now. With the window on screen it restarts into a normal
  window.

**Check on launch.** "Check for git-updater updates when it opens" (`selfCheckOnOpen`, off by default)
runs the window's own-update check once after the first render, without checking the apps. The older
"Check for updates when git-updater opens" setting still checks the apps **and** git-updater, as it did.

A real-Electron smoke test (config, data and Chromium user data in a temp folder) ran a catch-up
install against GitHub: the ticked portable app was downloaded, verified and installed, and the
unticked app next to it was untouched. Not exercised for real: the notification itself and
installer (non-portable) apps; both are covered by fakes and unit tests.

The window got a second change with the extra column: `minWidth` is now 720 and the default width
920, and the grid switches to its narrow layout (Type hidden) when the list is under 800 px wide
and stacks the header under 680 px (container queries), so the name column is never squeezed.

### The Settings screen

Settings is its own screen, not a collapsed box under the list: a **Settings** button at the top
right of the list's header opens it, and **Back** or **Esc** returns (Esc is ignored while a
dropdown has focus, where it closes the dropdown). It is split into tabs, one section on screen at
a time: Apps and display, Updating, Schedule, Background, GitHub, Advanced. The tabs sit in the bar
that stays at the top; `showSettingsTab()` switches them, Left/Right/Home/End move along them, and
the last one used is still open when you come back (it is not saved between launches). Both screens stay mounted and
`showScreen()` (a small pure-ish block in `ui/index.html`) just toggles `hidden`, so the search,
filters, selection and scroll position of the list are exactly as you left them. The single
status line (`#msg`: "Saved.", errors) is moved into whichever screen is showing, so a change made
in Settings reports its result there. Opening Settings fetches the GitHub quota once per visit.
Adding a portable app with no portable folder set opens Settings on the Apps and display tab and
focuses that field.
`test/ui-settings.test.js` guards which controls live on which screen, that every id the script
looks up exists, and runs `showScreen()` against a fake page. New settings (the background and
schedule groups planned in `PROJECT-background-mode.md`) go in one of these tabs.

### The header buttons

**Scan this PC**, **Packs** and **Popular apps** sit at the top right, immediately left of
**Settings**, in one `.top-actions` group. They used to be a "Known apps" row at the bottom of
the list, which a long list pushed out of sight. The group never splits across lines
(`flex-wrap: nowrap`). Its buttons are slightly tighter than elsewhere, so the whole header
stays on one line at the 720 px minimum window width. Below that it would move under the
name as one right-aligned block. *Scan this PC* is hidden where `getPlatform().canScan` is
false (Linux), and `scan:open` refuses there too. Its click handler shows that refusal in the
status line rather than dropping it. `test/ui-header.test.js` guards the order, that each id
exists once, the no-split rule and both of those behaviours.

### Scan this PC

The Scan window (`ui/scan.html`) has one list: **Installed on this PC**. It used to have a
second mode, "All known apps", that listed the whole catalog. Every one of its entries is
already in Popular apps, so it was removed together with its `catalog:all` channel, the
`catalogAll` preload method and the `openScan(mode)` argument.

What it finds (`scanInstalled` in `src/catalog.js`): the GitHub catalog's own name patterns,
then every other app in Popular apps by name — the installed name with its version and
architecture noise removed must equal the app's name or an alias exactly. Runtimes that
install side by side (Java, .NET, VC++) and rows marked `scan: false` (Python, Node.js
release lines) are left out of the name pass. Nothing is added from the scan window: *Review
and add* (`scan:review`) opens Popular apps on its review step for the ticked apps
(`popular.html?scan=id,id`, planned by `scan:plan`, installer first on Windows). That
window is then only the review: *Add* sends the result to the main window (`results:added`,
as Add an app does, so the new rows are checked there) and closes it, and *Cancel* closes it.
It never falls back to the Popular apps list, which the user did not open.
`scan:open` takes no argument and, outside `SCAN_PLATFORMS`, throws
before any window exists: there is nothing for it to show. `test/ui-scan.test.js` runs the
real handler on each platform and the window's script against a minimal DOM.

### Search and filters

The search box and the Type / Status dropdowns above the list narrow what is shown; a row has to
match all of them. Search matches the owner, the app name, or both typed as `owner/app`, ignoring
case. The matching rules are a pure block in `ui/index.html` (`matchesSearch`, `matchesStatus`,
`matchesFilters`, between two marker comments) so `test/ui-find.test.js` can run them on their
own; the Status wording follows what the Status column shows, and "Installed on this PC" /
"Not installed on this PC" look at whether the app is on the machine, checked or not.

Filtering only changes what is displayed. While a search or filter is active, **Check all**,
**Update all** and the select-all box act on the rows on screen (`targetKeys()`), and say so
("Check shown", "Update shown"); **Update selected** skips selected rows that are hidden. During a
check or update the rows on screen are held (`holdVisible()`), even if their status stops
matching, and the filter re-applies when the run ends, the same way sorting holds still.
Check on open still checks every app.

**Update all skips apps that are not installed** unless `config.updateAllInstalls` is on (Settings ->
Updating -> "Also install apps that are not installed yet", **off by default**); the end-of-run
message says how many were skipped. **Install** on a row and **Update selected** ignore the setting:
there the app was picked by hand. The toolbar's "N updates available" label counts the apps Update all
would act on, and clicking it applies the matching status filter: "Update available", or "Update or
install available" with the setting on (`countedStatus()`).

`config.rememberFilters` (a Settings checkbox, **off by default**) saves the Type and Status
choices (`filterType`, `filterStatus`) when they change and restores them once at launch, behind
the same `booted` guard as the startup sort. The search text always starts empty. Turning the
checkbox off resets the saved choices to All.

### Categories and app folders

**Settings → Apps and display → "Group apps into categories"** (`config.categoriesEnabled`,
**off by default**). Off, the window is exactly what it was before the feature existed: no
headers, nothing draggable, no extra menu items, no Folder field. Ported from
PlayingKarrde/git-updater (ee988da, and the folder fixes of 473bd94) and rebuilt on our
structure.

A category is one of the user's own groups in the main list, and it has a folder: a portable
app in it lives in `<category folder>/<app>` instead of `<portableRoot>/<app>`. Any app can be
in a category (an installer app, a WinGet or Homebrew app); only a portable one has a folder
there. An app can also have a folder of its own (`install.dir`, the Folder field), which wins.
`core.portableDirOf` is the one rule, and `core.validateConfig` fills it in, so the window, the
scheduled install and the CLI all resolve the same folder.

This is **not** the "category" of Popular apps (`src/catalog.js`, `shortcuts.json`, the
favorites file), which is the heading an app is listed under in that window. The two never
meet: these live in `config.json`, are read through `core.findCategory`, and the main window's
Popular apps tooltip stops using the word while the switch is on.

**The switch only shows or hides screens.** Where an app's files are is decided by
`config.json` alone, whether the switch is on or off. Turning it off moves nothing and loses
nothing; turning it on again shows the same categories.

What appears when it is on:

- The list is grouped: apps with no category first, then each category in its saved order,
  one thin header line each (name, count, folder). A header click collapses the group; which
  groups are collapsed is kept in the window's `localStorage` (`collapsedGroups`), never in
  `config.json`, which writes a `.bak` on every save. Collapsing is only visual: the toolbar's
  buttons and the "Showing 5 of 23" count still include the folded rows.
- **Sorting, search and filters.** Grouping is applied *after* sorting and filtering
  (`groupRows(visibleRepos(sortedRepos()))`), so a column sort applies inside each group and a
  category with no visible app has no header. An app can be dragged to a new place within its
  group only while no column is sorted, because only then is the order on screen the saved
  order (`config.repos`). Categories can be dragged among each other at any time. Nothing is
  draggable while a check or update runs. A header click used to be a one-way door (up, down,
  up…), so with the switch on a third click on the same column clears the sort.
- Dragging uses pointer events, not HTML drag-and-drop: the browser hands that to the OS,
  where it cannot be driven by a test and behaves differently per platform.
- **⋯ → Move to …** / **Remove from category**, and in **⋯ → Edit…** a category picker and,
  for a portable app, **Folder** with "in its own subfolder" (ticked by default, so the folder
  typed works the way a category's folder does). An edit changes the entry in place: position
  and hand-set overrides are kept. Editing only the category or folder is not re-checked and
  can be saved while a check runs.
- Settings lists the categories (Change folder…, Remove, drag to reorder) with a row to add one.
- Apps added from Add an app, Popular apps or Scan this PC land uncategorised.

**Moving files.** `grouping:change` (`electron/main.js`, "Categories and app folders") is the
one call that can change where an app lives, accepted from the main window's own page only.
The window sends what was asked (an app's key, a category's name, a folder); main builds the
new config from the one on disk, validates the folder (a full path, no control characters),
and `core.planRelocations` says which folders have to move: an app changing category, a
category's folder changing, an app's own folder set, changed or cleared. Changing
`portableRoot` alone still moves nothing, a new app has nothing to move, and an app whose
type changed is a different entry.

1. If a folder that is really on disk would move, main answers with the list and changes
   nothing. The window shows exactly that list ("Move quake's folder? from … to …") and only
   the user's yes sends it back, as a token of those exact paths.
2. Refused, with nothing changed and a message naming the app and the reason, when: the app
   is running (`detect.isRunning`, the same check as before an update); an update is running
   here or from the CLI (the `updating` flag and the state lock are both held for the move);
   the new place exists and is not empty (an empty folder is fine); the new place is inside
   the old one; two apps would share a folder or sit one inside the other; the folder is not
   a full path; the category does not exist; a category that still has apps is removed.
3. `src/relocate.js` moves them, **all or nothing**: if one cannot move, every one already
   moved is put back and `config.json` is not saved. Same drive: one rename (with the retry
   install uses for antivirus locks). Another drive (`EXDEV`): copied with
   `platform.copyTree` (ditto on macOS, so a bundle keeps its links and signature), checked
   file by file against the original, a bundle that verified before must verify after, and
   the original is deleted only after `config.json` is saved.
4. `config:save` can never change any of this: `core.holdFolders` keeps the categories, each
   app's category and its own folder as they are on disk, so a stale window (or a
   hand-edit behind it) cannot leave an app pointing where its files are not.

`state.json` needs no change after a move: an app's record holds its files relative to its
folder and no folder at all, so the next update lands in the new place and prunes by the same
manifest. Hand-editing `category` or a category's `dir` in `config.json` moves nothing; an
unknown category, a duplicate name (names that differ only by case are the same) or a folder that
is not a full path is a config error.

### Sort at startup

Clicking a column header saves `config.sortColumn` / `config.sortDirection`, so by default the
list reopens in the order it was last left. `config.startupSortEnabled` (a Settings checkbox,
**off by default**, with a column and an Ascending/Descending pick: `startupSortColumn` /
`startupSortDirection`) makes every launch start from the chosen sort instead.
`applyStartupSort` copies it over the remembered sort once, in `load()` before the first render,
behind the same `booted` guard as check-on-open so a config reload cannot undo a sort the user has
clicked since. Changing the setting saves it but does not re-sort the list on screen. A bad column
or direction in a hand-edited `config.json` falls back to the remembered sort (or App, ascending).

## Checking a change actually works

The cross-platform port closed fourteen defects. Twelve would have shipped something that
reported success and then did not work — an installed folder with no application inside
it, an inventory that marked apps current from build leftovers, an update that silently
invalidated every signed app it touched, a build that exited 0 producing an artifact macOS
refuses to run. **Not one was found by a failing test.**

More usefully: of the faults found in the CHECKS rather than the code, every single one was
a guard that could not fail.

- the notarization guard had four paths that returned silently, guarding nothing
- a "verified non-vacuous" claim rested on a matcher that passed with the fix reverted
- three tests inherited the platform from the host. Two failed loudly on the wrong OS,
  picking the host's architecture instead of the one under test. The third was worse: its
  rows were filtered out before the check was reached, so it asserted against an empty
  array — and an empty array with an empty expectation passes while testing nothing
- a revert script died on a syntax error and left the suite green, so the check that exists
  to stop an unverified claim was itself unverified

That is the same failure mode as the twelve, one level up, and much harder to see: a
passing test and an absent test look identical from outside. **On this branch the guards
failed about as often as the code, and more quietly.**

Three mechanisms caught them, every time. None is about being careful.

1. **Revert the fix and expect red.** Before claiming a test proves anything, break the
   thing it tests and confirm that exact test fails and others do not. If nothing goes
   red, the test is decoration.
2. **Quote the commit SHA you measured at, never the branch name.** A failed checkout or a
   stale worktree otherwise produces a confident, wrong report. That happened, and was
   caught only because an error scrolled past above a plausible result.
3. **Pin test inputs; never widen the expectation.** Every time an assertion was loosened
   for portability it lost the ability to fail. `test/hostindependence.test.js` enforces
   this mechanically for the platform argument, and has a test proving its own parser can
   fire — because a guard that never fires and one that cannot fire are indistinguishable.

What found the defects themselves: running the code on the real OS, executing control flow
with the subprocess layer stubbed (`test/macextract.test.js`), reading for faults in the
RELATIONSHIP between individually-correct pieces, and running a catalog against a real
machine's package list instead of trusting its patterns.

The suite grew from 70 tests to 196. The tests are the record of what was found, not the
instrument that found it.

## Architecture

```
electron/main.js     Electron main process — window + IPC + native folder dialog; calls the engine
electron/preload.js  narrow contextBridge: the renderer only sees window.api.*
electron/add-preload.js
                     the Add an app window's own sandboxed bridge (7 methods, see above)
ui/index.html        the renderer (no network; talks over IPC)
ui/add.html, add.js  the Add an app window: search box, result cards, add
ui/scan.html         the Scan this PC window (installed apps only)
ui/popular.html      the Popular apps and Packs window
src/                 the engine (no UI, no shell):
  core.js            IO-free: version compare, asset pick, installer switches, validation
  github.js          release fetch + download + digest/checksums-file verify (sha256/sha512)
  install.js         transactional portable dir-swap, archive extraction, silent installer
  tar.js             tar reader that preserves Unix modes and symlinks (7-Zip drops both)
  runner.js          orchestration + progress events; state keyed per (repo + type)
  selfupdate.js      git-updater updating itself: download/verify/extract, launcher hand-off;
                     run from an AppImage, replacing the image file instead
  state.js           atomic state + cross-process update lock
  paths.js           per-platform config/data directories
  detect.js          installed versions/flavor + running-app check (async) — matching only
                     (token-boundary, and Linux-strict: see the header for why `ed` is not
                     Bedrock Panel and the `git` package is not git-updater)
  catalog.js         known-apps catalog for "Scan this PC", plus name lookup over shortcuts.json
  shortcuts.json     popular apps -> WinGet id / Homebrew cask / GitHub repo (curated, verified)
  favorites.js       the user's own apps and packs: reads and checks <config dir>/favorites.yaml
  packs.js           packs: built-in, saved, and the validation gate for imported files
  sources/           where an app can come from (see "Sources" above):
    index.js         the registry: keys, selection, checksum policy, resolver, provenance
    net.js           ctx.net for providers: HTTPS only, no redirects, size-capped
    github.js gitlab.js gitea.js winget.js brew.js folder.js   one provider per file
  windowstate.js     the main window's remembered size and position: <config dir>/window-state.json
  relocate.js        moves app folders when a category or folder changes: all or nothing
  log.js             file log -> <config dir>/logs (Settings -> Open log)
  platform/          EVERYTHING OS-specific lives here, behind one interface:
    index.js         dispatch on process.platform; a no-op impl for anything unsupported
    assets.js        pure per-platform asset tables (required by core.js, so no IO allowed)
    win.js           uninstall registry (reg), tasklist, taskkill
    mac.js           system_profiler / Info.plist, ps, signals, ditto + hdiutil extraction
    linux.js         dpkg / rpm / flatpak / snap, ps, signals
    exec.js          shared async no-shell subprocess helper
bin/watch.js         headless CLI over the same engine
```

Adding a platform means adding one file under `src/platform/` and one table in `assets.js`.
Every parser in those modules is a pure string-in/records-out function, so the whole matrix is
unit-tested from any host — only the subprocess that produces the string needs the real OS.

> Not related to `itzg/github-release-watcher` (a Java release *viewer*). This project supersedes
> the local `github-release-watcher` engine it grew out of.
