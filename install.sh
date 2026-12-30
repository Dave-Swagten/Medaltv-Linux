#!/usr/bin/env bash
# Installs or updates Medal on Linux.
#
# Medal's desktop app is Electron; this downloads Medal's official Windows release from Medal's own
# update feed, puts its app code on Linux Electron of the same version, swaps the few Windows-only
# parts for Linux ones and, if available, adds MedalMod. Nothing of Medal's is stored in this repo.
#
#   ./install.sh               install, or update when Medal or MedalMod has a new release
#   ./install.sh --update      what the launcher runs on every start: same, but quiet when up to date; the
#                              launcher's copy also updates itself to medaltv-linux's latest release
#   ./install.sh --rollback    back to the Medal version before this one, which is kept (medaltv --rollback)
#   ./install.sh --no-medalmod install without MedalMod
#   ./install.sh --uninstall   remove the app, launcher and menu entry (keeps your Medal data and clips)
#
# Installed by a package (the AUR's medaltv-linux), this script sits in /usr/share/medaltv-linux next to a PACKAGED
# file: the package then provides the launcher (/usr/bin/medaltv) and menu entry and updates medaltv-linux itself, and
# this script only builds Medal for each user, in ~/.local/share/medaltv-linux.
#
# Medal's newest version is only installed once it passed our checks: a GitHub Actions job (medal-update.yml) tries
# each one and puts it in approved.json. Create ~/.local/share/medaltv-linux/no-medal-hold to always get the newest.
set -euo pipefail

FEED=https://cdn.medal.tv/production/electron
MEDALMOD_REPO=${MEDALMOD_REPO:-Dave-Swagten/MedalMod}
REPO=${MEDALTV_REPO:-Dave-Swagten/Medaltv-Linux}
APPROVED=https://raw.githubusercontent.com/$REPO/medal-approved/approved.json
# the Linux parts, which the launcher's copy of this installer keeps (and updates)
FILES="install.sh medalpkg.py loader.js recorder.js portal.js logs.py session-recording.js overlay.js overlay-input.js overlay-plugin.c overlay-plugin-x86_64.so"
MEDALMOD_ASSET=medalmod-dist.zip

DATA=${XDG_DATA_HOME:-$HOME/.local/share}/medaltv-linux
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/medaltv-linux
BIN=$HOME/.local/bin
# Medal (Chromium) runs in a systemd scope named app-medal-<pid>, so the desktop's portals know it as "medal"; its
# GlobalShortcuts portal (Medal's clip hotkeys on Wayland) only answers when medal.desktop exists
DESKTOP=${XDG_DATA_HOME:-$HOME/.local/share}/applications/medal.desktop
OLD_DESKTOP=$(dirname "$DESKTOP")/medaltv.desktop
# Medal's icon, for a package's menu entry (Icon=medal); Medal's own file, so it's taken from Medal's app per user
ICON=${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps/medal.png
AUTOSTART=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/medal.desktop
here=$(cd "$(dirname "$0")" && pwd)
packaged=0
[ -f "$here/PACKAGED" ] && packaged=1

update=0 medalmod=1 rollback=0
for arg in "$@"; do
    case $arg in
        --update) update=1 ;;
        --no-medalmod) medalmod=0 ;;
        --rollback) rollback=1 ;;
        --uninstall)
            # (and Medal's Automatic Startup entry, which would start a Medal that's gone)
            rm -rf "$DATA" "$CACHE" "$BIN/medaltv" "$DESKTOP" "$OLD_DESKTOP" "$AUTOSTART" "$ICON"
            echo "Removed medaltv-linux. Your Medal data (~/.config/Medal) and clips are untouched."
            [ "$packaged" = 0 ] || echo "Medal is rebuilt the next time you run medaltv; remove the medaltv-linux package to remove the rest."
            exit 0 ;;
        *) echo "Unknown option $arg (see the top of $0)" >&2; exit 2 ;;
    esac
done
[ -f "$DATA/no-medalmod" ] && medalmod=0

