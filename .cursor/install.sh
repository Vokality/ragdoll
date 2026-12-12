#!/usr/bin/env bash
# Idempotent bootstrap for the Ragdoll monorepo in a Cloud Agent VM.
# Installs the pinned Bun toolchain if it is missing or out of date, then refreshes
# dependencies and builds every workspace so libraries and apps are ready.
set -euo pipefail

BUN_VERSION="1.4.5"
export BUN_INSTALL="$HOME/.bun"
export PATH="$BUN_INSTALL/bin:$PATH"

if ! command -v bun >/dev/null 2>&1 || [ "$(bun --version)" != "$BUN_VERSION" ]; then
  curl -fsSL https://bun.sh/install | bash -s "bun-v${BUN_VERSION}"
  hash -r
fi

if [ "$(bun --version)" != "$BUN_VERSION" ]; then
  echo "Expected Bun $BUN_VERSION after installation" >&2
  exit 1
fi

bun --version
bun install --frozen-lockfile
bun run build
