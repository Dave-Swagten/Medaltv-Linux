# medaltv-linux

Runs the [Medal](https://medal.tv) desktop app on Linux, with [MedalMod](https://github.com/Dave-Swagten/MedalMod).

Medal's app is Electron. `install.sh` downloads Medal's official Windows release from Medal's own
update feed, runs its app code on Linux Electron of the same version, and swaps the few
Windows-only parts for Linux ones. **This repo contains none of Medal's files**; everything of
Medal's is downloaded from Medal on your machine.

What works: signing in, your library, editing, uploading, and importing clips from any recorder.
What doesn't: Medal's own recorder, in-game overlay and game detection, which are Windows-only.
Record with [gpu-screen-recorder](https://git.dec05eba.com/gpu-screen-recorder/about/) instead (below).

## Install

Needs `curl`, `unzip`, **Python 3.14+** (Medal's packages use Zstandard zip compression) and `ffmpeg`
(Medal uses it to import and edit clips). `sqlite3` is optional.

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

MedalMod's **ClipFolderImport** plugin (on by default here) adds every video saved into
`~/Videos/MedalImport` to your Medal library, then deletes it from that folder (Medal keeps its own copy in
`~/Videos/Medal/Imports`; turn this off in the plugin's settings). For example, with gpu-screen-recorder keeping the last
30 seconds in memory:

```sh
gpu-screen-recorder -w screen -f 60 -r 30 -c mp4 -a default_output -o ~/Videos/MedalImport
pkill -SIGUSR1 -f gpu-screen-recorder   # save a clip; bind this to a hotkey
```

Name a file `MedalTV<Game><YYYYMMDDhhmmss>-x.mp4` (e.g. `MedalTVValorant20261203164500-a.mp4`)
and Medal files it under that game and time.

## Notes

- Medal runs without Chromium's sandbox (`--no-sandbox`), which needs a root-owned setuid helper.
  To use it: `sudo chown root ~/.local/share/medaltv-linux/app/chrome-sandbox && sudo chmod 4755 ~/.local/share/medaltv-linux/app/chrome-sandbox`,
  then remove `--no-sandbox` from `~/.local/bin/medaltv` (an update rewrites both, so redo it after updates).
- Without a desktop keyring (GNOME Keyring, KWallet; e.g. on WSL), your Medal login is stored
  without keyring encryption, as Chrome does in that case.
- Uninstall: `./install.sh --uninstall`. Your Medal data (`~/.config/Medal`) and clips stay.
- Medal's terms likely forbid modifying their app. Use this for yourself; this project is not
  affiliated with Medal.

## Development

`install.sh` does the work; `medalpkg.py` reads Medal's package feed and packages; `loader.js`
becomes `resources/app/index.js`, stubs the Windows-only modules and turns on Medal's Windows tray icon and
window buttons (which Medal only has on Windows) before starting Medal (or MedalMod).

```sh
python3 -m unittest discover -s tests
```