# --- back to the Medal version before this one ---
# The Medal version of a build (app, or app.old: the one before). Builds from before the hold have no note of it
# themselves; for the current one it's in $DATA/installed
build_version() {
    if [ ! -x "$DATA/$1/medal" ]; then return 0
    elif [ -f "$DATA/$1/installed" ]; then cut -d' ' -f1 "$DATA/$1/installed"
    elif [ "$1" = app ] && [ -f "$DATA/installed" ]; then cut -d' ' -f1 "$DATA/installed"; fi
}
older() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -1)" = "$1" ]; }
if [ "$rollback" = 1 ]; then
    if pgrep -f "$DATA/app/medal" >/dev/null; then echo "Medal is running; close it first, then try again." >&2; exit 1; fi
    now=$(build_version app) before=$(build_version app.old)
    if [ -z "$now" ] || [ -z "$before" ] || ! older "$before" "$now"; then
        echo "There's no earlier Medal version to go back to." >&2
        exit 1
    fi
    echo "$now" > "$DATA/skip-medal"
    rm -rf "$DATA/app.undone"
    mv "$DATA/app" "$DATA/app.undone"
    mv "$DATA/app.old" "$DATA/app"
    cp "$DATA/app/installed" "$DATA/installed"
    rm -rf "$DATA/app.undone"
    echo "Back on Medal $before. It stays on it until there's a version newer than $now."
    echo "If something is missing in Medal, $now may have changed its local data: to get $now again, delete $DATA/skip-medal and start Medal."
    exit 0
fi

log() { [ "$update" = 1 ] || echo "$@"; }
need() { command -v "$1" >/dev/null || { echo "medaltv-linux needs $1; install it with your package manager (package: $2)" >&2; exit 1; }; }
need curl curl
need unzip unzip
need python3 python3
need sha256sum coreutils

