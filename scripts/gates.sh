#!/bin/sh
# The repository's gate, run before every pull request: formatted, built and typechecked. The specs
# run in the test workflow, on each pull request and each push to main, with pnpm test.
set -eu
cd "$(dirname "$0")/.."

pnpm format:check
pnpm build
pnpm typecheck
echo "Gates: GREEN"
