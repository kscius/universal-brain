#!/bin/sh
set -eu

store="${OBJECT_STORE_PATH:-/var/lib/universal-brain/objects}"
mkdir -p "$store"

if [ "$(id -u)" = "0" ]; then
  chown -R node:node /var/lib/universal-brain
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi

exec "$@"
