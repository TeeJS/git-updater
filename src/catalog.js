'use strict';

// Known apps: installed-name pattern -> GitHub repo. Used by "Scan this PC" to suggest
// apps the machine already has that git-updater can manage. The name matched against is
// whatever the platform's inventory calls the app — the uninstall-registry DisplayName on
// Windows, the .app bundle name on macOS, the package name on Linux (see src/detect.js).
//
// `platforms` limits an entry to the OSes its upstream actually ships for; omitted means
// all of them. It is only worth setting for apps that exist on ONE platform, where a match
// elsewhere could only ever be a false positive.
//
// `match` is a regex over the human-facing name, used on Windows and macOS.
// `linux` is a list of EXACT identifiers, and Linux uses nothing else — see
// findInstalled() below for why a regex is the wrong tool against a package namespace.
// An entry with no `linux` list is simply not offered on Linux. That is the safe
// direction: a missing row costs the user a manual add, a wrong row offers them their
// screen reader as an updatable app.
//
// Patterns follow ninite-helper's Update-NiniteApps.ps1 catalog style.
// ponytail: flat list, grep-and-extend; a schema/registry is overkill.

const CATALOG = [
  // Web browsers
  { name: 'Brave', repo: 'brave/brave-browser', match: /Brave/i },
  // Media
  { name: 'Audacity', repo: 'audacity/audacity', match: /^Audacity/i, linux: ['audacity', 'Audacity'] },
  { name: 'HandBrake', repo: 'HandBrake/HandBrake', match: /^HandBrake/i, linux: ['handbrake', 'handbrake-cli', 'handbrake-gtk', 'HandBrake'] },
  // Imaging
  { name: 'Paint.NET', repo: 'paintdotnet/release', match: /paint\.net/i, platforms: ['win32'] },
  { name: 'Greenshot', repo: 'greenshot/greenshot', match: /Greenshot/i, platforms: ['win32'] },
  { name: 'ShareX', repo: 'ShareX/ShareX', match: /ShareX/i, platforms: ['win32'] },
  // File sharing
  { name: 'qBittorrent', repo: 'qbittorrent/qBittorrent', match: /qBittorrent/i, linux: ['qbittorrent', 'qBittorrent'] },
  // Accessibility
  { name: 'NVDA', repo: 'nvaccess/nvda', match: /^NVDA\b|NonVisual Desktop/i, platforms: ['win32'] },
  // Developer tools
  { name: 'Git', repo: 'git-for-windows/git', match: /^Git version|^Git\b.*\(64-bit\)/i, platforms: ['win32'] },
  { name: 'Notepad++', repo: 'notepad-plus-plus/notepad-plus-plus', match: /Notepad\+\+/i, platforms: ['win32'] },
  { name: 'WinMerge', repo: 'WinMerge/winmerge', match: /WinMerge/i, platforms: ['win32'] },
  // Java (Eclipse Temurin / AdoptOpenJDK) — one repo per major version, JRE and JDK alike
  // \D* anchors to the FIRST number after the product name, so "21.0.5+11" can't
  // false-match the 11 entry via its build suffix.
  { name: 'Temurin 8', repo: 'adoptium/temurin8-binaries', match: /(Temurin|AdoptOpenJDK)\D*8(?!\d)/i },
  { name: 'Temurin 11', repo: 'adoptium/temurin11-binaries', match: /(Temurin|AdoptOpenJDK)\D*11(?!\d)/i },
  { name: 'Temurin 17', repo: 'adoptium/temurin17-binaries', match: /(Temurin|AdoptOpenJDK)\D*17(?!\d)/i },
  { name: 'Temurin 21', repo: 'adoptium/temurin21-binaries', match: /(Temurin|AdoptOpenJDK)\D*21(?!\d)/i },
  { name: 'Temurin 25', repo: 'adoptium/temurin25-binaries', match: /(Temurin|AdoptOpenJDK)\D*25(?!\d)/i },
  // Utilities
  { name: 'WinDirStat', repo: 'windirstat/windirstat', match: /WinDirStat/i, platforms: ['win32'] },
  { name: 'Open-Shell', repo: 'Open-Shell/Open-Shell-Menu', match: /Open-Shell|Classic Shell/i, platforms: ['win32'] },
  // Compression
  // NOT p7zip-full: a separate POSIX fork, frozen at 16.02, and in current Debian a
  // transitional stub at "16.02+transitional.1". Matching it to Igor Pavlov's 7-Zip
  // (26.x) reports a 10-major-version update against a version line that is not the
  // installed project's, and the row can never clear. "7zip" IS the official one.
  { name: '7-Zip', repo: 'ip7z/7zip', match: /^7-Zip/i, linux: ['7zip'] },
  { name: 'PeaZip', repo: 'peazip/PeaZip', match: /PeaZip/i, linux: ['peazip', 'PeaZip'] },
  // AI tools
  { name: 'OpenCode', repo: 'anomalyco/opencode', match: /^OpenCode\b/i },
  { name: 'Claude Code', repo: 'anthropics/claude-code', match: /^Claude Code(?! URL Handler)\b/i },
  { name: 'Ollama', repo: 'ollama/ollama', match: /^Ollama\b/i, linux: ['ollama'] },
  { name: 'ComfyUI', repo: 'Comfy-Org/ComfyUI', match: /ComfyUI/i },
  { name: 'CC Switch', repo: 'farion1231/cc-switch', match: /CC.?Switch/i },
  { name: 'OpenAI Codex', repo: 'openai/codex', match: /^Codex\b|OpenAI Codex/i },
  { name: 'MoneyPrinterTurbo', repo: 'harry0703/MoneyPrinterTurbo', match: /MoneyPrinterTurbo/i },
  { name: 'Pi', repo: 'earendil-works/pi', match: /^pi$/i },
  { name: 'Open Design', repo: 'nexu-io/open-design', match: /^Open Design\b/i },
  { name: 'OpenHands', repo: 'OpenHands/OpenHands', match: /OpenHands/i },
  { name: 'LobeHub', repo: 'lobehub/lobehub', match: /LobeHub/i },
  { name: 'GPT4All', repo: 'nomic-ai/gpt4all', match: /GPT4All/i },
  { name: 'Unsloth', repo: 'unslothai/unsloth', match: /Unsloth/i },
  { name: 'GPT Academic', repo: 'binary-husky/gpt_academic', match: /GPT.?Academic/i },
  // Media & downloaders
  { name: 'yt-dlp', repo: 'yt-dlp/yt-dlp', match: /^yt-dlp/i, linux: ['yt-dlp'] },
  { name: 'youtube-dl', repo: 'ytdl-org/youtube-dl', match: /^youtube-dl/i, linux: ['youtube-dl'] },
  { name: 'OBS Studio', repo: 'obsproject/obs-studio', match: /OBS Studio/i, linux: ['obs-studio', 'OBS Studio'] },
  // Networking & remote
  { name: 'Clash Verge Rev', repo: 'clash-verge-rev/clash-verge-rev', match: /Clash Verge/i },
  { name: 'RustDesk', repo: 'rustdesk/rustdesk', match: /RustDesk/i, linux: ['rustdesk', 'RustDesk'] },
  { name: 'v2rayN', repo: '2dust/v2rayN', match: /v2rayN/i },
  { name: 'frp', repo: 'fatedier/frp', match: /^frp\b/i },
  { name: 'RTK', repo: 'rtk-ai/rtk', match: /^RTK\b/i },
  { name: 'Syncthing', repo: 'syncthing/syncthing', match: /^Syncthing\b/i, linux: ['syncthing', 'Syncthing'] },
  { name: 'LocalSend', repo: 'localsend/localsend', match: /LocalSend/i, linux: ['localsend', 'LocalSend'] },
  { name: 'Caddy', repo: 'caddyserver/caddy', match: /^Caddy\b/i, linux: ['caddy'] },
  { name: 'Netdata', repo: 'netdata/netdata', match: /Netdata/i, linux: ['netdata'] },
  // Desktop apps & utilities
  { name: 'PowerToys', repo: 'microsoft/PowerToys', match: /PowerToys/i, platforms: ['win32'] },
  { name: 'Windows Terminal', repo: 'microsoft/terminal', match: /Windows Terminal/i, platforms: ['win32'] },
  { name: 'scrcpy', repo: 'Genymobile/scrcpy', match: /scrcpy/i, linux: ['scrcpy'] },
  { name: 'Stirling PDF', repo: 'Stirling-Tools/Stirling-PDF', match: /Stirling.?PDF/i },
  { name: 'Ventoy', repo: 'ventoy/Ventoy', match: /Ventoy/i },
  { name: 'AppFlowy', repo: 'AppFlowy-IO/AppFlowy', match: /AppFlowy/i },
  { name: 'AFFiNE', repo: 'toeverything/AFFiNE', match: /AFFiNE/i },
  { name: 'Tabby', repo: 'Eugeny/tabby', match: /^Tabby\b/i },
  { name: 'OpenBB', repo: 'OpenBB-finance/OpenBB', match: /OpenBB/i },
  { name: 'World Monitor', repo: 'koala73/worldmonitor', match: /World.?Monitor/i },
  // Developer tools & runtimes
  { name: 'Godot', repo: 'godotengine/godot', match: /^Godot/i, linux: ['godot', 'godot3', 'Godot Engine'] },
  { name: 'Neovim', repo: 'neovim/neovim', match: /^Neovim\b/i, linux: ['neovim', 'Neovim'] },
  { name: 'Zed', repo: 'zed-industries/zed', match: /^Zed\b/i },
  { name: 'Deno', repo: 'denoland/deno', match: /^Deno\b/i, linux: ['deno'] },
  { name: 'Bun', repo: 'oven-sh/bun', match: /^Bun$/i },
  { name: 'uv', repo: 'astral-sh/uv', match: /^uv$/i },
  { name: 'Hugo', repo: 'gohugoio/hugo', match: /^Hugo\b/i, linux: ['hugo'] },
  { name: 'fzf', repo: 'junegunn/fzf', match: /^fzf\b/i, linux: ['fzf'] },
  { name: 'lazygit', repo: 'jesseduffield/lazygit', match: /lazygit/i, linux: ['lazygit'] },
  { name: 'act', repo: 'nektos/act', match: /^act$/i },
  { name: 'Daytona', repo: 'daytonaio/daytona', match: /^Daytona\b/i },
  { name: 'Tailwind CSS CLI', repo: 'tailwindlabs/tailwindcss', match: /Tailwind/i },
  { name: 'Tesseract OCR', repo: 'tesseract-ocr/tesseract', match: /Tesseract/i, linux: ['tesseract-ocr'] },
  { name: 'CodeGraph', repo: 'colbymchenry/codegraph', match: /^CodeGraph\b/i },
  // AI tools (batch 51-100)
  { name: 'Open Interpreter', repo: 'openinterpreter/openinterpreter', match: /Open Interpreter/i },
  { name: 'Cline', repo: 'cline/cline', match: /^Cline\b/i },
  { name: 'gpt4free', repo: 'xtekky/gpt4free', match: /gpt4free/i },
  { name: 'AnythingLLM', repo: 'Mintplex-Labs/anything-llm', match: /AnythingLLM/i },
  { name: 'Daily Stock Analysis', repo: 'ZhuLinsen/daily_stock_analysis', match: /Daily Stock Analysis/i },
  { name: 'Strix', repo: 'usestrix/strix', match: /^Strix\b/i },
  { name: 'Orca', repo: 'stablyai/orca', match: /^Orca\b/i },
  { name: 'Faceswap', repo: 'deepfakes/faceswap', match: /Faceswap/i },
  { name: 'ChatGPT Desktop', repo: 'lencx/ChatGPT', match: /^ChatGPT$/i },
  { name: 'Goose', repo: 'aaif-goose/goose', match: /^Goose\b/i },
  { name: 'Voicebox', repo: 'jamiepine/voicebox', match: /^Voicebox\b/i },
  { name: 'Cherry Studio', repo: 'CherryHQ/cherry-studio', match: /Cherry Studio/i },
  { name: 'CLIProxyAPI', repo: 'router-for-me/CLIProxyAPI', match: /CLIProxyAPI/i },
  { name: 'Upscayl', repo: 'upscayl/upscayl', match: /Upscayl/i },
  { name: 'AIRI', repo: 'moeru-ai/airi', match: /^AIRI$/i },
  { name: 'Multica', repo: 'multica-ai/multica', match: /^Multica\b/i },
  { name: 'Text Generation WebUI', repo: 'oobabooga/textgen', match: /Text Generation WebUI/i },
  { name: 'whisper.cpp', repo: 'ggml-org/whisper.cpp', match: /whisper\.cpp/i },
  // Editors & docs
  { name: 'Atom', repo: 'atom/atom', match: /^Atom$/i },
  { name: 'MarkText', repo: 'marktext/marktext', match: /MarkText/i },
  { name: 'Joplin', repo: 'laurent22/joplin', match: /^Joplin\b/i, linux: ['joplin', 'joplin-desktop', 'Joplin'] },
  { name: 'draw.io Desktop', repo: 'jgraph/drawio-desktop', match: /draw\.io/i, linux: ['drawio', 'draw.io'] },
  { name: 'Typst', repo: 'typst/typst', match: /^Typst\b/i },
  { name: 'DBeaver', repo: 'dbeaver/dbeaver', match: /DBeaver/i, linux: ['dbeaver-ce', 'DBeaver Community'] },
  { name: 'ImHex', repo: 'WerWolv/ImHex', match: /ImHex/i, linux: ['imhex', 'ImHex'] },
  { name: 'Memos', repo: 'usememos/memos', match: /^Memos\b/i },
  // Terminals, shells & CLIs
  { name: 'Alacritty', repo: 'alacritty/alacritty', match: /Alacritty/i, linux: ['alacritty', 'Alacritty'] },
  { name: 'PowerShell', repo: 'PowerShell/PowerShell', match: /^PowerShell 7/i, linux: ['powershell', 'PowerShell'] },
  { name: 'Starship', repo: 'starship/starship', match: /^Starship\b/i, linux: ['starship'] },
  { name: 'ripgrep', repo: 'BurntSushi/ripgrep', match: /ripgrep/i, linux: ['ripgrep'] },
  { name: 'bat', repo: 'sharkdp/bat', match: /^bat$/i, linux: ['bat'] },
  { name: 'mkcert', repo: 'FiloSottile/mkcert', match: /^mkcert\b/i, linux: ['mkcert'] },
  { name: 'lazydocker', repo: 'jesseduffield/lazydocker', match: /lazydocker/i, linux: ['lazydocker'] },
  { name: 'Dive', repo: 'wagoodman/dive', match: /^dive$/i },
  { name: 'Ruff', repo: 'astral-sh/ruff', match: /^Ruff\b/i, linux: ['ruff'] },
  { name: 'NVM for Windows', repo: 'coreybutler/nvm-windows', match: /NVM for Windows/i, platforms: ['win32'] },
  { name: 'Kotlin', repo: 'JetBrains/kotlin', match: /^Kotlin\b/i },
  // Servers & infrastructure
  { name: 'Prometheus', repo: 'prometheus/prometheus', match: /^Prometheus\b/i, linux: ['prometheus'] },
  { name: 'Traefik', repo: 'traefik/traefik', match: /Traefik/i, linux: ['traefik'] },
  { name: 'PocketBase', repo: 'pocketbase/pocketbase', match: /PocketBase/i },
  { name: 'Meilisearch', repo: 'meilisearch/meilisearch', match: /Meilisearch/i },
  { name: 'Gitea', repo: 'go-gitea/gitea', match: /^Gitea\b/i, linux: ['gitea'] },
  { name: 'Gogs', repo: 'gogs/gogs', match: /^Gogs\b/i },
  { name: 'etcd', repo: 'etcd-io/etcd', match: /^etcd\b/i, linux: ['etcd', 'etcd-server'] },
  { name: 'rclone', repo: 'rclone/rclone', match: /^rclone\b/i, linux: ['rclone'] },
  { name: 'AList', repo: 'AlistGo/alist', match: /^AList\b/i },
  // Desktop apps
  { name: 'Motrix', repo: 'agalwood/Motrix', match: /Motrix/i, linux: ['motrix', 'Motrix'] },
  { name: 'LX Music Desktop', repo: 'lyswhut/lx-music-desktop', match: /LX Music/i },
  { name: 'Spotube', repo: 'KRTirtho/spotube', match: /Spotube/i },
  { name: 'FlClash', repo: 'chen08209/FlClash', match: /FlClash/i },
];