# --- medaltv-linux itself ---
# Its version: VERSION (written below), or else git's (a clone), or else a GitHub source download's folder name
# (Medaltv-Linux-0.2.0); empty if none of those
version_of() {
    if [ -f "$1/VERSION" ]; then cat "$1/VERSION"
    elif [ -e "$1/.git" ] && git -C "$1" describe --tags --dirty 2>/dev/null; then :
    else basename "$1" | sed -nE 's/^.*-([0-9]+\.[0-9]+\.[0-9]+)$/v\1/p'
    fi
}
# Whether release $1 (v1.2.3) is newer than version $2: a release, or git's v1.2.3-4-gabc (newer than v1.2.3)
newer_release() {
    local base
    base=$(sed -nE 's/^(v?[0-9]+\.[0-9]+\.[0-9]+).*$/\1/p' <<<"$2")
    [ -n "$base" ] || return 0
    [ "${1#v}" != "${base#v}" ] && [ "$(printf '%s\n%s\n' "${base#v}" "${1#v}" | sort -V | tail -1)" = "${1#v}" ]
}
# The tag of a GitHub repo's newest release, from github.com's redirect to it: GitHub's API allows 60 lookups an hour
# without an account, which Medal starting now and then (each start looks) used up
latest_tag() {
    curl -fsSIL --max-time 15 -o /dev/null -w '%{url_effective}' "https://github.com/$1/releases/latest" 2>/dev/null \
        | sed -nE 's#.*/releases/tag/([^/?]+)$#\1#p'
}
# The launcher's copy follows this repo's releases: when there's a newer one, it replaces itself with it and starts
# again (which then rebuilds Medal, as the Linux parts changed). A copy run from a clone is left to git.
self_update() {
    local latest tgz src new
    latest=$(latest_tag "$REPO") || return 0
    [[ $latest =~ ^v?[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 0
    newer_release "$latest" "$(version_of "$here")" || return 0
    echo "Updating medaltv-linux to $latest"
    mkdir -p "$CACHE"
    tgz=$CACHE/medaltv-linux-$latest.tar.gz src=$CACHE/medaltv-linux-src new=$DATA/installer.new
    # the release's own download and its checksum; until GitHub Actions has added them, the update waits
    local sums sha
    sums=$(curl -fsSL --max-time 15 "https://github.com/$REPO/releases/download/$latest/SHA256SUMS" 2>/dev/null) \
        || { echo "medaltv-linux $latest isn't ready yet; updating next time" >&2; return 0; }
    sha=$(sed -nE "s/^([0-9a-f]{64})  medaltv-linux-$latest\.tar\.gz$/\1/p" <<<"$sums")
    download "https://github.com/$REPO/releases/download/$latest/medaltv-linux-$latest.tar.gz" "$tgz" || return 0
    checksum_ok "$tgz" "$sha" || { rm -f "$tgz"; echo "medaltv-linux $latest failed its checksum; not updating" >&2; return 0; }
    rm -rf "$src" "$new"
    mkdir -p "$src" "$new"
    tar -xzf "$tgz" -C "$src" --strip-components=1 || { rm -rf "$src" "$new" "$tgz"; echo "medaltv-linux $latest's download is broken" >&2; return 0; }
    for f in $FILES; do
        [ -f "$src/$f" ] || { rm -rf "$src" "$new"; echo "medaltv-linux $latest has no $f" >&2; return 0; }
        cp "$src/$f" "$new/"
    done
    echo "$latest" > "$new/VERSION"
    chmod +x "$new/install.sh"
    rm -rf "$src" "$DATA/installer.old"
    mv "$DATA/installer" "$DATA/installer.old"
    mv "$new" "$DATA/installer"
    rm -rf "$DATA/installer.old"
    for old in "$CACHE"/medaltv-linux-*.tar.gz; do [ "$old" = "$tgz" ] || rm -f "$old"; done
    exec "$DATA/installer/install.sh" "$@"
}

download() { # url dest: kept in the cache; an interrupted download stays .part and is never used
    [ -f "$2" ] && return
    curl -fL --progress-bar -o "$2.part" "$1"
    mv "$2.part" "$2"
}
# Every download is checked against the checksum its publisher gives: Medal's update feed, Electron's SHASUMS256.txt,
# npm's integrity, and this repo's and MedalMod's SHA256SUMS (made by GitHub Actions for each release)
checksum_ok() { # file sha256
    [ -n "$2" ] && [ "$(sha256sum "$1" | cut -d' ' -f1)" = "$2" ]
}
verify() { # file sha256 what: stops the install, and drops the file, when it doesn't match
    checksum_ok "$1" "$2" && return
    rm -f "$1"
    echo "$3 failed its checksum; run again to re-download" >&2
    exit 1
}

if [ "$here" = "$DATA/installer" ] && [ ! -f "$DATA/no-self-update" ]; then self_update "$@"; fi

# a version from before one of these files existed only took along the files it knew when it updated itself to this one;
# the others are in the release it downloaded and checked
for f in $FILES; do
    [ ! -f "$here/$f" ] || continue
    ver=$(version_of "$here")
    if tar -xzOf "$CACHE/medaltv-linux-$ver.tar.gz" "medaltv-linux-$ver/$f" > "$here/$f.new" 2>/dev/null; then
        mv "$here/$f.new" "$here/$f"
    else
        rm -f "$here/$f.new"
        [ "$here" != "$DATA/installer" ] || echo v0.0.0 > "$here/VERSION" # so the next start downloads the release again
        echo "medaltv-linux's $f is missing" >&2
        exit 1
    fi
done

# shortcut: one Medal running at a time; an update would swap its files while it runs
if pgrep -f "$DATA/app/medal" >/dev/null; then
    log "Medal is running; close it to update."
    exit 0
fi

# --- gpu-screen-recorder, which Medal's recorder runs on Linux (recorder.js) ---
GSR_FLATPAK=com.dec05eba.gpu_screen_recorder
# (its Flatpak has to be system-wide: it runs its KMS server from /var/lib/flatpak, so a --user one can't record a monitor)
has_gsr() { command -v gpu-screen-recorder >/dev/null || { command -v flatpak >/dev/null && flatpak info --system "$GSR_FLATPAK" >/dev/null 2>&1; }; }
install_gsr() {
    local how
    if command -v pacman >/dev/null; then how="sudo pacman -S --needed gpu-screen-recorder"
    elif command -v apt-get >/dev/null && apt-cache show gpu-screen-recorder >/dev/null 2>&1; then how="sudo apt-get install -y gpu-screen-recorder"
    elif command -v flatpak >/dev/null; then how="flatpak install --system -y https://dl.flathub.org/repo/appstream/$GSR_FLATPAK.flatpakref"
    else
        # few distros have it as a package; elsewhere it takes Flatpak first
        how="install flatpak with your package manager"
        if command -v apt-get >/dev/null; then how="sudo apt install flatpak"
        elif command -v dnf >/dev/null; then how="sudo dnf install flatpak"
        elif command -v zypper >/dev/null; then how="sudo zypper install flatpak"; fi
        echo "Medal records clips with gpu-screen-recorder, which isn't installed. Install it from Flathub:" >&2
        echo "    1. $how" >&2
        echo "    2. flatpak install --system https://dl.flathub.org/repo/appstream/$GSR_FLATPAK.flatpakref" >&2
        echo "Then start Medal again; it can't record until then." >&2
        return
    fi
    echo "Medal records clips with gpu-screen-recorder, which isn't installed (or only for you, not system-wide). Install it with:"
    echo "    $how"
    if [ -t 0 ]; then
        read -rp "Install it now? [Y/n] " answer
        case $answer in [nN]*) echo "Skipped; Medal won't record until it's installed." ;; *) $how ;; esac
    fi
}
# (the AppImage asks itself, with a dialog)
if [ "$update" = 0 ] && [ -z "${MEDALTV_GSR_ASKED:-}" ] && ! has_gsr; then install_gsr; fi

# --- input permission for the recording overlay (Linux Recording > Input overlay) ---
# Reads /dev/input/event* in Medal's main process; by default those are root:input 0660. Prefer a udev uaccess rule
# (the active desktop user gets access), falling back to the input group. Never prompts under --update.
input_has_devices() { compgen -G "/dev/input/event*" >/dev/null 2>&1; }
input_readable() {
    local f node name
    for f in /dev/input/event*; do
        [ -e "$f" ] || continue
        [ -r "$f" ] || continue
        node=$(basename "$f")
        name=$(cat "/sys/class/input/$node/device/name" 2>/dev/null || true)
        case $(printf '%s' "$name" | tr '[:upper:]' '[:lower:]') in
            *keyboard*|*kbd*|*mouse*|*controller*|*dualsense*|*dualshock*|*gamepad*|*joystick*|*xbox*) return 0 ;;
        esac
    done
    return 1
}
input_os() {
    local id="" like=""
    if [ -r /etc/os-release ]; then
        id=$(sed -nE 's/^ID="?([^"]*)"?.*/\1/p' /etc/os-release | head -n1 | tr '[:upper:]' '[:lower:]')
        like=$(sed -nE 's/^ID_LIKE="?([^"]*)"?.*/\1/p' /etc/os-release | head -n1 | tr '[:upper:]' '[:lower:]')
    fi
    case " $id $like " in
        *" nixos "*) echo nixos ;;
        *" steamos "*) echo steamos ;;
        *) echo linux ;;
    esac
}
setup_input_permission() {
    input_has_devices || return 0
    input_readable && return 0
    local rule='SUBSYSTEM=="input", KERNEL=="event*", TAG+="uaccess"'
    local file=/etc/udev/rules.d/60-medaltv-input.rules
    local os
    os=$(input_os)
    if [ "$os" = nixos ]; then
        echo "Medal's recording overlay needs permission to read keyboard, mouse and controller input (/dev/input/event*)."
        echo "On NixOS, add this to configuration.nix:"
        echo "  services.udev.extraRules = ''"
        echo "    $rule"
        echo "  '';"
        echo "(or add your user to the \"input\" group there), then run nixos-rebuild switch and log out and back in."
        return 0
    fi
    if [ "$os" = steamos ]; then
        echo "Medal's recording overlay needs permission to read keyboard, mouse and controller input (/dev/input/event*)."
        echo "On SteamOS the system partition is read-only and updates reset udev rules. Add your user to the input group from a terminal:"
        echo "  sudo usermod -aG input \"$USER\""
        echo "Then log out and back in (or reboot)."
        return 0
    fi
    local answer="" sudo_cmd=""
    if [ -t 0 ] && [ -t 1 ]; then
        echo "Medal's recording overlay needs permission to read keyboard, mouse and controller input (/dev/input/event*)."
        echo "It can install a udev rule (recommended), or add you to the input group, so Medal can read them."
        read -rp "Allow Medal to read input devices now? [Y/n] " answer || answer="n"
    else
        answer="n"
    fi
    case $answer in
        [nN]*|"") ;;
        *)
            if [ "$(id -u)" != 0 ]; then
                if command -v sudo >/dev/null; then sudo_cmd="sudo"; fi
            fi
            if [ "$(id -u)" = 0 ] || [ -n "$sudo_cmd" ]; then
                if printf '%s\n%s\n' "# Medal input overlay: let the active desktop user read input devices" "$rule" | $sudo_cmd tee "$file" >/dev/null 2>&1; then
                    $sudo_cmd udevadm control --reload-rules >/dev/null 2>&1 || true
                    $sudo_cmd udevadm trigger --subsystem-match=input >/dev/null 2>&1 || true
                    echo "Installed $file for Medal's recording overlay."
                    return 0
                fi
                # fallback when the udev rule couldn't be installed
                if command -v usermod >/dev/null && $sudo_cmd usermod -aG input "$USER" >/dev/null 2>&1; then
                    echo "Added $USER to the input group for Medal's recording overlay. Log out and back in (or reboot)."
                    return 0
                fi
            fi
            echo "Couldn't set up input permission automatically."
            ;;
    esac
    echo "Medal's recording overlay can't read keyboard, mouse or controller input yet. Allow it with this udev rule (recommended):"
    echo "    echo '$rule' | sudo tee $file"
    echo "    sudo udevadm control --reload-rules && sudo udevadm trigger --subsystem-match=input"
    echo "Or add your user to the input group (sudo usermod -aG input \"$USER\") and log out and back in."
}
if [ "$update" = 0 ] && [ -z "${MEDALTV_INPUT_ASKED:-}" ]; then setup_input_permission; fi

