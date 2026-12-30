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
  <a href="https://github.com/Dave-Swagten/medaltv-linux/releases"><img src="https://img.shields.io/github/downloads/Dave-Swagten/medaltv-linux/total?style=flat-square&labelColor=14160f&color=b8e63c" alt="Downloads"></a>
  <a href="https://github.com/Dave-Swagten/Medaltv-Linux/releases"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDave-Swagten%2FMedaltv-Linux%2Fbadges%2Factive-installs.json&style=flat-square" alt="Active installs"></a>
  <a href="https://github.com/Dave-Swagten/medaltv-linux/stargazers"><img src="https://img.shields.io/github/stars/Dave-Swagten/medaltv-linux?style=flat-square&labelColor=14160f&color=b8e63c&logo=github&logoColor=white" alt="Stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-b8e63c?style=flat-square&labelColor=14160f" alt="License: GPL-3.0"></a>
  <img src="https://img.shields.io/badge/Wayland%20%26%20X11-supported-b8e63c?style=flat-square&labelColor=14160f&logo=linux&logoColor=white" alt="Wayland and X11">
  <a href="https://discord.gg/mXCenfP9kk"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&labelColor=14160f&logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center">
  <a href="#-install">Install</a> &nbsp;•&nbsp;
  <a href="#-recording-clips">Recording clips</a> &nbsp;•&nbsp;
  <a href="#-updates">Updates</a> &nbsp;•&nbsp;
  <a href="#-help">Help</a> &nbsp;•&nbsp;
  <a href="https://dave-swagten.github.io/MedalMod/linux/"><b>Docs</b></a> &nbsp;•&nbsp;
  <a href="https://github.com/Dave-Swagten/MedalMod">MedalMod</a> &nbsp;•&nbsp;
  <a href="https://discord.gg/mXCenfP9kk">Discord</a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=wJdrtv_thsE"><img src="https://img.youtube.com/vi/wJdrtv_thsE/maxresdefault.jpg" alt="Watch: Medal on Linux, a one-minute video" width="70%"></a><br>
  <sub>▶ <a href="https://www.youtube.com/watch?v=wJdrtv_thsE">Watch it in one minute</a></sub>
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
      <sub>Your whole monitor or only the game's window, with Medal's clip hotkey, quality settings and clip sound.</sub>
    </td>
    <td width="33%" valign="top">
      <img src="assets/icons/gamepad.svg" width="40" alt=""><br>
      <b>Knows your game</b><br>
      <sub>Steam, Wine and Proton games, Roblox and Fortnite show up in Medal, and their clips are filed under them.</sub>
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
      <sub>Checks for updates every time it starts, and installs them before Medal opens.</sub>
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

## 📦 Install

