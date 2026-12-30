# medaltv-linux for Fedora and openSUSE, built on the openSUSE Build Service (packaging/obs/publish.sh fills in the
# version). Like the AUR package it holds medaltv-linux's own scripts only: Medal is downloaded from Medal's servers
# and built per user the first time `medaltv` runs, and updated whenever Medal releases.
Name:           medaltv-linux
Version:        @VERSION@
Release:        0
Summary:        Runs the Medal desktop app (game clips) on Linux, recording with gpu-screen-recorder (unofficial)
License:        GPL-3.0-only
URL:            https://github.com/Dave-Swagten/Medaltv-Linux
Source0:        medaltv-linux-v%{version}.tar.gz
# Medal's Electron is x86_64 only; nothing is compiled
ExclusiveArch:  x86_64
%global debug_package %{nil}
Requires:       bash
Requires:       curl
Requires:       unzip
Requires:       python3
Requires:       zstd
Requires:       /usr/bin/ffmpeg
Requires:       /usr/bin/ffprobe
# what Medal's Electron needs (by library, as Fedora and openSUSE name the packages differently)
Requires:       libgtk-3.so.0()(64bit)
Requires:       libnss3.so()(64bit)
Requires:       libasound.so.2()(64bit)
Requires:       libgbm.so.1()(64bit)
Requires:       libcups.so.2()(64bit)
Requires:       libdrm.so.2()(64bit)
Requires:       libxkbcommon.so.0()(64bit)
Requires:       libatspi.so.0()(64bit)
# it records with gpu-screen-recorder; where the distro has none, install.sh points to its Flatpak
Recommends:     gpu-screen-recorder
Suggests:       sqlite
Suggests:       libnotify

%description
Medaltv-Linux runs Medal, the game clipping app, on Linux: Medal's own app code on Linux Electron, recording with
gpu-screen-recorder. Medal is downloaded from Medal's servers and set up for each user the first time they start it.
Not affiliated with Medal.

%prep
%setup -q -n medaltv-linux-v%{version}

%build

%install
install -Dm755 install.sh %{buildroot}%{_datadir}/medaltv-linux/install.sh
# (openSUSE refuses /usr/bin/env in a package's scripts)
sed -i '1s|^#!/usr/bin/env bash$|#!/bin/bash|' %{buildroot}%{_datadir}/medaltv-linux/install.sh
install -Dm644 -t %{buildroot}%{_datadir}/medaltv-linux medalpkg.py loader.js recorder.js portal.js logs.py session-recording.js overlay.js overlay-input.js overlay-plugin.c overlay-plugin-x86_64.so
echo "v%{version}" > %{buildroot}%{_datadir}/medaltv-linux/VERSION
# tells install.sh the package provides the launcher and menu entry and updates medaltv-linux itself
touch %{buildroot}%{_datadir}/medaltv-linux/PACKAGED
install -Dm755 packaging/aur/medaltv %{buildroot}%{_bindir}/medaltv
install -Dm644 packaging/aur/medal.desktop %{buildroot}%{_datadir}/applications/medal.desktop

%files
%license LICENSE
%{_datadir}/medaltv-linux
%{_bindir}/medaltv
%{_datadir}/applications/medal.desktop