# --- what is the newest release? ---
mkdir -p "$DATA" "$CACHE"
# --- Medal's clip sound: Windows' recorder plays it, so it comes with that recorder, not with Medal. recorder.js plays
# it; only its file is read from the recorder's zip (about 3 MB), once ---
if [ ! -s "$DATA/clip-sound.wav" ]; then
    mkdir -p "$DATA"
    python3 "$here/medalpkg.py" clipsound "$DATA/clip-sound.wav" 2>/dev/null \
        || echo "Could not get Medal's clip sound; clips play Medal's \"Pop\" for now (run install.sh again to retry)" >&2
fi

feed=$(curl -fsSL "$FEED/releases.production.json") \
    || { echo "Can't reach Medal's servers (cdn.medal.tv). Check your internet connection and try again." >&2; exit 1; }
read -r newest _ < <(python3 "$here/medalpkg.py" newest <<<"$feed")
# the version that passed our checks, or the one installed when that can't be looked up
curl -fsSL --max-time 15 -o "$CACHE/approved.json" "$APPROVED" 2>/dev/null || rm -f "$CACHE/approved.json"
hold=hold
[ ! -f "$DATA/no-medal-hold" ] || hold=newest
have=$(build_version app)
skip=$(cat "$DATA/skip-medal" 2>/dev/null || true)
read -r medal_ver medal_file medal_sha < <(python3 "$here/medalpkg.py" pick "$CACHE/approved.json" "$have" "$skip" "$hold" <<<"$feed")
if [ "$medal_ver" = keep ]; then
    # Medal's feed doesn't have the installed version anymore; its package is still in the cache
    medal_ver=$have medal_file="" medal_sha=""
    [ ! -f "$DATA/app/package" ] || read -r _ medal_file medal_sha < "$DATA/app/package"
