#!/usr/bin/env bash
set -euo pipefail
node src/cli.js serve &
server=$!
work=$(mktemp -d ./fc-smoke-XXXXXX)
trap 'kill "$server" 2>/dev/null || true; rm -rf "$work"' EXIT
origin=http://127.0.0.1:4173
curl -fsS --retry 8 --retry-connrefused "$origin" >/dev/null
cli() { node src/cli.js "$@"; }
assert_failure() {
  local rc=0
  "$@" || rc=$?
  test "$rc" = 1
}
assert_failure cli run scenarios/race-broken.json "$origin" > "$work/result.json"
dir=$(node -p "require('./$work/result.json').dir")
test -s "$dir/screen.png"
assert_failure cli replay "$dir"
cli export scenarios/race-fixed.json "$work/fixed.spec.mjs"
npx playwright test "$work/fixed.spec.mjs" --reporter=list
cli export scenarios/race-fixed.json "$work/standalone.spec.mjs" --standalone
npx playwright test "$work/standalone.spec.mjs" --reporter=list
