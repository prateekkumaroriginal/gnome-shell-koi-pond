#!/bin/bash
# Install the packed extension into a headless test shell's data dir (used by scripts/headless-shell.sh).
set -e
D="$1/gnome-shell/extensions/koi-pond@prateekkumaroriginal.github.io"
rm -rf "$D"; mkdir -p "$D"
unzip -q dist/koi-pond@prateekkumaroriginal.github.io.shell-extension.zip -d "$D"
glib-compile-schemas "$D/schemas"