fi
if older "$medal_ver" "$newest" && [ "$newest" != "$skip" ]; then
    echo "Medal $newest is out; staying on $medal_ver until it's checked"
fi

mm_tag=""
if [ "$medalmod" = 1 ]; then
    mm_tag=$(latest_tag "$MEDALMOD_REPO" || true)
    # GitHub out of reach: the MedalMod installed already, rather than a Medal rebuilt (for a Medal update) without it
    [ -n "$mm_tag" ] || mm_tag=$(sed -nE 's/.* medalmod=([^ ]+).*/\1/p' "$DATA/installed" 2>/dev/null | grep -vx none || true)
    [ -n "$mm_tag" ] || echo "Could not reach MedalMod's releases; continuing without MedalMod" >&2
fi

# the Linux parts (this script, loader.js, recorder.js, portal.js) count too, so a new copy of this repo rebuilds
linux_ver=$(cd "$here" && cat $FILES | sha256sum | cut -c1-12)
# (and switching between an install by hand and a package rebuilds once, which moves the launcher over)
want="$medal_ver medalmod=${mm_tag:-none} linux=$linux_ver"
[ "$packaged" = 0 ] || want="$want packaged"
if [ -x "$DATA/app/medal" ] && [ "$(cat "$DATA/installed" 2>/dev/null)" = "$want" ]; then
    log "Up to date: Medal $medal_ver, MedalMod ${mm_tag:-none}"
    exit 0