Prefer a step-by-step guide? See [Medal on Linux](https://dave-swagten.github.io/MedalMod/linux/) in the docs.

### AppImage (easiest)

1. Download `Medaltv-Linux-<version>-x86_64.AppImage` from the
   [latest release](https://github.com/Dave-Swagten/medaltv-linux/releases/latest).
2. Make it executable: right-click › Properties › Allow executing as program, or `chmod +x Medaltv-Linux-*.AppImage`.
3. Open it. It sets Medal up, offers to install gpu-screen-recorder if it's missing, and starts Medal.

Medal is then in your app menu and updates itself, so you can delete the AppImage. It needs `curl` and `unzip`, which
most distros have, and `ffmpeg` for the clip editor.

Installing gpu-screen-recorder from Flathub yourself? Install it system-wide, or it can't record your screen on most GPUs:
`flatpak install --system https://dl.flathub.org/repo/appstream/com.dec05eba.gpu_screen_recorder.flatpakref`.

### install.sh

```sh
# Ubuntu / Debian
sudo apt install curl unzip python3 zstd ffmpeg sqlite3 libnss3 libgtk-3-0t64 libasound2t64 libgbm1
git clone https://github.com/Dave-Swagten/medaltv-linux && cd medaltv-linux
./install.sh
```

On other distros, install `curl`, `unzip`, `ffmpeg` and Python 3 (3.14 or newer, or an older one with the `zstd`
command) first. The script offers to install gpu-screen-recorder if it's missing. Then start Medal from your app menu,
or run `medaltv`.

AUR, deb and rpm packages are planned. Until then, both ways above work on Arch, Fedora and other distros too.

<details>
<summary><b>What install.sh does, before you run it</b></summary>
<br>

- **No root.** Everything goes in your home folder: the app in `~/.local/share/medaltv-linux`, its downloads in
  `~/.cache/medaltv-linux`, the `medaltv` launcher in `~/.local/bin` and a menu entry in `~/.local/share/applications`.
  Medal keeps its own data in `~/.config/Medal`. The one exception: if gpu-screen-recorder is missing, it shows the
  `sudo pacman`/`apt` (or Flatpak) command and asks before running it.
- **Every download is checked** against the checksum its publisher gives, and the install stops if one doesn't match:
  Medal's Windows release (from `cdn.medal.tv`), Electron (GitHub), Medal's SQLite driver `better-sqlite3` (npm),
  MedalMod and medaltv-linux's own updates (their releases' `SHA256SUMS`, made by GitHub Actions). Medal's clip sound is
  read from Medal's Windows recorder, also on `cdn.medal.tv`.
- **Medal's app code runs on Linux Electron** of the same version, with [loader.js](loader.js),
  [recorder.js](recorder.js) and [portal.js](portal.js) in place of the Windows-only parts.
- **Medal runs without Chromium's sandbox** (`--no-sandbox`), which needs a helper owned by root. To use it, run
  `sudo chown root ~/.local/share/medaltv-linux/app/chrome-sandbox && sudo chmod 4755 ~/.local/share/medaltv-linux/app/chrome-sandbox`
  and remove `--no-sandbox` from `~/.local/bin/medaltv`. An update rewrites both, so redo it after updates.
- **Without a desktop keyring** (GNOME Keyring, KWallet; e.g. on WSL), your Medal login is stored without keyring
  encryption, as Chrome does in that case.

**Without git:** download `medaltv-linux-v<version>.tar.gz` and `SHA256SUMS` from the
[latest release](https://github.com/Dave-Swagten/medaltv-linux/releases/latest), check it with
`sha256sum -c --ignore-missing SHA256SUMS`, extract it and run `./install.sh` in it. The folder can be deleted afterwards.

**Without MedalMod:** `./install.sh --no-medalmod`. To undo, delete `~/.local/share/medaltv-linux/no-medalmod` and
start Medal again.

</details>

## 🎬 Recording clips

Press **F8** to save the last 30 seconds. The clip goes straight into your Medal library. Hotkeys, quality, audio and
everything else are in Medal's settings, under **Linux Recording**.

Choose there what's recorded:

- **Record desktop** (the default): your whole monitor, all the time.
- **Only record the game**: just the game's window, so notifications and other windows stay out of your clips. Your
  desktop asks for the window once per game. On X11 this is **Only while playing**: your monitor, while a game runs.
- **Recording off**.

Steam games, Roblox (Sober or Quadra), Fortnite and games from Heroic, Lutris, Bottles and other Wine/Proton launchers
are found by themselves. Is yours missing? Start it, then use **Add a running program** under Game detection.

Clips stay on your PC until you upload them: Uploads is set to **Never** the first time.

**[Recording guide →](https://dave-swagten.github.io/MedalMod/linux/recording/)** &nbsp;•&nbsp; **[Every recording setting →](docs/recording.md)** &nbsp;•&nbsp; **[Clips from OBS and other recorders →](https://dave-swagten.github.io/MedalMod/linux/other-recorders/)**

### Hyprland

Hyprland doesn't give Medal's hotkey a key by itself. Run `hyprctl globalshortcuts` for its name and bind it in
`hyprland.lua`:

```lua
hl.bind("F8", hl.dsp.global("medal:clip-30-F8"))
```

or in an older `hyprland.conf`:

```ini
bind = , F8, global, medal:clip-30-F8
```

The name has the key in it, so change the bind when you change the hotkey in Medal. The long recording hotkey's
name is `session-ALT_F7` (or its changed keys instead of `ALT_F7`).

### Not supported yet

- Medal's in-game overlay (the clip sound you picked plays instead)
- Bookmarks and screenshots
- Mouse-button hotkeys

## 🔄 Updates

Medal, MedalMod and medaltv-linux itself are checked for new releases every time Medal starts, and updated when there is
one. To check now, restart Medal. To keep your version of medaltv-linux, create
`~/.local/share/medaltv-linux/no-self-update`; Medal and MedalMod still update.

**New Medal versions are checked first.** Medal's updates can break the changes medaltv-linux and MedalMod make to it. So
you only get a new version once it passed an automatic check with both, usually within a few hours; until then you stay
on the one you have. To always get Medal's newest version right away, create `~/.local/share/medaltv-linux/no-medal-hold`.
The check uses the latest medaltv-linux, so if you keep an older one, a new Medal version can still break it.

**Is a new version worse?** Close Medal and run `medaltv --rollback` to go back to the Medal version you had before, which
is kept on your disk for this. You stay on it until there's a newer version than the one you left.

### Uninstall

```sh
~/.local/share/medaltv-linux/installer/install.sh --uninstall
```

This works for both the AppImage and `install.sh`. Your Medal data (`~/.config/Medal`) and clips (`~/Videos/Medal`) stay.

## 💬 Help

Something not working? Try [Troubleshooting](https://dave-swagten.github.io/MedalMod/linux/troubleshooting/) first: it covers Medal not opening, nothing being recorded and
hotkeys that do nothing.

Still stuck? Use **Share logs** in Medal, under Settings › MedalMod › Overview (or Help & Support, without
MedalMod), or run `medaltv --logs` if Medal doesn't open. It makes one file with your system, the problems it found and
what the last two runs said. Names, accounts, addresses and window titles are taken out, and nothing is sent by itself.
Read it through, then post it in #help on the **[MedalMod Discord](https://discord.gg/mXCenfP9kk)**.

Found a bug? Open a [GitHub issue](https://github.com/Dave-Swagten/medaltv-linux/issues).

<details>
<summary><b>💻 Development</b></summary>
<br>

| File | What it does |
| --- | --- |
| `install.sh` | Downloads and builds Medal, and writes the launcher and menu entry |
| `medalpkg.py` | Reads Medal's update feed and packages, and takes out the clip sound |
| `loader.js` | Starts Medal (or MedalMod) with Linux stand-ins for its Windows-only modules, tray, window buttons and autostart |
| `recorder.js` | Medal's recorder for Linux; how it works is at its top |
| `portal.js` | Binds the hotkeys through the desktop's GlobalShortcuts portal |
| `logs.py` | Makes the file Share logs gives you |

```sh
python3 -m unittest discover -s tests
node --test tests/*.test.js   # MEDAL_ASAR=<folder with _app.asar extracted> also checks recorder.js's patches against Medal
```

An hourly GitHub Actions job (`medal-update.yml`) runs that check, and MedalMod's, on each new Medal release, with the
latest release of both. A Medal version that passes goes in `approved.json` on the `medal-approved` branch, which
`install.sh` reads; one that doesn't opens an issue naming the patches it breaks. To block or approve a version by hand,
run **Medal version** (`medal-version.yml`) from the Actions tab.

</details>

## ⚖️ Legal

- medaltv-linux is an independent, unofficial project, not affiliated with, made, endorsed or supported by Medal B.V.
- Medal and Medal.tv are trademarks of Medal B.V. The name is used only to say which app this project works with.
  medaltv-linux's logo and artwork are its own, not Medal's.
- This repo and its releases contain none of Medal's code, files, artwork or other assets. `install.sh` downloads
  Medal's official release from Medal's own servers onto your PC, the same files Medal's Windows installer gets.
- Using it needs your own Medal account and follows Medal's terms for that account; see the warning above.
- **From Medal?** If something here concerns you, please [open an issue](https://github.com/Dave-Swagten/medaltv-linux/issues)
  or reach out on [Discord](https://discord.gg/mXCenfP9kk), and it will be looked at and answered.

[GPL-3.0](LICENSE), like MedalMod. Medal itself is Medal B.V.'s and is not covered by this license.

<p align="center"><br><img src="assets/logo.svg" width="48" alt="medaltv-linux"></p>
