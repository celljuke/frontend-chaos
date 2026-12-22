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
assert_failure cli run skills/frontend-chaos/scenarios/race-broken.json "$origin" > "$work/result.json"
dir=$(node -p "require('./$work/result.json').dir")
test -s "$dir/screen.png"
assert_failure cli replay "$dir"
cli export skills/frontend-chaos/scenarios/race-fixed.json "$work/fixed.spec.mjs"
pnpm exec playwright test "$work/fixed.spec.mjs" --reporter=list
cli export skills/frontend-chaos/scenarios/race-fixed.json "$work/standalone.spec.mjs" --standalone
pnpm exec playwright test "$work/standalone.spec.mjs" --reporter=list
test "$(wc -l < "$work/standalone.spec.mjs")" -lt 60
cli export skills/frontend-chaos/scenarios/race-broken.json "$work/broken.spec.mjs" --standalone
assert_failure pnpm exec playwright test "$work/broken.spec.mjs" --reporter=list > "$work/broken.log" 2>&1
grep -q Paris "$work/broken.log"
grep -q London "$work/broken.log"
cli export skills/frontend-chaos/examples/mobile-labels.json "$work/layout.spec.mjs" --standalone
pnpm exec playwright test "$work/layout.spec.mjs" --reporter=list
mkdir "$work/suite"
cp skills/frontend-chaos/scenarios/race-fixed.json "$work/suite/"
GITHUB_STEP_SUMMARY="$work/summary" cli suite "$work/suite" "$origin" --summary
grep -q 'race-fixed' "$work/summary"
npm pack --ignore-scripts --silent --pack-destination "$work"
(
 cd "$work"
 echo '{"name":"smoke-consumer","private":true}' > package.json
 npm install --ignore-scripts --no-fund --no-audit ./frontend-chaos-*.tgz
 npx --no-install frontend-chaos init --yes --agent=all --origin="$origin"
 npx --no-install frontend-chaos doctor --offline --json > doctor.json
 node -e 'const r=require("./doctor.json"); if(r.checks.filter(c=>c.status==="ok" && c.label.endsWith(" MCP")).length!==3)process.exit(1)'
 npx --no-install frontend-chaos update --dry-run
 npx --no-install frontend-chaos update
 test -s .mcp.json && test -s .cursor/mcp.json && test -s .codex/config.toml
 npx --no-install frontend-chaos check chaos/mobile-layout.json
 npx --no-install frontend-chaos check chaos/long-labels.json
 ./node_modules/.bin/frontend-chaos init all
 test -s .claude/skills/chaos/SKILL.md
 ./node_modules/.bin/frontend-chaos run suite/race-fixed.json "$origin"
)

# Exercise the packed CLI and reusable scan plan against the running playground.
(
 cd "$work"
 ./node_modules/.bin/frontend-chaos scan / --ready='#query' --profiles=mobile --plan > scan-plan.json
 ./node_modules/.bin/frontend-chaos scan --from=scan-plan.json --json > scan-report.json
 node -e 'const r=require("./scan-report.json"); if(r.rows[0].name!=="mobile"||!require("node:fs").existsSync(r.dir+"/report.html"))process.exit(1)'
 dir=$(node -p 'require("./scan-report.json").dir')
 ./node_modules/.bin/frontend-chaos investigate "$dir:mobile" > investigation.json
 node -e 'if(require("./investigation.json")[0].check!=="mobile")process.exit(1)'
 ./node_modules/.bin/frontend-chaos export "$dir" local.spec.ts --standalone
 test -s local.spec.ts
 ./node_modules/.bin/frontend-chaos reproduce "$dir"
)
