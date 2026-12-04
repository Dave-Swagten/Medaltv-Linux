# medaltv-linux

Runs the [Medal](https://medal.tv) desktop app on Linux, with [MedalMod](https://github.com/Dave-Swagten/MedalMod).
Unofficial: Medal has no Linux app and does not support this.

Questions and help: [MedalMod Discord](https://discord.gg/mXCenfP9kk). Bugs: [GitHub issues](https://github.com/Dave-Swagten/medaltv-linux/issues).

> [!WARNING]
> This project is not made, endorsed or supported by Medal. It runs Medal's app in a modified way, which may go
> against [Medal's Terms](https://medal.tv/terms), under which Medal can suspend or delete accounts. Use it at
> your own risk. A Medal update can break it; please report that here, not to Medal's support.

Medal's app is Electron. `install.sh` downloads Medal's official Windows release from Medal's own
update feed, runs its app code on Linux Electron of the same version, and swaps the few
Windows-only parts for Linux ones. **This repo contains none of Medal's files**; everything of
Medal's is downloaded from Medal on your machine.

What works: signing in, your library, editing, uploading, the tray, and **recording clips like on Windows**: Medal's
clip hotkey, its quality settings and clip sound, and the Steam game you're playing, with
[gpu-screen-recorder](https://git.dec05eba.com/gpu-screen-recorder/about/) in place of Medal's Windows recorder.
What doesn't (yet): Medal's in-game overlay (a desktop notification says a clip was saved instead), detecting games
not from Steam (their clips go under Screen Recording), long recordings, bookmarks, screenshots and mouse-button
hotkeys.

## Install

Needs `curl`, `unzip`, **Python 3.14+** (Medal's packages use Zstandard zip compression) and `ffmpeg`
(Medal uses it to import and edit clips). `sqlite3` is optional. If gpu-screen-recorder isn't installed, `install.sh`
offers to install it (pacman, apt where Debian has it, or the Flathub app).

```sh
# Ubuntu / Debian
sudo apt install curl unzip python3 ffmpeg sqlite3 libnss3 libgtk-3-0t64 libasound2t64 libgbm1
git clone https://github.com/Dave-Swagten/medaltv-linux && cd medaltv-linux
./install.sh
```

Without git: download the [latest release](https://github.com/Dave-Swagten/medaltv-linux/releases/latest)
(Source code, tar.gz), extract it and run `./install.sh` in it. The folder can be deleted afterwards.

Start Medal from your app menu, or run `medaltv`.

MedalMod comes from MedalMod's latest GitHub release, which is built from its `main` branch. `./install.sh --no-medalmod` skips it
(delete `~/.local/share/medaltv-linux/no-medalmod` to undo).

## Updates

`medaltv` checks Medal's feed and MedalMod's releases every time it starts, and rebuilds when
either has a new version. Medal's own updater is turned off. Run `./install.sh` any time to check by hand.

medaltv-linux itself doesn't update on its own: `git pull && ./install.sh` in your clone, or run `./install.sh` from a
newer [release](https://github.com/Dave-Swagten/medaltv-linux/releases). Watch the repo's releases on GitHub (Watch ›
Custom › Releases) to hear about new ones.

## Recording clips

Set it up in Medal's settings and press the clip hotkey: F8 saves the last 30 seconds. `recorder.js` stands in for
Medal's Windows recorder: Medal starts it, it keeps gpu-screen-recorder recording in the background, and each clip
goes straight into your library, saved in `~/Videos/Medal/Clips/Screen Recording`. Medal's clip sound plays when you
press the hotkey, and a desktop notification says when the clip is saved (Notifications › Enable Desktop
Notifications).

While a Steam game runs (native or through Proton), Medal shows it as the game you're playing and files your clips
under it. The game is found by the `SteamAppId` its processes carry, named from your Steam library, and matched to
Medal's games the way Medal matches imported clips.

The first time, the recorder sets Medal up with gpu-screen-recorder's own defaults: your first monitor at its own
resolution, 60 fps, a constant 40 Mbps, H264 and Opus (Medal's are 720p and 10 Mbps), and Uploads to **Never**, so
clips stay on your PC until you upload them. Change any of it in Medal afterwards.

What each settings page does on Linux:

- **Capture Hotkeys**: clip hotkeys and their lengths; click one and press the new keys. On Wayland they go through
  your desktop's global shortcuts (the GlobalShortcuts portal: KDE Plasma, GNOME and others), which may ask you to
  allow them the first time; a hotkey changed in Medal changes there too (KDE: System Settings › Shortcuts ›
  Medal). On X11 Medal grabs the keys itself.
- **Recorder Settings**: Manual capture or Recording off.
- **Quality**: presets, or resolution, frame rate, bitrate, Video Encoder (GPU or CPU) and the codecs your GPU can
  do. Under them, gpu-screen-recorder's own options: constant bitrate or constant quality, color range and audio
  codec (kept in `~/.config/medaltv-linux/recorder.json`). A resolution as tall as the monitor records it as it is.
- **Audio**: clips record what you hear (your default output) and your microphone (your default input) as one
  track; pick the devices in your desktop's sound settings.
- **Screen Recording**: Monitor Selection, the monitor to record (the first one if none is picked).
- **Advanced**: Recording Buffer (memory or disk), Framerate Mode (VFR or CFR) and Show Mouse Cursor.
- **Sound Alerts**: the clip sound: on or off, which one, a custom file, volume. "Default" comes with Medal's
  Windows recorder, so `install.sh` takes just that sound from it, from Medal's servers.
- **Windows OS Settings**: Automatic Startup adds Medal to your desktop's autostart (`~/.config/autostart`);
  Automatically Focus Medal and Quit on Close work as on Windows.
- **Uploads**: "When my game closes" uploads a clip right away when no game was detected (any game not from Steam).

What the Linux recorder can't do is hidden, so it doesn't look like it works: the Video Overlays, Auto Clipping,
Custom Game Settings and Overlay pages; long recording, bookmark and screenshot hotkeys, Voice Clipping, and the Long
Recording and Auto Clip buttons in the top bar; game switching and game detection options; Windows' Game Mode,
administrator and GPU scheduling options; and sounds for things that never happen. Your saved settings for them are
kept.

`NO_RECORDER=1 medaltv` (Medal's own switch) starts Medal without the recorder and with its settings pages as they
are. If you also run gpu-screen-recorder's own app with replay on, you record twice; turn its replay off.

### Clips from other recorders

You don't need this to record with Medal. To add clips from another recorder (OBS, gpu-screen-recorder's own app),
turn on MedalMod's **ClipFolderImport** plugin (Settings › MedalMod › Plugins). It adds every video saved into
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

## Notes

- Medal runs without Chromium's sandbox (`--no-sandbox`), which needs a root-owned setuid helper.
  To use it: `sudo chown root ~/.local/share/medaltv-linux/app/chrome-sandbox && sudo chmod 4755 ~/.local/share/medaltv-linux/app/chrome-sandbox`,
  then remove `--no-sandbox` from `~/.local/bin/medaltv` (an update rewrites both, so redo it after updates).
- Without a desktop keyring (GNOME Keyring, KWallet; e.g. on WSL), your Medal login is stored
  without keyring encryption, as Chrome does in that case.
- Uninstall: `./install.sh --uninstall`. Your Medal data (`~/.config/Medal`) and clips (`~/Videos/Medal`,
  imported ones in `~/Videos/Medal/Imports`) stay.

## Development

`install.sh` does the work; `medalpkg.py` reads Medal's package feed and packages (and takes the clip sound out of
Medal's Windows recorder); `loader.js`
becomes `resources/app/index.js`, stubs the Windows-only modules and turns on Medal's Windows tray icon and
window buttons (which Medal only has on Windows) and Automatic Startup before starting Medal (or MedalMod). `recorder.js` is Medal's
recorder for Linux (how it works is at its top); `portal.js` binds its hotkeys through the desktop's GlobalShortcuts
portal.

```sh
python3 -m unittest discover -s tests
node --test tests/   # MEDAL_ASAR=<folder with _app.asar extracted> also checks recorder.js's patches against Medal
```

## License

[GPL-3.0](LICENSE), like MedalMod. Medal itself is Medal B.V.'s and is not covered by this license.