fi
if [ -z "$medal_file" ] || { ! grep -qF "\"$medal_file\"" <<<"$feed" && [ ! -f "$CACHE/$medal_file" ]; }; then
    echo "Medal $medal_ver can't be downloaded anymore, so it stays as it is until the next version" >&2
    exit 0
fi
echo "Installing Medal $medal_ver, MedalMod ${mm_tag:-none}"

# --- Medal's own package (a zip) ---
pkg=$CACHE/$medal_file
download "$FEED/$medal_file" "$pkg"
verify "$pkg" "$medal_sha" "Medal's package"
for old in "$CACHE"/Medal-*-full.nupkg; do [ "$old" = "$pkg" ] || rm -f "$old"; done

electron_ver=$(python3 "$here/medalpkg.py" electron "$pkg")

electron_zip=$CACHE/electron-v$electron_ver-linux-x64.zip
electron_url=https://github.com/electron/electron/releases/download/v$electron_ver
download "$electron_url/electron-v$electron_ver-linux-x64.zip" "$electron_zip"
verify "$electron_zip" "$(curl -fsSL "$electron_url/SHASUMS256.txt" | sed -nE "s/^([0-9a-f]{64}) \*electron-v$electron_ver-linux-x64\.zip$/\1/p")" "Electron $electron_ver"

# --- build the new app next to the old one, then swap ---
new=$DATA/app.new
rm -rf "$new" "$CACHE/extract"
mkdir -p "$new" "$CACHE/extract"
unzip -q "$electron_zip" -d "$new"
mv "$new/electron" "$new/medal"
rm -f "$new/resources/default_app.asar"

python3 "$here/medalpkg.py" resources "$pkg" "$CACHE/extract"
res=$CACHE/extract
# Medal's code goes in _app.asar; Electron starts resources/app (our loader), which hands over to it
mv "$res/app.asar" "$new/resources/_app.asar"
mv "$res/app.asar.unpacked" "$new/resources/_app.asar.unpacked"
rm -rf "$CACHE/extract"
mkdir -p "$new/resources/app"
cp "$here/loader.js" "$new/resources/app/index.js"
cp "$here/recorder.js" "$new/resources/app/recorder.js"
cp "$here/portal.js" "$new/resources/app/portal.js"
cp "$here/overlay.js" "$new/resources/app/overlay.js"
cp "$here/overlay-input.js" "$new/resources/app/overlay-input.js"
cp "$here/session-recording.js" "$new/resources/app/session-recording.js"
echo '{"name":"Medal","productName":"Medal","main":"index.js"}' > "$new/resources/app/package.json"
# gpu-screen-recorder plugin for the recording overlay: build from source with cc, else take the shipped x86_64 build
plugin_out=$new/resources/app/overlay-plugin.so
if command -v cc >/dev/null && cc -shared -fPIC -O2 "$here/overlay-plugin.c" -o "$plugin_out" -ldl 2>/dev/null; then
    :
elif [ -f "$here/overlay-plugin-x86_64.so" ]; then
    rm -f "$plugin_out"
    cp "$here/overlay-plugin-x86_64.so" "$plugin_out"
