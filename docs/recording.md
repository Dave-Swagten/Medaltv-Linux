# Recording clips: the details

The [recording guide](https://dave-swagten.github.io/MedalMod/linux/recording/) has what you need to get started. This page is the reference: how your game
is found, what each settings page does on Linux, and how to add clips from other recorders.

- [How it records](#how-it-records)
- [How your game is found](#how-your-game-is-found)
- [Linux Recording, setting by setting](#linux-recording-setting-by-setting)
- [Other settings pages](#other-settings-pages)
- [What's hidden](#whats-hidden)
- [Clips from other recorders](#clips-from-other-recorders)

## How it records

`recorder.js` stands in for Medal's Windows recorder. Medal starts it, it keeps gpu-screen-recorder recording in the
background, and each clip goes straight into your library, saved in `~/Videos/Medal/Clips/Screen Recording`.

The first time, it sets Medal up with gpu-screen-recorder's own defaults:

| Setting | First set to | Medal's own default |
| --- | --- | --- |
| Records | Your first monitor, at its own resolution | 720p |
| Frame rate | 60 fps | |
| Bitrate | A constant 40 Mbps | 10 Mbps |
| Codecs | H264 video, Opus audio | |
| Uploads | **Never**, so clips stay on your PC until you upload them | When my game closes |

Change any of it in Medal afterwards.

`NO_RECORDER=1 medaltv` (Medal's own switch) starts Medal without the recorder and with its settings pages as they are.

## How your game is found

Medal shows the game you're playing and files your clips under it.

- **Steam games**, native or through Proton, are found by the `SteamAppId` their processes carry, named from your Steam
  library, and matched to Medal's games the way Medal matches imported clips.
- **Roblox**, through [Sober](https://sober.vinegarhq.org) or [Quadra](https://quadrahq.org) (AppImage or Flatpak). The
  experience you're in is read from Roblox's log and your clips are tagged with it, as on Windows, so Roblox quests that
  want a clip of an experience count them.
- **Fortnite**, whichever launcher starts it.
- **Other Wine and Proton games**: from Heroic, Lutris, Bottles, Faugus, Epic's own launcher, plain `wine`, or added to
  Steam as a non-Steam game.
  - Heroic, Lutris and Faugus games, and programs added to a bottle, are named from the launcher's library and matched
    with Medal's game search.
  - Any other is named after its folder (`Games/Hollow Knight/...`) and only counts when Medal has a game of exactly
    that name, so a wrong guess never files your clips under another game.
  - Wine's own programs, launchers, crash reporters and anti-cheat are ignored.
- **Anything else**, or a game named differently from its folder: use **Add a running program** under Linux Recording ›
  Game detection (also in the top bar's "Waiting for game" menu). Pick it from the list and type the game as Medal names
  it. A program Medal has no game for records under Screen Recording.

## Linux Recording, setting by setting

Recording settings are on one page, **Linux Recording** (where Capture Hotkeys was): hotkeys, then what Recorder
Settings, Quality and Audio had, whose own pages are hidden. Medal's settings search finds them there, and the Linux
ones too.

### Hotkeys

Clip hotkeys and their lengths; click one and press the new keys.

- **Wayland**: they go through your desktop's global shortcuts (the GlobalShortcuts portal: KDE Plasma, GNOME and
  others), which may ask you to allow them the first time. A hotkey changed in Medal changes there too (KDE: System
  Settings › Shortcuts › Medal). [Hyprland needs a bind in its config](../README.md#hyprland).
- **X11**: Medal grabs the keys itself.

### Recording Mode

- **Record desktop** (the default): your whole monitor, all the time.
- **Only record the game** (Wayland): just the game's window while a game Medal detects is running, so notifications
  and other windows stay out of clips. Nothing is injected into the game. The first time you play each game, your
  desktop's share dialog asks for its window, and Medal then asks "Is this {game}?" (No picks again). After that it's
  found by itself.
- **Only while playing** (X11, in place of the one above): the monitor, only while a game runs.
- **Recording off**.

Not every game is detected on Linux, so for the two game modes, add yours under Game detection if it's missing.

### Monitor, or Game window

A card per monitor with a live preview; the first monitor is recorded if you don't pick one. While only the game is
recorded, this is the **Game window** instead: a card with the game and the window Medal records, and *Pick again* and
*Forget all*.

### Long recording

Long recordings (Medal's **Full Session** recordings) are saved in your Medal library as sessions: press the
**Start/stop long recording** hotkey (set under Hotkeys, `ALT + F7` by default) or turn on **Automatically record
game sessions** under Recorder Settings. Clips keep working while a long recording is running, and Medal's top bar
shows its timer and **Now Recording** state. A session starts under the game you are playing, or under Screen
Recording when no game is detected, and appears in the library's Sessions view (and under the game). Like clips, its
H.264 header and audio track titles are fixed for Medal's editor when it is saved.

- **Automatically record game sessions** turns Medal's FullSessionMode on: a long recording starts when Medal detects
  a game and stops (and is saved) when the game ends. Turning it off while one is recording saves it.
- **How much to record** uses Medal's own controls: **Limit by Time** (hours) or **No Limit**. On Linux with
  gpu-screen-recorder's continuous recording, reaching a time limit saves the long recording and stops it; it doesn't
  overwrite older footage on the fly like Medal's Windows recorder does.
- Medal's desktop **Screen Recording** toggle (`ScreenCaptureEnabled`) starts and stops a long recording too.
- Sound Alerts › **Session Started & Stopped** plays Medal's clip sound when a long recording starts and stops
  (when Sound Alerts and that switch are on).

### Game detection

The game you're playing, and the programs you added. See [How your game is found](#how-your-game-is-found).

### Quality

gpu-screen-recorder's video quality choices instead of Medal's presets: **Constant bitrate** (recommended for replays,
40 Mbps unless you change it), or a constant quality of **Medium**, **High**, **Very high** or **Ultra**.

Then resolution (one as tall as the monitor records it as it is), frame rate, bitrate (with a constant bitrate), Video
Encoder (GPU or CPU), the codecs your GPU can do, and gpu-screen-recorder's color range and audio codec. Options Medal
doesn't have itself are kept in `~/.config/medaltv-linux/recorder.json`.

### Audio

The output (what you hear) and microphone to record, both "System default" unless you pick a device, or no microphone.

With **Separate Audio Tracks** (on by default, as on Windows) a clip has three audio tracks: both mixed, which players
play, then what you hear and your microphone on their own. Medal's player and editor list those as All PC Audio and
Microphone, to mute or turn down either one. The tracks are titled with `ffmpeg` after each clip is saved, without
encoding them again.

### Input overlay

**Input overlay** (under Audio on Linux Recording) shows what you press in your clips: the keyboard, mouse, or a
DualSense controller, drawn over the recording before it is encoded. Turn it on and pick:

- **Layout**: QWERTY (Truncated), QWERTY (Full), Arrow Keys, AZERTY (Truncated), or DualSense. Medal's own overlay
  artwork is used, taken from Medal's app files at runtime.
- **Position**: Top left, Top right, Bottom left (the default) or Bottom right.
- **Size**: Small (15%), Medium (25%, the default) or Large (35%) of the video's height.

It reads keyboard, mouse and controller input from `/dev/input/event*` in Medal's main process. Those devices are
usually readable only by root and the `input` group, so the installer (or the first setup) offers to add a udev rule
that grants the active desktop user access (`SUBSYSTEM=="input", KERNEL=="event*", TAG+="uaccess"` in
`/etc/udev/rules.d/60-medaltv-input.rules`), with adding your user to the `input` group as fallback. `--update` never
prompts. If Medal still can't read input, Linux Recording › Input overlay shows a notice with the commands, or a
manual note on NixOS and SteamOS (where `/etc` is managed differently or reset by updates). The overlay and its
options are kept in `~/.config/medaltv-linux/recorder.json`.

### The top bar's recorder menu

Click "Waiting for game" to pick the monitor (with previews), Record Desktop and the microphone right there, or to add
the game you're playing as a running program. Quality, Audio source and Recorder Settings open Linux Recording at that
section.

## Other settings pages

- **Sound Alerts**: the clip sound: on or off, which one, a custom file, volume. "Default" comes with Medal's Windows
  recorder, so `install.sh` takes just that sound from it, from Medal's servers. Long recording start/stop uses the
  same sound via **Session Started & Stopped**.
- **Advanced**: Recording Buffer (memory or disk), Framerate Mode (VFR or CFR) and Show Mouse Cursor.
- **Linux OS Settings** (Medal's Windows OS Settings): Automatic Startup adds Medal to your desktop's autostart
  (`~/.config/autostart`); Automatically Focus Medal and Quit on Close work as on Windows.
- **Uploads**: "When my game closes" uploads a clip right away when no game was detected.
- **Medal's editor**: gpu-screen-recorder's GPU encoder can write an H.264 header that doesn't match the video it
  encodes. Players don't mind, but Medal's editor rendered such clips green and glitchy. Each clip's header is corrected
  with the video's own when it's saved (only those bytes change), and clips saved before that were fixed once in the
  background. The editor's render Bitrate also goes up to the clip's own bitrate and starts there, instead of stopping
  at 25 Mbps.

## What's hidden

What the Linux recorder can't do is hidden, so it doesn't look like it works. Your saved settings for these are kept.

- **Pages**: Screen Recording (its monitor picker is on Linux Recording), Medal's Windows Video Overlays page (the
  Linux input overlay is on Linux Recording instead), Auto Clipping, Custom Game Settings and Overlay
- **Hotkeys**: bookmarks and screenshots, and Voice Clipping
- **Top bar**: the Auto Clip button, and Windows' game and desktop capture picker
- **Recorder settings**: game switching and Medal's own game detection options
- **Windows' own options**: Game Mode, administrator and GPU scheduling
- **On the Advanced page**: Windows' capture modes (advanced, experimental and forced window capture, HDR
  compatibility), Video Aspect Ratio, Name Clips After Game Events and SDK Mode
- **Sounds** for things that never happen (bookmark/screenshot saved, auto clipping)

## Clips from other recorders

You don't need this to record with Medal. To add clips from another recorder, like OBS, turn on MedalMod's
**ClipFolderImport** plugin (Settings › MedalMod › Plugins). It adds every video saved into `~/Videos/MedalImport` to
your Medal library, then deletes it from that folder (Medal keeps its own copy in `~/Videos/Medal/Imports`; that can be
turned off in the plugin's settings). It does not look in subfolders.

A clip named like `Fortnite - 2026-12-03 21-45-04.mp4` goes under that game, at that time, so you don't have to pick the
game before uploading. If Medal finds no game of that name, the clip goes under Imported. Medal's own names,
`MedalTV<Game><YYYYMMDDhhmmss>-x.mp4`, work too.

### gpu-screen-recorder's own app

If you run [gpu-screen-recorder](https://git.dec05eba.com/gpu-screen-recorder/about/)'s app (gpu-screen-recorder-ui)
with replay on while Medal records, you record twice; turn one of them off.

To import its replays, open the replay settings, switch to **Advanced view** (the General section only shows there) and
set:

- **Directory to save replays**: `~/Videos/MedalImport`
- **Organize videos into folders**: **No**. The default, "Yes, but only for videos of games", saves game replays in a
  subfolder named after the game, which the plugin does not see.
- **Name the video file after the captured application**: **Yes** (the default). This puts the game in the name.
