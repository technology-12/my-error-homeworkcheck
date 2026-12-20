#!/bin/sh
cd "$(dirname "$0")" || exit 1
for bin in "$(command -v node)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"; do
  if [ -x "$bin" ] && "$bin" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
    PATH="$(dirname "$bin"):$PATH"
    export PATH
    exec sh ./output/start-mac.command "$@"
  fi
done
echo '请安装 Node.js 20 或以上版本后重新打开。'
exit 1
