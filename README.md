# Frontend Chaos

[![Browser tests](https://github.com/celljuke/frontend-chaos/actions/workflows/test.yml/badge.svg)](https://github.com/celljuke/frontend-chaos/actions/workflows/test.yml)

**Make the older search response arrive last. See whether the UI lies.**

Frontend Chaos holds selected GET requests in Playwright until your scenario releases a mock response. It saves the scenario and observed result so you or your coding agent can replay exactly the same steps after a fix. No API key, cloud account or application instrumentation required.

| Search for Paris, then London | First response | Last response | Final UI |
| --- | --- | --- | --- |
| Unguarded component | London | Paris | **Paris** (bug) |
| Latest request only | London | Paris | **London** (correct) |

## Try the seven checks

Use Node 22 and npm. The source install works without an npm release.

```sh
git clone https://github.com/celljuke/frontend-chaos.git
cd frontend-chaos
npm ci
npx playwright install chromium
npm run demo
```

Expect one deliberate failure for `race-broken` and six passing controls. The demo exits successfully only when this pattern holds. It starts a temporary server. To see both implementations side by side, run `npm run playground`, open [localhost](http://127.0.0.1:4173) and click **Run the race**. The interactive page uses delays for illustration. The automated checks use explicit request and DOM barriers.

## Use it with a coding agent

From your own app, install the GitHub version as a dev dependency. For an immutable dependency, replace the tag with a reviewed commit SHA.

```sh
npm install -D github:celljuke/frontend-chaos#v0.1.0
npx frontend-chaos init agents
```

Use `init cursor` or `init claude` for .cursor/skills or .claude/skills. The default is .agents/skills. The installer copies [one skill](skills/frontend-chaos/SKILL.md) into the current project and refuses to overwrite it. Install the Chromium build matching the package using `npx playwright@1.58.2 install chromium`. Add `.frontend-chaos/` to your app's .gitignore.

Ask your agent:

> Use the frontend-chaos skill to review my search changes. Test against http://localhost:3000 with synthetic GET responses. Reproduce a stale result twice, export a failing Playwright test, and explain what happened before editing the app.

The agent reads the diff and writes a scenario. The CLI executes it. Skill discovery depends on your editor. You can also point the agent directly at the SKILL.md file.

## Reproduce a bug yourself

Keep the playground running in a second terminal. In this checkout:

```sh
node src/cli.js check scenarios/race-broken.json
node src/cli.js run scenarios/race-broken.json http://127.0.0.1:4173
# The failure above exits 1. Replace RUN with the directory printed by run.
node src/cli.js replay .frontend-chaos/RUN http://127.0.0.1:4173
node src/cli.js export scenarios/race-fixed.json fixed.spec.mjs
npx playwright test fixed.spec.mjs
```

Export embeds the scenario in a Playwright test that imports frontend-chaos. It requires @playwright/test and defaults to the playground origin. Set CHAOS_ORIGIN for another app. The demo shows two separate components. For real fixes keep the scenario, selector and expected text unchanged.

## Write a scenario

Start with [the race](scenarios/race-broken.json), [a loading state](scenarios/pending.json), [empty data](scenarios/empty.json), [HTTP 500](scenarios/http-500.json), [a timeout error](scenarios/timeout.json) or [an offline error](scenarios/offline.json). The last two simulate individual browser request errors, not elapsed deadlines or a disconnected device.

1. Set path and unique request IDs with exact same-origin paths including query strings. Use one GET per URL. Provide a JSON response or abort error.
2. Use fill or click to trigger each request. Interception begins before navigation. A hold step waits for that request to arrive. Release supplies its response.
3. Wait for observable UI milestones between releases. The race waits until London renders before releasing Paris. Wait for an independent completion indicator after the final release.
4. The final expect compares trimmed visible innerText once. A mismatch is a failed assertion. Missing requests, missing selectors and timed-out waits are inconclusive. Use timeoutMs for per-step waits (default 4000).

| CLI result | Exit | Evidence |
| --- | --- | --- |
| pass | 0 | Expected text observed |
| fail | 1 | Different text observed |
| error | 2 | Incomplete run or invalid setup |

Browser runs save scenario.json and report.json under .frontend-chaos and attempt a screenshot on failure or error. Replay uses the current app and saved fixtures. It does not restore databases or the previous app build. Supply a new origin for runs from the temporary demo.

## Use the library

```js
import { runScenario } from 'frontend-chaos'
const result = await runScenario(page, 'http://localhost:3000', scenario)
```

Pass a fresh Playwright page with service workers blocked. Close the page when done. See [browser tests](test/browser.test.js).

## Scope and privacy

Use trusted local test apps and synthetic data. The starting origin is limited to loopback. **Unmatched traffic, writes and redirects can still reach real services.** This is not a sandbox. Review scenarios before running them. Screenshots, selectors, input values, fixtures and reports can contain private data. Keep them local. Your coding agent has its own data policy.

Version 0.1 targets Chromium and distinct same-origin GETs. No automatic endpoint discovery in the CLI, production recording, cancellation detection, multi-request retries or standalone test export. A passing scenario covers only the specified interaction.

## Contribute

Run `npm test`, then `bash test/smoke.sh` with port 4173 free. Include a synthetic failing example and a passing control for new behaviors. Remove private data from issues. See the [development plan](docs/PLAN.md). MIT licensed.