// Does this catalog entry apply to the given OS? No `platforms` field means "all".
function onPlatform(entry, platform) {
  return !entry.platforms || entry.platforms.includes(platform || process.platform);
}

// Find this entry's installed row, matching the way the platform's namespace requires.
//
// Windows and macOS inventories are HUMAN-FACING names — "7-Zip 26.02 (x64 edition)",
// "OBS Studio.app" — a hundred or so of them, with version numbers and edition suffixes
// baked in. A loose regex is the right tool: the surface is small and the names vary.
//
// A Linux inventory is nothing like that. It is thousands of short MACHINE identifiers
// (2825 on one ordinary desktop), a large fraction of them lib-prefixed variants, and
// many of them ordinary English words. The same regexes misfire badly there:
//
//   /Tesseract/i  matched libtesseract5, a shared library, not the application
//   /^Orca\b/i    matched orca, the GNOME screen reader, unrelated to stablyai/orca
//   /^7-Zip/i     MISSED the real thing, because the package is named "7zip"
//
// So Linux matches declared identifiers EXACTLY, and an entry with none is simply not
// offered there. Failing to offer a real app is a missing row; offering someone their
// screen reader as an updatable GitHub app is worse. The list holds every namespace an
// entry appears in — dpkg/rpm package names, and the human name flatpak and snap report.
function findInstalled(entry, installed, platform) {
  const rows = installed || [];
  if (platform === 'linux') {
    if (!entry.linux || !entry.linux.length) return null;
    const want = new Set(entry.linux.map((s) => s.toLowerCase()));
    return rows.find((e) => want.has(String(e.DisplayName || '').toLowerCase())) || null;
  }
  return rows.find((e) => entry.match.test(e.DisplayName)) || null;
}