else
    rm -f "$plugin_out"
    echo "WARNING: couldn't build Medal's overlay plugin (no cc and no prebuilt); the recording overlay won't be available" >&2
fi

# Medal's sqlite driver is better-sqlite3 (N-API, not tied to an Electron version). Medal looks in the
# asar first, then in resources/medal-core/lib, a plain folder, where the Linux build goes.
unpacked=$new/resources/_app.asar.unpacked
sqlite_ver=$(basename "$unpacked"/lib/binding/napi-*-win32-x64 | sed -E 's/^napi-(.+)-win32-x64$/\1/')
sqlite_tgz=$CACHE/better-sqlite3-$sqlite_ver.tgz
download "https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-$sqlite_ver.tgz" "$sqlite_tgz"
sqlite_integrity=$(curl -fsSL "https://registry.npmjs.org/better-sqlite3/$sqlite_ver" | python3 -c 'import json,sys; print(json.load(sys.stdin)["dist"]["integrity"])')
if [ "$(python3 "$here/medalpkg.py" integrity "$sqlite_tgz")" != "$sqlite_integrity" ]; then
    rm -f "$sqlite_tgz"
    echo "better-sqlite3 $sqlite_ver failed its checksum; run again to re-download" >&2
    exit 1
fi
core=$new/resources/medal-core/lib
mkdir -p "$core/binding/napi-$sqlite_ver-linux-x64"
tar -xzOf "$sqlite_tgz" package/prebuilds/linux-x64.node > "$core/binding/napi-$sqlite_ver-linux-x64/better_sqlite3.node"
if command -v sqlite3 >/dev/null; then ln -s "$(command -v sqlite3)" "$core/sqlite3.exe"; fi
rm -rf "$unpacked"/lib/binding/*-win32-* "$unpacked/lib/sqlite3.exe"

if [ -n "$mm_tag" ]; then
    mm_zip=$CACHE/medalmod-$mm_tag.zip
    mm_url=https://github.com/$MEDALMOD_REPO/releases/download/$mm_tag
    download "$mm_url/$MEDALMOD_ASSET" "$mm_zip"
    verify "$mm_zip" "$(curl -fsSL "$mm_url/SHA256SUMS" | sed -nE "s/^([0-9a-f]{64}) [ *]$MEDALMOD_ASSET$/\1/p")" "MedalMod $mm_tag"
    unzip -q "$mm_zip" -d "$new/resources/medalmod"
    [ -f "$new/resources/medalmod/main.js" ] || { echo "$MEDALMOD_ASSET has no main.js" >&2; exit 1; }
fi

# the build knows what it is, also once it's app.old
echo "$medal_ver $medal_file $medal_sha" > "$new/package"
echo "$want" > "$new/installed"
# the build before stays as app.old, for --rollback, if it has an older Medal (not when a blocked one is replaced)
if [ -n "$have" ] && older "$have" "$medal_ver"; then
    [ -f "$DATA/app/installed" ] || cp "$DATA/installed" "$DATA/app/installed"
    rm -rf "$DATA/app.old"
    mv "$DATA/app" "$DATA/app.old"
else
    rm -rf "$DATA/app.undone"
    [ ! -d "$DATA/app" ] || mv "$DATA/app" "$DATA/app.undone"
fi
mv "$new" "$DATA/app"
rm -rf "$DATA/app.undone"
before=$(build_version app.old)
if [ -z "$before" ] || ! older "$before" "$medal_ver"; then rm -rf "$DATA/app.old"; fi
[ "$medal_ver" = "$have" ] || rm -f "$DATA/skip-medal"

cp "$DATA/app/resources/_app.asar.unpacked/src/assets/icon/MedalApp.png" "$DATA/medal.png"

if [ "$packaged" = 1 ]; then
    # the package has the launcher and menu entry; a launcher, menu entry and installer copy from an install by hand
    # before it would come first and keep updating from GitHub, so they go (Automatic Startup moves to the package's)
    if grep -qs "$DATA/installer/install.sh" "$BIN/medaltv"; then rm -f "$BIN/medaltv"; fi
    if grep -qs "^Exec=$BIN/medaltv" "$DESKTOP"; then rm -f "$DESKTOP"; fi
    rm -f "$OLD_DESKTOP"
    rm -rf "$DATA/installer"
    if [ -f "$AUTOSTART" ]; then sed -i "s|^Exec=$BIN/medaltv|Exec=/usr/bin/medaltv|; s|^Icon=.*|Icon=medal|" "$AUTOSTART"; fi
    mkdir -p "$(dirname "$ICON")"
    cp "$DATA/medal.png" "$ICON"
    [ "$medalmod" = 1 ] || touch "$DATA/no-medalmod"
    echo "$want" > "$DATA/installed"
    command -v ffprobe >/dev/null || echo "WARNING: install ffmpeg; Medal needs it to import, trim and render clips" >&2
    log "Done."
    exit 0
fi

# --- launcher, menu entry, and a copy of this installer for updates ---
mkdir -p "$DATA/installer" "$BIN" "$(dirname "$DESKTOP")"
if [ "$here" != "$DATA/installer" ]; then
    (cd "$here" && cp $FILES "$DATA/installer/")
    version_of "$here" > "$DATA/installer/VERSION"
fi
chmod +x "$DATA/installer/install.sh"

# (put in place whole: the launcher that's running this is the file being replaced)
cat > "$BIN/medaltv.new" <<EOF
#!/usr/bin/env bash
# Starts Medal; checks for a new release of Medal, MedalMod or medaltv-linux first
# (with the Python the AppImage brought, if it set Medal up)
[ -x "$DATA/python/bin/python3" ] && export PATH="$DATA/python/bin:\$PATH"
# medaltv --logs: one file to share when you ask for help (Medal's Share logs button makes the same one)
if [ "\${1:-}" = --logs ]; then shift; exec python3 "$DATA/installer/logs.py" "\$@"; fi
# medaltv --rollback: back to the Medal version before this one
if [ "\${1:-}" = --rollback ]; then exec "$DATA/installer/install.sh" --rollback; fi
# what this run prints is kept for it, the last 5 runs (not when Medal is running already: this only opens its window)
if ! pgrep -f "^$DATA/app/medal( |\$)" >/dev/null 2>&1; then
    log="$DATA/logs/\$(date +%Y%m%d-%H%M%S)-\$\$.log"
    if mkdir -p "$DATA/logs" && (umask 077; : > "\$log"); then
        ls -1r "$DATA/logs" | tail -n +6 | while read -r old; do rm -f "$DATA/logs/\$old"; done
        export MEDALTV_LOG="\$log"
        exec > >(trap '' HUP; exec tee -ia "\$log") 2>&1
    fi
fi
"$DATA/installer/install.sh" --update || echo "medaltv: update failed, starting the installed version" >&2
# Medal restarts itself through this launcher (loader.js), so a restart updates too
export MEDALTV_LAUNCHER="$BIN/medaltv"
echo "[medal-linux] Starting Medal"
# shortcut: no Chromium sandbox, which needs a root-owned setuid chrome-sandbox; fine for a trusted app,
# set it up by hand (chown root + chmod 4755 on $DATA/app/chrome-sandbox) to drop the flag
exec "$DATA/app/medal" --no-sandbox "\$@"
EOF
chmod +x "$BIN/medaltv.new"
mv "$BIN/medaltv.new" "$BIN/medaltv"

rm -f "$OLD_DESKTOP"
cat > "$DESKTOP" <<EOF
[Desktop Entry]
Name=Medal
Comment=Clip, edit and share game clips
Exec=$BIN/medaltv %U
Icon=$DATA/medal.png
Type=Application
Categories=Game;AudioVideo;
StartupWMClass=Medal
EOF

[ "$medalmod" = 1 ] || touch "$DATA/no-medalmod"
echo "$want" > "$DATA/installed"
command -v ffprobe >/dev/null || echo "WARNING: install ffmpeg; Medal needs it to import, trim and render clips" >&2
echo "Done. Start Medal from your app menu or with: medaltv"
case ":$PATH:" in *":$BIN:"*) ;; *) echo "($BIN is not on your PATH; add it, or run $BIN/medaltv)" ;; esac
