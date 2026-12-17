#!/bin/sh
set -eu
umask 077
exec python3 -I "$(CDPATH= cd -P -- "$(dirname -- "$0")" && pwd)/manager.py" snapshot-digest "$@"
