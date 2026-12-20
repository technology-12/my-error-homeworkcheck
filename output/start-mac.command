#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Install Node.js 20 or later from https://nodejs.org/ and open this file again.'
  exit 1
fi
exec node server.js --open "$@"