// installed: [{DisplayName, DisplayVersion}]; trackedRepos: Set of "owner/repo" (lowercase).
// platform defaults to the running OS; entries for other OSes are skipped entirely.
// Returns [{name, repo, displayName, version, tracked}] — one row per catalog hit.
function matchInstalled(installed, trackedRepos, platform) {
  const plat = platform || process.platform;
  const out = [];
  for (const entry of CATALOG) {
    if (!onPlatform(entry, plat)) continue;
    const hit = findInstalled(entry, installed, plat);
    if (!hit) continue;
    out.push({
      name: entry.name,
      repo: entry.repo,
      displayName: hit.DisplayName,
      version: hit.DisplayVersion || '',
      tracked: !!(trackedRepos && trackedRepos.has(entry.repo.toLowerCase())),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scan this PC — which known apps are installed on this machine.
//
// The scan used to know only CATALOG, the GitHub projects above, so an app that comes from
// WinGet or Homebrew (Chrome, Firefox, Zoom, VLC...) could never be found however plainly it
// was installed. It now covers every app in the Popular apps list, in two passes:
//
//   1. CATALOG's own patterns, exactly as before, for the projects that have one.
//   2. For every other listed app: its NAME. The installed name, with its version and
//      architecture noise taken off, must be exactly the app's name or one of its aliases —
//      "Mozilla Firefox (x64 en-US)" is Mozilla Firefox, "GIMP 3.2.8" is GIMP, "VLC.app" is
//      the alias vlc. Exact on purpose: "Chrome Remote Desktop Host" is not Google Chrome and
//      "Git Extensions" is not Git. A name the rule cannot bridge is one more alias.
//
// Pass 2 is for Windows and macOS only (a Linux inventory is package identifiers, matched
// exactly in pass 1), and it leaves out runtimes that install side by side in several
// versions (Java, .NET, VC++) and any row marked `scan: false`: their plain names do not say
// which version they are. The .NET runtimes and SDKs and the VC++ Redistributables are the
// exception (pass 3), because Windows puts the version line in their names.
// ---------------------------------------------------------------------------

const SCAN_SKIP_CATEGORIES = new Set(['Java', '.NET', 'VC++ Redistributables']);
const SCAN_NOISE = new Set(['bit', 'x64', 'x86', 'arm64', 'amd64', 'release', 'version', 'stable', 'user']);

// The .NET runtime or SDK an installed name stands for -> { line, version, arch }, or null:
//   "Microsoft Windows Desktop Runtime - 10.0.16 (x64)"       Microsoft Windows Desktop Runtime 10
//   "Microsoft ASP.NET Core 9.0.23 - Shared Framework (x64)"  Microsoft ASP.NET Core 9
//   "Microsoft .NET SDK 10.0.303 (x64)"                       Microsoft .NET SDK 10
// `line` is what the row's `detect` name says. The version is read here because Windows records a
// different number beside the name: 88.4.63224 for a runtime's hidden part, 10.3.326.37803 for an
// SDK. A Targeting Pack is for building programs and is neither.
const DOTNET = /^Microsoft (Windows Desktop Runtime|ASP\.NET Core(?: Runtime)?|\.NET SDK) (?:- )?((\d+)\.\d+\.\d+(?:-[\w.]+)?)/i;
function dotnetInstall(displayName) {
  const name = String(displayName || '');
  const m = / Targeting Pack\b/i.test(name) ? null : DOTNET.exec(name);
  if (!m) return null;
  return { line: `Microsoft ${m[1]} ${m[3]}`, version: m[2], arch: (/\((x64|x86|arm64)\)/i.exec(name) || [])[1] || '' };
}

// The VC++ Redistributable an installed name stands for -> { line, arch }, or null. Microsoft has
// changed how it writes the name many times, and 2015 and later are one product (version 14):
//   "Microsoft Visual C++ v14 Redistributable (x64) - 14.51.36247"        2015+, x64
//   "Microsoft Visual C++ 2015-2019 Redistributable (x86) - 14.29.30133"  2015+, x86
//   "Microsoft Visual C++ 2010  x64 Redistributable - 10.0.40219"         2010, x64
//   "Microsoft Visual C++ 2008 Redistributable - x86 9.0.30729.6161"      2008, x86
//   "Microsoft Visual C++ 2005 Redistributable"                           2005, x86 (unsaid)
// The "Minimum Runtime" and "Additional Runtime" rows are its hidden parts, not the product.
const VCREDIST = /^Microsoft Visual C\+\+ (v14|20\d\d)(?:-20\d\d)?\s+(?:(?:x64|x86|arm64)\s+)?Redistributable\b/i;
function vcInstall(displayName) {
  const m = VCREDIST.exec(String(displayName || ''));
  if (!m) return null;
  const year = m[1].toLowerCase() === 'v14' || Number(m[1]) >= 2015 ? '2015+' : m[1];
  const arch = ((/\b(x64|x86|arm64)\b/i.exec(displayName) || [])[1] || 'x86').toLowerCase();
  return { line: `Microsoft Visual C++ ${year} Redistributable (${arch})`, arch };
}

// The runtime row an installed name belongs to, as that row's `detect` name, or ''. A 32-bit .NET
// is not what the .NET rows install, so it belongs to none.
function runtimeLine(displayName) {
  const net = dotnetInstall(displayName);
  if (net) return net.arch.toLowerCase() === 'x86' ? '' : net.line;
  return (vcInstall(displayName) || {}).line || '';
}

// The rows found that way: `detect` name -> app. Such a name is matched through runtimeLine and
// never loosely: "2015+" is written in no installed name.
const LINE_KEY = (s) => String(s || '').trim().toLowerCase();
const RUNTIME_CATEGORIES = new Set(['.NET', 'VC++ Redistributables']);
let _runtimes = null;
function runtimeRows() {
  if (!_runtimes) _runtimes = new Map(builtinApps().filter((a) => RUNTIME_CATEGORIES.has(a.category) && a.detect && a.detect.win32).map((a) => [LINE_KEY(a.detect.win32), a]));
  return _runtimes;
}
const isRuntimeLine = (name) => runtimeRows().has(LINE_KEY(name));
const onRuntimeLine = (displayName, line) => LINE_KEY(runtimeLine(displayName)) === LINE_KEY(line);

// "Mozilla Firefox (x64 en-US)" -> "mozillafirefox"; "PuTTY release 0.85 (64-bit)" -> "putty";
// "zoom.us.app" -> "zoomus"; "1Password" -> "1password" (a number inside a word is the name).
function installedKey(displayName) {
  const text = String(displayName || '').toLowerCase().replace(/\.(app|exe)$/, '').replace(/\([^)]*\)/g, ' ');
  return text
    .split(/[^a-z0-9.+#]+/)
    .filter((t) => t && !/^v?\d+(\.\d+)*[a-z]?$/.test(t) && !SCAN_NOISE.has(t.replace(/[^a-z0-9]/g, '')))
    .join('')
    .replace(/[^a-z0-9]+/g, '');
}

// Is this installed name one the app's row says is a DIFFERENT app (`not` in shortcuts.json)?
// Compared word by word from the start, keeping version numbers whole: "Gemini 2" covers
// "Gemini 2.app" but not "Gemini 2.5.1", and "Antigravity IDE" covers "Antigravity IDE (User)".
const nameWords = (s) => String(s || '').toLowerCase().replace(/\.(app|exe)$/, '').split(/[^a-z0-9.]+/).filter(Boolean);
function isNot(app, installedName) {
  const words = nameWords(installedName);
  return (app.not || []).some((n) => nameWords(n).every((w, i) => words[i] === w));
}

// installed: [{ DisplayName, DisplayVersion }]. -> [{ id, name, displayName, version }], one
// row per known app found, in list order. An app found more than once reports its highest version.
function scanInstalled(installed, platform) {
  const plat = platform || process.platform;
  const rows = (installed || []).filter((e) => e && e.DisplayName);
  const found = new Map();
  const put = (app, hit) => {
    const prev = found.get(app.id);
    if (prev && cmpVersion(hit.DisplayVersion || '0', prev.version || '0') <= 0) return;
    found.set(app.id, { id: app.id, name: app.name, displayName: hit.DisplayName, version: hit.DisplayVersion || '' });
  };
  const offered = (app) => sourcesFor(app, plat).length > 0;

  // 1. The GitHub catalog's own patterns.
  const byRepo = new Map(builtinApps().filter((a) => a.repo).map((a) => [a.repo.toLowerCase(), a]));
  for (const entry of CATALOG) {
    if (!onPlatform(entry, plat)) continue;
    const hit = findInstalled(entry, rows, plat);
    const app = hit && byRepo.get(entry.repo.toLowerCase());
    if (app && offered(app)) put(app, hit);
  }

  // 2. Every other listed app, by name.
  if (plat !== 'linux') {
    const byKey = new Map(); // name key -> its rows, highest version first
    for (const e of rows) {
      const key = installedKey(e.DisplayName);
      if (key) byKey.set(key, [...(byKey.get(key) || []), e]);
    }
    for (const list of byKey.values()) list.sort((a, b) => cmpVersion(b.DisplayVersion || '0', a.DisplayVersion || '0'));
    for (const app of builtinApps()) {
      if (!app.listed || app.scan === false || SCAN_SKIP_CATEGORIES.has(app.category) || found.has(app.id) || !offered(app)) continue;
      const hit = [app.name, ...app.aliases].map((n) => (byKey.get(squash(n)) || []).find((e) => !isNot(app, e.DisplayName))).find(Boolean);
      if (hit) put(app, hit);
    }
  }

  // 3. .NET and VC++, each version line on its own.
  if (plat === 'win32') {
    for (const e of rows) {
      const app = runtimeRows().get(LINE_KEY(runtimeLine(e.DisplayName)));
      if (app && offered(app)) put(app, { DisplayName: e.DisplayName, DisplayVersion: (dotnetInstall(e.DisplayName) || {}).version || e.DisplayVersion });
    }
  }
  const order = new Map(builtinApps().map((a, i) => [a.id, i]));
  return [...found.values()].sort((a, b) => order.get(a.id) - order.get(b.id));
}

// ---------------------------------------------------------------------------
// Whose name is this — so one app's installed copy is not read as another app's.
//
// src/detect.js matches an entry to the inventory loosely ("Brave" is brave-browser), which
// it has to. Loose also means the entry for anthropics/claude-code, whose name is
// "claude-code", matched the installed desktop app "Claude": one of its words. The row then
// showed the desktop app's 6.x as the installed version of a 2.x command line tool, read as
// up to date, and would never have offered an update. The process match had the same hole,
// so closing "Claude Code" before an update would have closed Claude.
//
// The lexical rule cannot tell those two from Brave and brave-browser. This list can: it
// knows "Claude" and "Claude Code" are two apps. So a loose match is refused when BOTH sides
// are known and they are different apps — the installed name is exactly one known app (by
// the same reading the scan above uses), and the entry's name means another one (its name,
// an alias, its repository, its WinGet id or its Homebrew token).
//
// Only then. An entry this list has never heard of keeps the loose match, because nothing
// here can say it is wrong: "obs-studio-portable" is still OBS Studio.
//
// Rows the scan leaves out are left out as owners for the same reason: an installed "Python"
// does not say which Python row it is, so it belongs to no row in particular.
// ---------------------------------------------------------------------------

function identities(app) {
  const out = new Set([app.id, app.name, ...(app.aliases || [])].map(squash));
  for (const repo of [app.repo, ...(app.also || [])]) {
    if (!repo) continue;
    out.add(squash(repo));
    out.add(squash(String(repo).split('/').pop()));
  }
  if (app.brew) out.add(squash(app.brew));
  if (app.winget) {
    out.add(squash(app.winget));
    out.add(squash(String(app.winget).split('.').slice(1).join('.')));
  }
  if (!app.packaged) for (const name of Object.values(app.detect || {})) out.add(squash(name));
  out.delete('');
  return out;
}

// { owners: installed-name key -> Set of app ids, means: any identity -> Set of app ids }
let _names = null;
function names() {
  if (_names) return _names;
  const owners = new Map();
  const means = new Map();
  const add = (map, key, id) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(id);
  };
  for (const app of apps()) {
    for (const key of identities(app)) add(means, key, app.id);
    if (app.scan === false || SCAN_SKIP_CATEGORIES.has(app.category)) continue;
    for (const name of [app.name, ...(app.aliases || [])]) add(owners, squash(name), app.id);
  }
  _names = { owners, means };
  return _names;
}

// Is `installedName` exactly one known app while `needle` means a different one?
// True = not a match, however alike the two names look.
function ownedByAnother(installedName, needle) {
  const { owners, means } = names();
  const theirs = means.get(squash(String(needle || '').replace(/\.(app|exe)$/i, '')));
  if (!theirs) return false;
  if ([...theirs].every((id) => isNot(appById(id), installedName))) return true;
  const mine = owners.get(installedKey(installedName));
  if (!mine) return false;
  return ![...theirs].some((id) => mine.has(id));
}

// ---------------------------------------------------------------------------
// Shortcuts — the curated list behind the Add box, the Popular apps picker and packs.
//
// A user types "vlc" or "libre office", not a package id. Popular apps are also the ones
// whose real identity is least guessable: WinGet calls Adobe's reader
// "Adobe.Acrobat.Reader.64-bit", Homebrew calls HandBrake "handbrake-app". src/shortcuts.json
// maps the names people use to the place the app really comes from:
//
//   { name, category, description, aliases?, winget?, brew?, repo?, platforms?, detect?, packaged?, not?, ownWindow? }
//
//   description  one line, at most 100 characters, saying what the app is. Every row has
//                one: it is the tooltip in the Popular apps window.
//
//   winget  a WinGet package id   (offered on Windows)
//   brew    a Homebrew cask token (offered on macOS)
//   repo    a GitHub owner/repo   (offered wherever the project publishes builds)
//   type    "installer" or "portable" — the only form the picker and packs add this app in,
//           for a release whose other form is a different product (Ghostscript's only zips
//           are GhostPCL and GhostXPS). Omitted: the user's own preference decides.
//   also    GitHub owner/repo names that are this SAME app, when one is already in the user's
//           list — so the picker shows it as "in your list" and does not add it twice. Not a
//           source: nothing is ever installed from it through this row. Bitwarden is the
//           case that needed it: its desktop app ships from bitwarden/clients, a repository
//           that also releases a web vault and a CLI, so it cannot simply be a `repo` here.
//   scan    false: never offered by "Scan this PC". For rows that stand for one release
//           line among several (Python 3.15, Node.js 22): an installed "Python" or "Node.js"
//           does not say which line it is, and offering the wrong one is a major-version jump.
//   detect  { <platform>: name } — what the installed app is inventoried as, for the rare
//           app its own name cannot find. A packaged (MSIX) Windows app is listed under its
//           package identity: Windows App is "MicrosoftCorporationII.Windows365".
//   packaged  true: the win32 `detect` name is such a package identity, so only a packaged app
//           may match it. ChatGPT is the package "OpenAI.Codex", and the Codex command line
//           tool, a different app, can be listed as "OpenAI Codex".
//   not     installed names that look like this app and are a different one: MacPaw's
//           "Gemini 2" is not Google Gemini, "Antigravity IDE" is not Antigravity.
//   ownWindow  true: this app's setup refuses a silent run, so its own window is opened for the
//           user instead. NVM for Windows 2.1.0 stops with NVM4116 ("Machine-triggered community
//           installation detected") unless a terminal or a program it knows started it.
//
// Every winget id and brew token in that file was checked against the live index when it
// was added (test/catalog.test.js checks the shape; the indexes themselves change, and a
// stale id simply fails its own row with "not found"). It is deliberately a curated list
// and not a search engine: every hit is an identity someone verified, which is what makes
// it safe to add without asking when the user has a preferred source.
//
// CATALOG rows (GitHub projects, with the name patterns "Scan this PC" needs) are folded
// in: a shortcut that names the same repo inherits that row's platform limits. A catalog
// row with no shortcut of its own is NOT in the Popular apps picker — being scannable is
// not the same as being popular — but it is still found by name from the Add box, and a
// saved pack that names it still resolves. To put one in the picker, give it a shortcut
// row (keep the name, so its id does not change) in the category it belongs to.
//
// Two categories are Windows system runtimes with no meaning anywhere else. The picker
// shows them in their own "Windows only" section, and they are not offered at all on
// macOS or Linux — whatever sources a row in them may name.
// ---------------------------------------------------------------------------

const SHORTCUTS = require('./shortcuts.json');
const { cmpVersion } = require('./core');

const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const UNLISTED = 'More from GitHub';
const WINDOWS_ONLY = ['.NET', 'VC++ Redistributables'];
const isWindowsOnly = (category) => WINDOWS_ONLY.includes(category);

// The user's own apps, from their favorites file (src/favorites.js reads and checks it; the
// app's main process hands the result here). They join the list after the built-in apps and
// behave exactly like them — picker, packs, name lookup — except that they are marked
// `favorite`, and a pack saved inside the app never refers to one by id (see src/packs.js),
// because another machine may not have the same file.
let _favorites = { apps: [], pins: [], notes: {} };
function setFavorites(found) {
  const notes = found && found.notes && typeof found.notes === 'object' ? found.notes : {};
  _favorites = { apps: (found && Array.isArray(found.apps) ? found.apps : []), pins: (found && Array.isArray(found.pins) ? found.pins : []), notes };
  _apps = null;
  _names = null;
}
// Ids of built-in apps the favorites file lists by name: shown under "My favorites" as well.
const favoritePins = () => _favorites.pins.filter((id) => builtinApps().some((a) => a.id === id));
// The user's own one-line description of a pinned built-in app, if they wrote one.
const favoriteNote = (id) => (typeof _favorites.notes[id] === 'string' ? _favorites.notes[id] : undefined);

let _apps = null;
// -> every known app: the built-in ones, then the user's favorites.
function apps() {
  if (_apps) return _apps;
  const out = builtinApps().slice();
  const seenId = new Set(out.map((a) => a.id));
  for (const f of _favorites.apps) {
    if (!f || !f.id || seenId.has(f.id)) continue;
    seenId.add(f.id);
    out.push({ id: f.id, name: f.name, category: f.category, description: f.description, listed: true, favorite: true, aliases: f.aliases || [], winget: f.winget, brew: f.brew, repo: f.repo, site: f.site, platforms: f.platforms, only: f.type });
  }
  _apps = out;
  return out;
}

// The built-in app a name means — its name, one of its aliases, or its id — or null. Exact
// (ignoring case and punctuation) on purpose: this decides that a line in someone's favorites
// file is THAT app, so a near miss must not count.
function findBuiltin(name) {
  const q = squash(name);
  if (!q) return null;
  // "owner/repo" names the built-in app that comes from that repository.
  const repo = String(name).trim().toLowerCase();
  return builtinApps().find((a) => a.id === q || squash(a.name) === q || a.aliases.some((x) => squash(x) === q) || (a.listed && a.repo && a.repo.toLowerCase() === repo)) || null;
}

let _builtin = null;
// -> [{ id, name, category, listed, aliases, winget?, brew?, repo?, platforms? }], shortcuts first.
// `listed` is false for a catalog row that has no shortcut: searchable, not in the picker.
function builtinApps() {
  if (_builtin) return _builtin;
  const byRepo = new Map(CATALOG.map((c) => [c.repo.toLowerCase(), c]));
  const seenRepo = new Set();
  const seenId = new Set();
  const out = [];
  for (const s of SHORTCUTS) {
    const row = s.repo ? byRepo.get(s.repo.toLowerCase()) : null;
    if (s.repo) seenRepo.add(s.repo.toLowerCase());
    const id = squash(s.name);
    if (!id || seenId.has(id)) continue;
    seenId.add(id);
    // Where the GitHub project ships builds: the catalog row's limit, else the shortcut's own
    // `platforms` (Rectangle is a macOS app; its repo must not be offered on Windows).
    out.push({ id, name: s.name, category: s.category, description: s.description, listed: true, aliases: s.aliases || [], winget: s.winget, brew: s.brew, repo: s.repo, repoPlatforms: (row && row.platforms) || s.platforms, detect: s.detect, packaged: s.packaged === true, not: s.not, ownWindow: s.ownWindow === true, only: s.type === 'installer' || s.type === 'portable' ? s.type : undefined, also: Array.isArray(s.also) ? s.also : undefined, scan: s.scan !== false });
  }
  for (const c of CATALOG) {
    if (seenRepo.has(c.repo.toLowerCase())) continue;
    let id = squash(c.name);
    if (seenId.has(id)) id = squash(c.repo);
    if (seenId.has(id)) continue;
    seenId.add(id);
    out.push({ id, name: c.name, category: UNLISTED, listed: false, aliases: [], repo: c.repo, repoPlatforms: c.platforms });
  }
  _builtin = out;
  return out;
}

// The sources an app has on a platform, in DEFAULT order: the project's own GitHub
// releases first (first-party), then the package-manager listing. A user's preferred
// source order, when set, overrides this — see planFor.
function sourcesFor(app, platform) {
  const plat = platform || process.platform;
  const out = [];
  if (isWindowsOnly(app.category) && plat !== 'win32') return out;
  if (app.platforms && !app.platforms.includes(plat)) return out; // a favorite limited to some systems
  if (app.repo && (!app.repoPlatforms || app.repoPlatforms.includes(plat))) {
    const [owner, repo] = app.repo.split('/');
    out.push({ type: 'github', owner, repo });
  }
  if (app.winget && plat === 'win32') out.push({ type: 'winget', packageId: app.winget });
  if (app.brew && plat === 'darwin') out.push({ type: 'brew', token: app.brew });
  // A vendor's download folder (favorites only): one address serves every system, and the
  // file for this machine is chosen from its names when the folder is read.
  if (app.site) out.push({ type: 'folder', url: app.site });
  return out;
}

// Every known app that has at least one source on this platform — what a name typed into
// the Add box is matched against.
function known(platform) {
  const plat = platform || process.platform;
  return apps()
    .map((a) => ({ ...a, sources: sourcesFor(a, plat) }))
    .filter((a) => a.sources.length);
}
// The Popular apps picker: the known apps that were given a category.
const popular = (platform) => known(platform).filter((a) => a.listed);
const appById = (id) => apps().find((a) => a.id === id) || null;

const sameSource = (a, b) => a.type === b.type && ['packageId', 'token', 'owner', 'repo', 'url'].every((k) => String(a[k] || '').toLowerCase() === String(b[k] || '').toLowerCase());

// Is `source` one of a curated app's own sources whose setup must run in its own window
// (`ownWindow`)? Asked by source, so a row the user added long ago follows the list too.
function opensOwnWindow(source, platform) {
  if (!source || typeof source !== 'object') return false;
  return builtinApps().some((app) => app.ownWindow && sourcesFor(app, platform).some((s) => sameSource(s, source)));
}

// The inventory name to look for when `source` is one of a curated app's own sources on this
// platform and the app declares one; otherwise undefined (the app's name is used, as always).
function detectFor(source, platform) {
  const plat = platform || process.platform;
  if (!source || typeof source !== 'object') return undefined;
  for (const app of apps()) {
    const name = app.detect && app.detect[plat];
    if (typeof name === 'string' && name && sourcesFor(app, plat).some((s) => sameSource(s, source))) return name;
  }
  return undefined;
}

// Is `needle` the package identity of a curated packaged (MSIX) app? See `packaged` above.
function isPackageName(needle) {
  const n = String(needle || '').trim().toLowerCase();
  return !!n && builtinApps().some((a) => a.packaged && a.detect && String(a.detect.win32 || '').toLowerCase() === n);
}

// -> Candidate[] (see src/sources/index.js), exact matches first.
function lookup(name, platform) {
  const q = squash(name);
  if (!q) return [];
  const plat = platform || process.platform;
  const exact = [];
  const partial = [];
  for (const app of known(plat)) {
    const names = [app.name, ...app.aliases].map(squash);
    const isExact = names.includes(q);
    // A partial hit needs three characters, so "a" does not match half the list.
    const isPartial = !isExact && q.length >= 3 && names.some((n) => n.includes(q));
    if (!isExact && !isPartial) continue;
    for (const source of app.sources) {
      (isExact ? exact : partial).push({ source, name: app.name, curated: true, exact: isExact, category: app.category, appId: app.id });
    }
  }
  return [...exact, ...partial];
}

// An app's sources on a platform, in the order to TRY them: the user's preferred source
// types first (in their order), then whatever is left in the default order.
function orderedSources(app, platform, preference) {
  const list = sourcesFor(app, platform);
  const out = [];
  for (const type of Array.isArray(preference) ? preference : []) {
    for (const s of list) if (s.type === type && !out.includes(s)) out.push(s);
  }
  for (const s of list) if (!out.includes(s)) out.push(s);
  return out;
}

// Which of an app's sources to use when adding without asking (the picker, a pack):
// the first of the user's preferred source types the app has; with no preference, or no
// match, the app's default order.
function preferredSource(app, platform, preference) {
  const list = sourcesFor(app, platform);
  for (const type of Array.isArray(preference) ? preference : []) {
    const hit = list.find((s) => s.type === type);
    if (hit) return hit;
  }
  return list[0] || null;
}

module.exports = { CATALOG, SHORTCUTS, matchInstalled, scanInstalled, installedKey, dotnetInstall, isRuntimeLine, onRuntimeLine, ownedByAnother, onPlatform, findInstalled, lookup, sourcesFor, known, popular, apps, builtinApps, findBuiltin, setFavorites, favoritePins, favoriteNote, appById, detectFor, isPackageName, opensOwnWindow, preferredSource, orderedSources, isWindowsOnly, WINDOWS_ONLY };
