#!/bin/sh
# The repository's gate, run before every pull request: formatted, built and typechecked. The specs
# run once before each release to npm, with pnpm test.
set -eu
cd "$(dirname "$0")/.."

pnpm format:check
pnpm build
pnpm typecheck
echo "Gates: GREEN"
