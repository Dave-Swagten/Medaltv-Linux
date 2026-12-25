<p align="center">
  <img src="assets/banner.svg" alt="medaltv-linux: Medal's desktop app on Linux" width="100%">
</p>

<p align="center">
  <b>Runs the <a href="https://medal.tv">Medal</a> desktop app on Linux.</b><br>
  Your library, editing, uploading, and clips with Medal's own hotkey, recorded by gpu-screen-recorder.
</p>

<p align="center">
  <a href="https://github.com/Dave-Swagten/medaltv-linux/releases/latest"><img src="https://img.shields.io/github/v/release/Dave-Swagten/medaltv-linux?style=flat-square&labelColor=14160f&color=b8e63c&label=release" alt="Latest release"></a>
  <a href="https://github.com/Dave-Swagten/medaltv-linux/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/Dave-Swagten/medaltv-linux/test.yml?branch=main&style=flat-square&labelColor=14160f&color=b8e63c&label=tests" alt="Tests"></a>
  <a href="https://github.com/Dave-Swagten/medaltv-linux/stargazers"><img src="https://img.shields.io/github/stars/Dave-Swagten/medaltv-linux?style=flat-square&labelColor=14160f&color=b8e63c&logo=github&logoColor=white" alt="Stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-b8e63c?style=flat-square&labelColor=14160f" alt="License: GPL-3.0"></a>
  <img src="https://img.shields.io/badge/Wayland%20%26%20X11-supported-b8e63c?style=flat-square&labelColor=14160f&logo=linux&logoColor=white" alt="Wayland and X11">
  <a href="https://discord.gg/mXCenfP9kk"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&labelColor=14160f&logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center">
  <a href="#-install">Install</a> &nbsp;•&nbsp;
  <a href="#-recording-clips">Recording clips</a> &nbsp;•&nbsp;
  <a href="#-updates">Updates</a> &nbsp;•&nbsp;
  <a href="#-notes">Notes</a> &nbsp;•&nbsp;
  <a href="https://github.com/Dave-Swagten/MedalMod">MedalMod</a> &nbsp;•&nbsp;
  <a href="https://discord.gg/mXCenfP9kk">Discord</a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=wJdrtv_thsE"><img src="https://img.youtube.com/vi/wJdrtv_thsE/maxresdefault.jpg" alt="Watch: Medal on Linux, a one-minute video" width="70%"></a><br>
  <sub>▶ <a href="https://www.youtube.com/watch?v=wJdrtv_thsE">Watch it in one minute</a></sub>
</p>

<p align="center">
  <img src="assets/overview.png" alt="Medal on Linux, with MedalMod's Overview page in its settings" width="100%">
</p>

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="assets/icons/download.svg" width="40" alt=""><br>
      <b>Straight from Medal</b><br>
      <sub>Downloads Medal's official Windows release from Medal's own update feed. This repo has none of Medal's files.</sub>
    </td>
    <td width="33%" valign="top">
      <img src="assets/icons/record.svg" width="40" alt=""><br>
      <b>Clips like on Windows</b><br>
      <sub>Medal's clip hotkey, quality settings and clip sound, recorded by gpu-screen-recorder.</sub>
    </td>
    <td width="33%" valign="top">
      <img src="assets/icons/gamepad.svg" width="40" alt=""><br>
      <b>Knows your game</b><br>
      <sub>Steam, Heroic, Lutris, Bottles and other Wine/Proton games, Roblox (Sober or Quadra) and Fortnite show up in Medal and their clips are filed under them.</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <img src="assets/icons/keyboard.svg" width="40" alt=""><br>
      <b>Hotkeys on Wayland</b><br>
      <sub>Through your desktop's global shortcuts on KDE Plasma, GNOME and others. On X11 Medal grabs them itself.</sub>
    </td>
    <td width="33%" valign="top">
      <img src="assets/icons/refresh.svg" width="40" alt=""><br>
      <b>Keeps itself current</b><br>
      <sub>Checks for a new Medal and MedalMod every time it starts, and rebuilds when there is one.</sub>
    </td>
    <td width="33%" valign="top">
      <img src="assets/icons/plug.svg" width="40" alt=""><br>
      <b>MedalMod included</b><br>
      <sub><a href="https://github.com/Dave-Swagten/MedalMod">MedalMod</a>'s plugins and themes: no ads, no tracking, Catppuccin.</sub>
    </td>
  </tr>
</table>

