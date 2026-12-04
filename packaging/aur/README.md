# AUR package

`PKGBUILD`, `medaltv` (the launcher, `/usr/bin/medaltv`) and `medal.desktop` are what goes to the AUR's
`medaltv-linux` repo. The package holds only this repo's scripts; Medal is built per user on first start, and
`install.sh` sees the `PACKAGED` file next to it and leaves the launcher, menu entry and its own updates to the package.

For each release, after tagging `vX.Y.Z` on GitHub:

```sh
cd packaging/aur
sed -i "s/^pkgver=.*/pkgver=X.Y.Z/; s/^pkgrel=.*/pkgrel=1/" PKGBUILD
updpkgsums                      # fills sha256sums (pacman-contrib)
makepkg -f && makepkg --printsrcinfo > .SRCINFO
# copy PKGBUILD, .SRCINFO, medaltv, medal.desktop into your clone of ssh://aur@aur.archlinux.org/medaltv-linux.git,
# then commit and push there
```
