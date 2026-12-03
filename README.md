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

What works: signing in, your library, editing, uploading, and **recording clips with Medal's clip hotkey**, using
[gpu-screen-recorder](https://git.dec05eba.com/gpu-screen-recorder/about/) in place of Medal's Windows recorder.
What doesn't (yet): the in-game overlay, detecting games that don't come from Steam (their clips go under Screen
Recording), long recordings and screenshots.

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

Start Medal from your app menu, or run `medaltv`.

MedalMod comes from MedalMod's latest GitHub release, which is built from its `main` branch. `./install.sh --no-medalmod` skips it
(delete `~/.local/share/medaltv-linux/no-medalmod` to undo).

## Updates

`medaltv` checks Medal's feed and MedalMod's releases every time it starts, and rebuilds when
either has a new version. Medal's own updater is turned off. Run `./install.sh` any time to check by hand.

## Recording clips

Medal records like on Windows: set it up in Medal's settings and press the clip hotkey (F8 saves the last 30
seconds by default). `recorder.js` stands in for Medal's Windows recorder: Medal starts it, it keeps
gpu-screen-recorder recording in the background, and each clip goes straight into your library, saved in
`~/Videos/Medal/Clips/Screen Recording`.

While a Steam game runs (native or through Proton), Medal shows it as the game you're playing and files your clips
under it. The game is found by the `SteamAppId` its processes carry, named from your Steam library, and matched to
Medal's games the way Medal matches imported clips.

- **Capture Hotkeys**: set clip hotkeys and lengths as on Windows; click a hotkey and press the new keys. Mouse
  buttons don't work yet. Long recording, bookmark and screenshot hotkeys and Voice Clipping are hidden (here and in
  the top bar), as are the Video Overlays, Auto Clipping, Custom Game Settings and Overlay pages: the Linux recorder
  can't do those.
- **Recorder Settings**: Manual capture or Recording off. Medal's other options there (recording whole game
  sessions, game switching, screenshots, game detection) need its Windows recorder and are hidden.
- **Quality**: Medal's presets and custom resolution, frame rate and bitrate, Video Encoder (GPU or CPU) and the
  codecs gpu-screen-recorder supports on your GPU. Under them, gpu-screen-recorder's own options: constant bitrate
  or constant quality, color range and audio codec (saved in `~/.config/medaltv-linux/recorder.json`). The first
  time, these are set to gpu-screen-recorder's own defaults: your first monitor at its resolution, 60 fps, a
  constant 40 Mbps, H264 and Opus (Medal's are 720p and 10 Mbps). A resolution as tall as the monitor records it as
  it is.
- **Screen Recording**: Monitor Selection picks the monitor (the first one if none is picked). The options for
  starting screen recording and switching to game capture are hidden: it always records the monitor.
- **Advanced**: Recording Buffer (memory or disk), Framerate Mode (VFR or CFR) and Show Mouse Cursor.
- **Audio**: what you hear (your default output) and your microphone (your default input), as one track; the page
  says so instead of Medal's per-app and microphone options. Pick the devices in your desktop's sound settings.
- **When you clip**: Medal's clip sound plays (Sound Alerts: on/off, which sound, a custom file, volume; "Default"
  comes with Medal's Windows recorder, so `install.sh` takes just that sound from it, from Medal's servers) and a desktop notification says the clip
  was saved, if Notifications › Enable Desktop Notifications is on. Medal's in-game overlay is Windows-only.
- **Windows OS Settings**: Automatic Startup adds Medal to your desktop's autostart (`~/.config/autostart`); Game
  Mode, administrator and GPU scheduling options are hidden. Sound Alerts only lists the sounds that can play.
- **Uploads**: set to **Never** the first time, so clips stay on your PC until you upload them. Medal's own default,
  "When my game closes", uploads a clip right away when no game was detected (any game not from Steam); pick it
  again if you want that.
- On Wayland the hotkeys go through your desktop's global shortcuts (the GlobalShortcuts portal: KDE Plasma, GNOME
  and others); the first time, it may ask you to allow them. A hotkey changed in Medal changes there too (KDE: System
  Settings › Shortcuts › Medal). On X11 Medal grabs the keys itself.
- `NO_RECORDER=1 medaltv` (Medal's own switch) starts Medal without the recorder and leaves its settings pages as
  they are.
- If you also run gpu-screen-recorder's own app with replay on, you record twice; turn its replay off.

### Clips from other recorders

MedalMod's **ClipFolderImport** plugin (on by default here) adds every video saved into
`~/Videos/MedalImport` to your Medal library, then deletes it from that folder (Medal keeps its own copy in
`~/Videos/Medal/Imports`; turn this off in the plugin's settings). It does not look in subfolders.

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

`install.sh` does the work; `medalpkg.py` reads Medal's package feed and packages; `loader.js`
becomes `resources/app/index.js`, stubs the Windows-only modules and turns on Medal's Windows tray icon and
window buttons (which Medal only has on Windows) before starting Medal (or MedalMod). `recorder.js` is Medal's
recorder for Linux (how it works is at its top); `portal.js` binds its hotkeys through the desktop's GlobalShortcuts
portal.

```sh
python3 -m unittest discover -s tests
node --test tests/   # MEDAL_ASAR=<folder with _app.asar extracted> also checks recorder.js's patches against Medal
```

## License

[GPL-3.0](LICENSE), like MedalMod. Medal itself is Medal B.V.'s and is not covered by this license.