> [!WARNING]
> This project is not made, endorsed or supported by Medal. It runs Medal's app in a modified way, which may go
> against [Medal's Terms](https://medal.tv/terms), under which Medal can suspend or delete accounts. Use it at
> your own risk. A Medal update can break it; please report that here, not to Medal's support.

## ✅ What works

| Works | Not yet |
| --- | --- |
| Signing in, your library, editing and uploading | Medal's in-game overlay (the clip sound you picked plays instead) |
| The tray, autostart and Medal's window buttons | Long recordings, bookmarks and screenshots |
| Clip hotkeys, quality settings and the clip sound | Mouse-button hotkeys |
| The game you're playing: Steam, Wine/Proton (Heroic, Lutris, Bottles…), Roblox with its experience, Fortnite, or any you add | |

Medal's app is Electron. `install.sh` runs Medal's app code on Linux Electron of the same version and swaps the few
Windows-only parts for Linux ones. Everything of Medal's is downloaded from Medal, on your machine.

## 📦 Install

### The easy way: AppImage

Download `Medaltv-Linux-<version>-x86_64.AppImage` from the
[latest release](https://github.com/Dave-Swagten/medaltv-linux/releases/latest), make it executable (right-click ›
Properties › Allow executing as program, or `chmod +x Medaltv-Linux-*.AppImage`) and open it. It sets Medal up for you
with the same `install.sh` as below, and brings its own Python, so you don't need a terminal. If gpu-screen-recorder
is missing it offers to install it from Flathub. Afterwards Medal is in your app menu and updates itself, so the
AppImage can be deleted. It needs `curl` and `unzip`, which most distros have, and `ffmpeg` for the clip editor.

The AppImage file uses its own icon; once Medal is set up, the menu entry uses Medal's icon, from Medal's own download.

### With install.sh

Needs `curl`, `unzip`, Python 3 (3.14+, or an older one with the `zstd` command: Medal's packages use Zstandard zip
compression) and `ffmpeg` (Medal uses it to import and edit clips). `sqlite3` is optional. If gpu-screen-recorder isn't installed, `install.sh`
offers to install it (pacman, apt where Debian has it, or the Flathub app).

```sh
# Ubuntu / Debian
sudo apt install curl unzip python3 zstd ffmpeg sqlite3 libnss3 libgtk-3-0t64 libasound2t64 libgbm1
git clone https://github.com/Dave-Swagten/medaltv-linux && cd medaltv-linux
./install.sh
```

Without git: download `medaltv-linux-<version>.tar.gz` and `SHA256SUMS` from the
[latest release](https://github.com/Dave-Swagten/medaltv-linux/releases/latest), check it with
`sha256sum -c SHA256SUMS`, extract it and run `./install.sh` in it. The folder can be deleted afterwards.

Start Medal from your app menu, or run `medaltv`.

An AUR package (`yay -S medaltv-linux`) and deb and rpm packages are coming soon. Until then, the AppImage and
`install.sh` work on every distro, Arch, CachyOS and EndeavourOS included, and keep themselves up to date.

MedalMod comes from MedalMod's latest GitHub release, which is built from its `main` branch. `./install.sh --no-medalmod` skips it
(delete `~/.local/share/medaltv-linux/no-medalmod` to undo).

<details>
<summary><b>What install.sh does, before you run it</b></summary>
<br>

- **No root.** Everything goes in your home folder: the app in `~/.local/share/medaltv-linux`, its downloads in
  `~/.cache/medaltv-linux`, the `medaltv` launcher in `~/.local/bin` and a menu entry in
  `~/.local/share/applications`. Medal keeps its own data in `~/.config/Medal`, as on Windows. The one exception: if
  gpu-screen-recorder is missing, it shows the `sudo pacman`/`apt` (or Flatpak) command and asks before running it.
- **Every download is checked** against the checksum its publisher gives, and the install stops if one doesn't match:
  - Medal's official Windows release, from Medal's own update feed (`cdn.medal.tv`), against the SHA256 in that feed
  - Electron for Linux, from Electron's GitHub releases, against their `SHASUMS256.txt`
  - Medal's SQLite driver for Linux (`better-sqlite3`), from npm, against npm's integrity hash
  - medaltv-linux's own updates, against the `SHA256SUMS` that [GitHub Actions](.github/workflows/release.yml) adds to
    each release after the [tests](.github/workflows/test.yml) pass

  - MedalMod, from [its latest release](https://github.com/Dave-Swagten/MedalMod/releases/latest), against the
    `SHA256SUMS` its GitHub Actions build adds

  Medal's clip sound is read from Medal's Windows recorder on `cdn.medal.tv`.
- **Nothing of Medal's is in this repo.** It's built on your PC from Medal's own download: Medal's app code runs on
  Linux Electron, with [loader.js](loader.js), [recorder.js](recorder.js) and [portal.js](portal.js) swapped in for
  the Windows-only parts.
- **Medal runs without Chromium's sandbox** (`--no-sandbox`): that sandbox needs a helper owned by root, and this
  installs nothing as root.
- **`./install.sh --uninstall`** removes all of the above. Your Medal data and clips stay.

The whole thing is about 3,200 lines in five files ([install.sh](install.sh), [medalpkg.py](medalpkg.py) and the
three above), small enough to read before you run it.

</details>

## 🔄 Updates

`medaltv` checks for new releases of Medal, MedalMod and medaltv-linux itself every time it starts, and rebuilds
when one of them has a new version. Medal's own updater is turned off. Run `./install.sh` any time to check by hand.

medaltv-linux follows this repo's [releases](https://github.com/Dave-Swagten/medaltv-linux/releases), not its `main`
branch: when there's a newer release than the one you installed, the launcher downloads it, checks it against the
release's `SHA256SUMS`, replaces its copy of the installer (in `~/.local/share/medaltv-linux/installer`) and rebuilds Medal with it. Your clone or download folder is
left alone. To stay on your version, create `~/.local/share/medaltv-linux/no-self-update`.

Installed before v0.2.0? Update once by hand (`git pull && ./install.sh` in your clone, or `./install.sh` from the
latest release); from then on it updates itself.

## 🎬 Recording clips

Set it up in Medal's settings and press the clip hotkey: **F8 saves the last 30 seconds**. `recorder.js` stands in for
Medal's Windows recorder: Medal starts it, it keeps gpu-screen-recorder recording in the background, and each clip
goes straight into your library, saved in `~/Videos/Medal/Clips/Screen Recording`. The clip sound you picked in
Sound Alerts plays when you press the hotkey.

**Hyprland** doesn't give Medal's hotkey a key by itself: run `hyprctl globalshortcuts` for its name (like
`medal:clip-30-F8`) and bind it in your config, `hl.bind("F8", hl.dsp.global("medal:clip-30-F8"))` in
`hyprland.lua`, or `bind = , F8, global, medal:clip-30-F8` in an older `hyprland.conf`. The name has the key in it,
so change the bind when you change the hotkey in Medal.

While a Steam game runs (native or through Proton), Medal shows it as the game you're playing and files your clips
under it. The game is found by the `SteamAppId` its processes carry, named from your Steam library, and matched to
Medal's games the way Medal matches imported clips.

Roblox through [Sober](https://sober.vinegarhq.org) or [Quadra](https://quadrahq.org) (AppImage or Flatpak), and Fortnite, are
found too. For Roblox, the experience you're in is read from Roblox's log and your clips are tagged with it, as on Windows, so Roblox quests that want a clip of an
experience count them.

Windows games run through Wine or Proton outside Steam are found too: from Heroic, Lutris, Bottles, Faugus, Epic's
own launcher, plain `wine`, or added to Steam as a non-Steam game. Heroic, Lutris and Faugus games, and programs added
to a bottle, are named from the launcher's library and matched with Medal's game search; any other is named after its folder (`Games/Hollow Knight/...`) and
only counts when Medal has a game of exactly that name, so a wrong guess never files your clips under another game.
Wine's own programs, launchers, crash reporters and anti-cheat are ignored.

Any other game, or one named differently from its folder: Linux Recording › Game detection › **Add a running program**
(also in the top bar's "Waiting for game" menu), pick it from the list and type the game as Medal names it; it's matched with Medal's own game search. A program Medal has no game for
records under Screen Recording.

The first time, the recorder sets Medal up with gpu-screen-recorder's own defaults: your first monitor at its own
resolution, 60 fps, a constant 40 Mbps, H264 and Opus (Medal's are 720p and 10 Mbps), and Uploads to **Never**, so
clips stay on your PC until you upload them. Change any of it in Medal afterwards.

<details>
<summary><b>What each settings page does on Linux</b></summary>
<br>

Recording settings are on one page, **Linux Recording** (where Capture Hotkeys was): hotkeys, then what Recorder
Settings, Quality and Audio had, whose own pages are hidden. Medal's settings search finds them there, and the Linux
ones too.

- **Hotkeys**: clip hotkeys and their lengths; click one and press the new keys. On Wayland they go through
  your desktop's global shortcuts (the GlobalShortcuts portal: KDE Plasma, GNOME and others), which may ask you to
  allow them the first time; a hotkey changed in Medal changes there too (KDE: System Settings › Shortcuts ›
  Medal). On X11 Medal grabs the keys itself.
- **Recorder settings**: Recording Mode is one choice, as Medal's radio cards:
  - **Record desktop** (the default): your whole monitor, all the time.
  - **Only record the game**: on Wayland, just the game's window while a game Medal detects is running, so
    notifications and other windows stay out of clips. Nothing is injected into the game. The first time you play each
    game, your desktop's share dialog asks for its window, and Medal then asks "Is this {game}?" (No picks again).
    After that it's found by itself. On X11 this is **Only while
    playing**: the monitor, only while a game runs. Not every game is detected on Linux, so add yours under Game
    detection.
  - **Recording off**.

  Then the monitor to record: a card per monitor with a live preview (the first one if none is picked). While only
  the game is recorded, that's the **Game window** instead: a card with the game and the window Medal records, and
  *Pick again* and *Forget all*. Game detection shows the game you're playing and the programs you added. Record
  Desktop and the monitor are also in the top bar's menu. The Screen Recording page is hidden, as the monitor was
  the only thing on it that works on Linux.
- **Quality**: gpu-screen-recorder's video quality choices instead of Medal's presets: Constant bitrate (recommended
  for replays, 40 Mbps unless you change it), or a constant quality of Medium, High, Very high or Ultra. Then
  resolution, frame rate, bitrate (with a constant bitrate), Video Encoder (GPU or CPU) and the codecs your GPU can
  do, and gpu-screen-recorder's color range and audio codec (kept in `~/.config/medaltv-linux/recorder.json`). A resolution as tall as the monitor records it as it is.
- **The top bar's recorder menu** (click "Waiting for game"): pick the monitor (with previews), Record Desktop and
  the microphone right there, or add the game you're playing as a running program. Quality, Audio source and Recorder
  Settings open Linux Recording at that section, as do Medal's other links to those old pages. Windows' game and
  desktop capture picker is turned off, since Linux always records the monitor.
- **Audio**: the output (what you hear) and microphone to record, both "System default" unless you pick a device,
  or no microphone. With Separate Audio Tracks (on by default, as on Windows) a clip has three audio tracks: both
  mixed, which players play, then what you hear and your microphone on their own. Medal's player and editor list
  those as All PC Audio and Microphone, to mute or turn down either one. The tracks are titled with `ffmpeg` after
  each clip is saved, without encoding them again.
- **Medal's editor**: gpu-screen-recorder's GPU encoder can write an H.264 header that doesn't match the video it
  encodes. Players don't mind, but Medal's editor rendered such clips green and glitchy. Each clip's header is
  corrected with the video's own when it's saved (only those bytes change), and clips saved before that were fixed
  once in the background. The editor's render Bitrate also goes up to the clip's own bitrate and starts there,
  instead of stopping at 25 Mbps.
- **Advanced**: Recording Buffer (memory or disk), Framerate Mode (VFR or CFR) and Show Mouse Cursor.
- **Sound Alerts**: the clip sound: on or off, which one, a custom file, volume. "Default" comes with Medal's
  Windows recorder, so `install.sh` takes just that sound from it, from Medal's servers.
- **Linux OS Settings** (Medal's Windows OS Settings): Automatic Startup adds Medal to your desktop's autostart
  (`~/.config/autostart`); Automatically Focus Medal and Quit on Close work as on Windows.
- **Uploads**: "When my game closes" uploads a clip right away when no game was detected.

What the Linux recorder can't do is hidden, so it doesn't look like it works: the Video Overlays, Auto Clipping,
Custom Game Settings and Overlay pages; long recording, bookmark and screenshot hotkeys, Voice Clipping, and the Long
Recording and Auto Clip buttons in the top bar; game switching and game detection options; Windows' Game Mode,
administrator and GPU scheduling options; on the Advanced page, Windows' capture modes (advanced, experimental and
forced window capture, HDR compatibility), Video Aspect Ratio, Name Clips After Game Events and SDK Mode; and sounds
for things that never happen. Your saved settings for them are
kept.

</details>

`NO_RECORDER=1 medaltv` (Medal's own switch) starts Medal without the recorder and with its settings pages as they
are. If you also run gpu-screen-recorder's own app with replay on, you record twice; turn its replay off.

<details>
<summary><b>Clips from other recorders (OBS, gpu-screen-recorder's app)</b></summary>
<br>

You don't need this to record with Medal. To add clips from another recorder, turn on MedalMod's
**ClipFolderImport** plugin (Settings › MedalMod › Plugins). It adds every video saved into
`~/Videos/MedalImport` to your Medal library, then deletes it from that folder (Medal keeps its own copy in
`~/Videos/Medal/Imports`; that can be turned off in the plugin's settings). It does not look in subfolders.

A clip named like `Fortnite - 2026-12-03 21-45-04.mp4` goes under that game, at that time, so you don't
have to pick the game before uploading. If Medal finds no game of that name, the clip goes under Imported.
Medal's own names, `MedalTV<Game><YYYYMMDDhhmmss>-x.mp4`, work too.

With [gpu-screen-recorder](https://git.dec05eba.com/gpu-screen-recorder/about/)'s app (gpu-screen-recorder-ui),
open the replay settings, switch to **Advanced view** (the General section only shows there) and set:

- **Directory to save replays**: `~/Videos/MedalImport`
- **Organize videos into folders**: **No**. The default, "Yes, but only for videos of games", saves game
  replays in a subfolder named after the game, which the plugin does not see.
- **Name the video file after the captured application**: **Yes** (the default). This puts the game in the name.

</details>

## 📝 Notes

- Medal runs without Chromium's sandbox (`--no-sandbox`), which needs a root-owned setuid helper.
  To use it: `sudo chown root ~/.local/share/medaltv-linux/app/chrome-sandbox && sudo chmod 4755 ~/.local/share/medaltv-linux/app/chrome-sandbox`,
  then remove `--no-sandbox` from `~/.local/bin/medaltv` (an update rewrites both, so redo it after updates).
- Without a desktop keyring (GNOME Keyring, KWallet; e.g. on WSL), your Medal login is stored
  without keyring encryption, as Chrome does in that case.
- Uninstall: `./install.sh --uninstall`. Your Medal data (`~/.config/Medal`) and clips (`~/Videos/Medal`,
  imported ones in `~/Videos/Medal/Imports`) stay.

<details>
<summary><b>💻 Development</b></summary>
<br>

`install.sh` does the work; `medalpkg.py` reads Medal's package feed and packages (and takes the clip sound out of
Medal's Windows recorder); `loader.js` becomes `resources/app/index.js`, stubs the Windows-only modules and turns on
Medal's Windows tray icon and window buttons (which Medal only has on Windows) and Automatic Startup before starting
Medal (or MedalMod). `recorder.js` is Medal's recorder for Linux (how it works is at its top); `portal.js` binds its
hotkeys through the desktop's GlobalShortcuts portal. `logs.py` makes the file Share logs gives you.

```sh
python3 -m unittest discover -s tests
node --test tests/   # MEDAL_ASAR=<folder with _app.asar extracted> also checks recorder.js's patches against Medal
```

A daily GitHub Actions job (`medal-update.yml`) runs that check on each new Medal release and opens an issue
naming the patches it breaks.

</details>

## 💬 Community

Something not working? Use **Share logs** in Medal, under Settings › MedalMod › Overview (or Help & Support, without
MedalMod), or run `medaltv --logs` if Medal doesn't open. It makes one file with your system, the problems it found and what
the last two runs said. Names, accounts, addresses and window titles are taken out; read it through, then drop it in a
post in #help on Discord. Nothing is sent by itself. The last 5 runs are kept in `~/.local/share/medaltv-linux/logs`.

Questions and help: **[MedalMod Discord](https://discord.gg/mXCenfP9kk)**. Bugs: [GitHub issues](https://github.com/Dave-Swagten/medaltv-linux/issues).

## ⚖️ Legal

- medaltv-linux is an independent, unofficial project. It is not affiliated with, made, endorsed or supported by
  Medal B.V.
- Medal and Medal.tv are trademarks of Medal B.V. The name is used only to say which app this project works with.
  medaltv-linux's logo and artwork are its own, not Medal's.
- This repo and its releases contain none of Medal's code, files, artwork or other assets. `install.sh` downloads
  Medal's official release from Medal's own servers onto your PC, the same files Medal's Windows installer gets.
- Using it needs your own Medal account and follows Medal's terms for that account; see the warning above.
- **From Medal?** If something here concerns you, please [open an issue](https://github.com/Dave-Swagten/medaltv-linux/issues)
  or reach out on [Discord](https://discord.gg/mXCenfP9kk), and it will be looked at and answered.

[GPL-3.0](LICENSE), like MedalMod. Medal itself is Medal B.V.'s and is not covered by this license.

<p align="center"><br><img src="assets/logo.svg" width="48" alt="medaltv-linux"></p>
