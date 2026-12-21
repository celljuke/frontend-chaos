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
mkdir "$work/suite"
cp scenarios/race-fixed.json "$work/suite/"
GITHUB_STEP_SUMMARY="$work/summary" cli suite "$work/suite" "$origin" --summary
grep -q 'race-fixed' "$work/summary"
npm pack --silent --pack-destination "$work"
(
 cd "$work"
 echo '{"name":"smoke-consumer","private":true}' > package.json
 npm install --ignore-scripts --no-fund --no-audit ./frontend-chaos-*.tgz
 ./node_modules/.bin/frontend-chaos init all
 test -s .claude/skills/chaos/SKILL.md
 ./node_modules/.bin/frontend-chaos run suite/race-fixed.json "$origin"
)
