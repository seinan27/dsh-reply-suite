#!/bin/sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
DSH_BIN=${1:-}
if [ -z "$DSH_BIN" ]; then
  for candidate in "$HOME/.local/bin/dsh" "/usr/local/bin/dsh" "/opt/DeepSeek Harness/resources/runtime/cli/bin/dsh"; do
    if [ -x "$candidate" ]; then DSH_BIN=$candidate; break; fi
  done
fi
if [ -z "$DSH_BIN" ] || [ ! -x "$DSH_BIN" ]; then
  printf '%s\n' "Pass the dsh CLI path as the first argument, e.g. ./install.sh /path/to/dsh"
  printf '%s\n' "Or add this folder from the app: Plugins -> Add plugin."
  exit 1
fi
"$DSH_BIN" plugin --profile desktop add "link:$HERE"
printf '%s\n' "Installed. Reload the app (or restart it), then enable the bundle under Plugins."
