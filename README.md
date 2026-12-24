# Frontend Chaos

[![Browser tests](https://github.com/celljuke/frontend-chaos/actions/workflows/test.yml/badge.svg)](https://github.com/celljuke/frontend-chaos/actions/workflows/test.yml) · [Claude Code](#claude-code-in-five-minutes) · [MCP](#mcp-tool-reference) · [CLI](#cli-reference) · [Chrome](#chrome-extension) · [SDK](#typescript-and-playwright) · [Roadmap](apps/docs/PLAN.md)

**Find unreachable controls, reproduce network failures and keep the regression test.**

[Reporting in 0.12.0](#reporting-in-0120) · [Control evidence in 0.11.0](#control-evidence-in-0110) · [Interaction testing in 0.10.0](#interaction-testing-in-0100) · [Try the local lab](http://127.0.0.1:4173/lab/actions/broken)

When someone searches for Paris, then London, what happens if Paris returns last? Frontend Chaos pauses individual requests, delivers controlled responses and checks what the user sees. Run it from a terminal, a coding agent or an existing Playwright suite. No model API key or hosted service is required by the runner.

| Same two requests   | First result | Last response | Final UI             |
| ------------------- | ------------ | ------------- | -------------------- |
| Unguarded component | London       | Paris         | **Paris** (stale)    |
| Latest request only | London       | Paris         | **London** (correct) |

Use a trusted, local development app with synthetic data. The CLI and MCP create fresh Chromium pages. They block off-origin HTTP requests, redirects, unmatched writes, unmocked WebSockets and service workers. Local GET requests still run. This can affect authentication, external resources, live reload and streaming. These checks are not a security sandbox. Do not point them at production or a local proxy to real customer systems.

## What a pass means in 1.2.0

The runner blocks writes, redirects and other origins, so the page you test can differ from the page you use. Reports now list what was blocked, and a scan that could not see the real page no longer passes.

| Observed while the page loads                                                                        | Scan result        |
| ---------------------------------------------------------------------------------------------------- | ------------------ |
| A blocked or failed `fetch`, XHR or event stream to your app or another local port                   | Incomplete, exit 2 |
| A blocked tRPC `POST` on a page that reads through tRPC `GET` requests, such as a presence heartbeat | Review, exit 0     |
| An uncaught exception in every attempt                                                               | Confirmed, exit 1  |
| An uncaught exception when a request was also blocked, or in only some attempts                      | Review, exit 0     |
| A blocked `fetch` to an external service, or an HTTP 5xx reply                                       | Review, exit 0     |
| No controls measured, or controls inside an iframe or open shadow DOM                                | Review, exit 0     |
| Console errors, HTTP 4xx replies, beacons, external scripts, fonts and images                        | Listed only        |

A confirmed defect decides the result even if other checks are incomplete, so exit 1 can also mean that something went unchecked. The report lists both. Before 1.3.1 such a scan exited with 2.

`scan --changed` exits with 2 when no changed file maps to a page. In CI, read the status as well as the exit code if review should block a merge.

**An API on another local port** needs `allowOrigins`. It opens GET and HEAD to exact loopback origins. Writes stay blocked. **Requests the page does not need**, such as error tracking, go in `ignoreBlocked` as a path or origin prefix. Restart MCP after editing the config.

```ts
export default {
  origin: "http://localhost:5173",
  allowOrigins: ["http://localhost:8000"],
  ignoreBlocked: ["/monitoring", "https://errors.example.com"],
};
```

Scenario reports list the same evidence under `blocked`, `pageErrors` and `consoleErrors`. The assertion still decides the result. Add `"strict": true` to a scenario to fail it on an uncaught exception and to mark it incomplete when an undeclared request to a local origin was blocked. Query strings are removed from this evidence. Exception and console text can still contain page data.

## Screenshots in 1.3.0

A scan now keeps images of confirmed defects without being asked. Each one has the full page, an annotated copy and a close-up of the affected control. Passing and review checks keep none. After a repair, a scan with `--compare` keeps one image of the fixed page so you can see both sides.

Choose what to keep with `screenshots` in `frontend-chaos.config.ts`, then restart MCP.

| Value                  | Images kept                                       |
| ---------------------- | ------------------------------------------------- |
| `"failures"` (default) | Confirmed scan defects and failed scenarios       |
| `"all"`                | Every check, the same as adding `--screenshots`   |
| `"off"`                | None. This overrides every flag and agent request |

**You see the images in the answer.** Tool results include an image line for the page and up to three close-ups, and the skill tells your agent to paste them into its answer. Your client draws them from the local files. This includes signed-in pages, because only the file path reaches the AI provider. A client that cannot draw local images, such as a plain terminal, shows the path instead. After upgrading from 1.3.0, run `npx frontend-chaos update` and restart MCP to get the new instructions.

**Your agent also gets close-ups.** `chaos_scan` attaches up to three close-ups of distinct confirmed defects to its reply. Your agent's AI provider receives them. Scans of signed-in pages attach none unless `screenshot` is true. Use `"off"` if page images must never leave your machine.

**Private text is masked first.** Form fields, avatars and email links were already covered. Email addresses, card numbers, formatted phone numbers, access tokens, labeled passwords and long opaque identifiers are now covered wherever they appear as page text. If text keeps changing and cannot be masked, no image is saved.

Masking has limits. It cannot recognize names, postal addresses or account balances. It cannot read text inside images, canvas, CSS content or closed shadow DOM. Add `data-chaos-private` to those elements, or pass `--mask=SELECTOR`. Masks apply to images only, not to the text in reports. Use synthetic data.

A plan saved before 1.3.0 may contain `"screenshot": false`. That still means no images. Remove the line to use the project setting.

## Verify a change

`verify` answers one question. Is the change you or your agent just made safe to call done? Start your app, then run

```sh
npx frontend-chaos verify
```

It reads the changed files from Git, finds the pages that show them, and checks each page. It opens the page, checks its controls at 1280px and 375px, tries longer text, and makes each `GET` request slow and then fail. It ends with one verdict and one page of evidence.

| Verdict    | Meaning                                                     | Exit |
| ---------- | ----------------------------------------------------------- | ---- |
| PASS       | Every required check ran and nothing broke                  | 0    |
| FAIL       | Something broke, and it broke again when repeated           | 1    |
| INCOMPLETE | Something could not be checked. The report says what to add | 2    |

A PASS covers these checks only. Without a request checklist, it does not say whether the change does what you asked for.

**Pages it cannot find by itself.** Routes are found for Next.js, SvelteKit, Nuxt and Astro. For other apps, and for addresses such as `/orders/[id]`, name the page. A `--ready` selector that appears once the data is shown makes the result more certain.

```sh
npx frontend-chaos verify /orders/42 --ready='[data-testid="order"]'
npx frontend-chaos verify --plan        # list the pages without opening a browser
npx frontend-chaos verify --base=main   # choose what to compare with
npx frontend-chaos verify verify-ID     # repeat the same checks after a fix
```

**When a request fails**, the page must try again or show an error message. Endless loading or a blank page is a FAIL. If the page shows nothing, the result is INCOMPLETE. Use `--error-marker=SELECTOR` when the message is not recognized, and `--optional-read=/api/badge` for requests users do not need to know about.

**When changed code sends data**, the verdict stays INCOMPLETE until a scenario in `chaos/` double-clicks the button and expects one request. Your agent can write it from the template in the skill. Scenarios can also use `hover`, `select`, `reload` and a `visible` assertion.

`verify` finds writes by reading the changed files. It can miss one that is hidden behind a helper in a file that did not change. It does not test `POST` reads, server-side fetching or requests that only start after a click.

### Check it against your request

Your agent can turn your request into a short list with `chaos_checklist`, before it judges its own work. You approve the list in the editor if it supports that, or with

```sh
npx frontend-chaos checklist approve
```

The list is saved in `chaos/request/checklist.json`. Each item links to the scenarios that prove it. A failed item makes the verdict FAIL. An untested item, or a list you have not approved, keeps it INCOMPLETE. Changing the words drops the approval. Remove the file when the work is done.

### Stop an agent from finishing too early

This hook is off until you add it. It works in Claude Code and Codex.

```sh
npx frontend-chaos update --agent=claude --stop-hook=on
npx frontend-chaos update --agent=codex --stop-hook=on
```

When a turn changes UI files, the agent cannot finish until `verify` returns PASS for exactly those files. After three attempts it may stop, and you see a warning instead. Changes made before the turn are ignored. In Codex, trust the project and review the hook with `/hooks`. Use `--stop-hook=off` to remove it.

The hook adds entries to `.claude/settings.json` or `.codex/hooks.json`. It keeps file hashes under `.frontend-chaos/turns` and stores no source text. It is a reminder, not a security boundary, because an agent that can edit files can also edit the hook. If the hook itself fails, the agent is allowed to stop.

## Upgrading to 1.3.0

Run `npx frontend-chaos update` after installing, then restart your agent. Some results change.

- **Images.** Confirmed defects now save masked images, and close-ups go to your agent. See [Screenshots](#screenshots-in-130) to turn this off.
- **Failed requests.** A scan with an injected failure now passes when the page shows a clear error message that stays. It was incomplete before.
- **Request counts.** A scenario that expects a request count now fails when there are too many requests and a later step gets stuck. It ended as an error before.

## Resilience campaigns in 1.0.0

A campaign starts with one trusted scenario. It runs the original and each variant in a fresh page at least twice, saves evidence locally, and exports standalone Playwright specs for reproducible assertion failures. The coding agent edits application code. Frontend Chaos verifies the repair with the same scenario, fixtures and assertions.

Try the [search experiment](examples/resilience.json) from this checkout with the playground running in another terminal (`pnpm playground`). The unguarded search should fail. The example waits for the newer response before releasing the stale one.

```sh
node src/cli.js explore examples/resilience.json --plan
node src/cli.js explore examples/resilience.json http://127.0.0.1:4173
# After repairing the application, substitute the original campaign directory.
node src/cli.js explore examples/resilience.json http://127.0.0.1:4173 --baseline=.frontend-chaos/explore-ID
```

### Protected campaigns and tRPC

Preview [the protected list example](examples/authenticated.json) with `frontend-chaos explore examples/authenticated.json --plan`. It expands to 17 cases and 34 trials. Adapt its synthetic data, selectors and path to your own development app. Use `frontend-chaos login` with a disposable account before executing. Set `auth: true` in the matrix to use the origin-bound local session. A wait without text accepts the first visible match. Use a marker found only on the protected page. For an authenticated regression export, set CHAOS_STORAGE_STATE to an isolated Playwright session. Keep session files out of Git.

Scan rows expose observed same-origin GET procedure names under `trpcReads`. For a dynamic request use `{"id":"items","url":"/api/trpc","trpc":"messages.list","response":{"kind":"json","body":{"result":{"data":[]}}}}`. Supply a single wire envelope matching the app transformer. The runner discovers input and batch position at runtime. Retries must match the original serialized input. A mixed JSON batch forwards only sibling reads, restores their positions and uses HTTP 207 for a procedure error. Single requests receive the requested HTTP status. Transport aborts and invalid JSON affect the entire batch. Choose one target per batch. Keep synthetic fixtures free of private values.

After restarting MCP, pass the previous local scan directory as `compare` to `chaos_scan` with identical inputs. The same compatibility checks apply as on the CLI. The screenshot masks include images in recognized list rows. Verify masks before sharing captures.

### Reading RC3 evidence

Control assertions count all findings by default. Add `"minSeverity": "error"` next to `maxControlIssues` to gate on high-confidence failures while keeping warnings in reports. A row link with at least 98% visible area, at most 12px horizontal and 2px vertical clipping, and clear pointer samples can be advisory. Child actions remain independently checked. Use strict mode for pixel-sensitive work. Compare runs with the same policy.

Each campaign case reports repeated high-confidence identities in `controls.confirmed` and per-trial totals summed across repeats in `advisoryObservations` and `errorObservations`. A strict failure can have zero confirmed blockers. Missing previously failing targets prevent verification. Check `variation` for inconsistent trials and `reproduction.explanation` for scan differences.

For fulfilled tRPC fixtures, `isolation` records the procedure, zero-based index, batch size, forwarded sibling count, HTTP and procedure statuses and retry input equality when applicable. Inputs and sibling bodies stay out of this evidence.

Comparison panels show Baseline and Current. Older captures retain their original masking. Inspect both halves before sharing. Mark CSS-only portraits and custom renderers with `data-chaos-private` or supply explicit masks.

For a layout campaign, save the following JSON as `layout.json`, adapt the selectors, and run `npx frontend-chaos explore layout.json` in a configured project.

```json
{
  "scenario": {
    "name": "toolbar",
    "path": "/",
    "steps": [{ "op": "wait", "selector": "h1", "text": "Projects" }],
    "expect": {
      "selector": "main",
      "minControls": 2,
      "required": ["#save", "#edit"],
      "maxControlIssues": 0
    }
  },
  "widths": [320, 639, 640, 641, 1024, 1280],
  "profiles": ["normal", "expand", "rtl", "zoom"],
  "repeat": 2,
  "screenshot": false
}
```

Use a unique CSS selector for the control scope and relative selectors for required descendants. Missing or inactive required controls make verification incomplete. Use a ready step that proves the relevant content loaded. Widths apply as the first step after navigation. Profiles run after the supplied steps. For CSS breakpoint discovery, virtualization, keyboard checks and authenticated pages, run `scan` first. Feed relevant widths into the matrix. Campaigns use ordinary scenario pages without automatic login.

### Experiment options

- A layout assertion (`maxIssues` or `maxControlIssues`) with no other variants explores five widths and four profiles by default. The original case is always retained. Explicit matrices cannot override a scenario viewport.
- `faults` takes entries such as `{"kind":"retry","id":"get","status":503,"failures":2}`, `{"kind":"delay","id":"get","ms":800}`, `{"kind":"http","id":"get","status":429}`, `{"kind":"abort","id":"get","error":"timedout"}` or `{"kind":"invalid-json","id":"get"}`. Retry inserts up to five failed responses before a successful JSON fixture. The app must issue the matching GETs.
- `{"kind":"race","ids":["a","b"],"order":"reverse"}` varies adjacent release steps for previously held requests. Choose forward, reverse or concurrent. Concurrent release starts all timers together. Browser render order can still vary. Use explicit waits between releases for a precise UI ordering guarantee.
- `mutations` takes entries such as `{"kind":"remove","id":"get","path":["items",0,"name"]}`. Paths use string object keys and numeric array indices. Other kinds include null, empty, wrong-type, unicode, long, duplicate, reverse, extreme and replace (with a JSON value). `autoPayloads: true` tries up to twelve mutations on supplied fixture bodies. Never put private data in a fixture.
- Faults and payload mutations are independent of the width/profile matrix. The runner rejects oversized plans before execution. The default limit is 32 cases, extendable to 64, each with 2–4 repeats. An unchanged oracle must make sense for every variant. An intentional error message needs its own scenario.
- Use `chaos_explore` with `matrix` to preview in MCP. Add `execute: true` to run. Pass its directory as `baseline` to `chaos_verify_exploration` in the same server session. SDK helpers `explore`, `mutate` and `schedule` generate plans for `runScenario`.

### Evidence and CI

Inspect `campaign.json`, each trial's report, and comparison HTML. A verified repair requires a stable failure before, all passes after, and no ambiguous baseline checks. An already green baseline cannot prove a fix. CLI exit codes are 0 for success, 1 for stable failures and 2 for incomplete, intermittent, unverified or invalid checks. Run the generated spec against both revisions before adopting it in CI. Set a loopback CHAOS_ORIGIN, BASE_URL or Playwright baseURL. Review synthetic fixtures and copy only the selected spec into your suite.

Campaigns keep one image for each failing case. Set `screenshot` to true to capture every trial. Screenshot masks include form fields, common avatar images, header images, contact links and explicit private markers. Add selectors to the scenario's mask for app-specific data. Inspect images before sharing. Masking does not sanitize traces, JSON, exported fixture data or arbitrary text. Suppression totals count observations across sampled windows, including possible repeated controls.

## Quick start

In a trusted frontend project with a package.json and Node 22.13 or newer, run

```sh
npx frontend-chaos init
```

Review the proposed changes and type **y**. The wizard detects your framework and editor markers, adds a pinned development dependency with npm or pnpm, installs Playwright Chromium, copies agent skills and configures project MCP servers. It also adds `.frontend-chaos/` to .gitignore. It leaves your application code alone.

Start your development server, then run the command printed by the wizard. For a typical Next.js app this is

```sh
npx frontend-chaos scan /
```

For an editable suite, run `npx frontend-chaos suite chaos http://localhost:3000`. The two starter checks open `/` at 375px and expand text at desktop width. Review reported overflow or clipping before treating it as a bug. Adapt the path and selectors once your app is ready. To see a repeatable network race without starting your own server, run `npx frontend-chaos demo`.

## Setup options

| Command                                                                        | Purpose                                                         |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `npx frontend-chaos init --dry-run`                                            | Preview without writing project files                           |
| `npx frontend-chaos init --agent=claude,cursor --origin=http://localhost:8080` | Select specific tools and a loopback origin                     |
| `npx frontend-chaos init --agent=all --yes`                                    | Set up all three clients without a confirmation prompt          |
| `npx frontend-chaos init --skip-browser`                                       | Manage the Playwright browser download separately               |
| `npx frontend-chaos init --no-mcp`                                             | Skip MCP configuration                                          |
| `npx frontend-chaos init claude`                                               | Copy only the Claude Code skills, preserving the legacy command |

The wizard uses project markers and home-directory folder names. If none match, it selects the shared `.agents/skills` layout and Codex. Override that guess with `--agent=claude`, `--agent=cursor` or `--agent=codex`. The default port is 3000 for Next.js and Nuxt, 5173 for Vite and SvelteKit, 4200 for Angular and 3000 otherwise. Check the actual dev server address.

| Client      | Project skill                                              | Project MCP file     |
| ----------- | ---------------------------------------------------------- | -------------------- |
| Claude Code | `.claude/skills/frontend-chaos` and `.claude/skills/chaos` | `.mcp.json`          |
| Cursor      | `.cursor/skills/frontend-chaos` and `.cursor/skills/chaos` | `.cursor/mcp.json`   |
| Codex       | `.agents/skills/frontend-chaos`                            | `.codex/config.toml` |

Restart the editor, trust the project if appropriate and approve the server when prompted. Launch from the project root so the relative CLI path resolves. Setup preserves existing skills, starter files and named MCP entries. When there is no project config, edit the server's `CHAOS_ORIGIN` in the file above. Review the changes before committing. Keep private configuration out of Git.

Run setup at the workspace root when using --app. For Yarn, Bun or a workspace with custom hoisting, first add frontend-chaos as a dev dependency with your package manager and ensure `node_modules/frontend-chaos` exists locally. If Chromium installation fails, retry with `npx playwright@1.58.2 install chromium` and rerun init. Linux may also need Playwright system dependencies.

### If the CLI exits with `z.json is not a function`

Some workspaces expose the Zod 3 API at the package root while retaining Zod 4 under `zod/v4`. Frontend Chaos 0.5.1 uses the explicit v4 entry point. Upgrade the dependency directly if the old CLI cannot start. Use `pnpm add -Dw frontend-chaos@latest` at a pnpm workspace root, or `npm install -D frontend-chaos@latest` in an npm project. Keep the app’s existing Zod settings. Verify with `npx frontend-chaos init --agent=cursor --dry-run`.

## Scan a page without writing a test

Start the app and use a direct path. For a page that loads asynchronously, choose a visible marker that only appears once the relevant content has rendered. A loading shell or a permanently visible navigation bar is a weak marker.

```sh
npx frontend-chaos scan /products --ready='[data-testid="products-loaded"]'
```

### Responsive checks in 0.9

A plain scan runs desktop (1280px), mobile (375px), expanded text at 1280px and normal text at 320, 640, 768, 820 and 1024px. Each check gets a fresh Chromium context. On the first ready layout, the scanner also checks readable CSS media rules for width thresholds. It samples up to eight distinct thresholds and neighboring pixels, capped at 18 additional widths. This catches intermediate layouts such as a split screen that starts before its form fits.

```sh
# Discover breakpoints and use a visible readiness marker.
npx frontend-chaos scan /sign-in --ready='button[type="submit"]'

# Repeat a fixed 20-check matrix with local visual evidence.
npx frontend-chaos scan /sign-in --ready='button[type="submit"]' --widths=320,640,768,820,1024 --screenshot --plan > responsive.json
npx frontend-chaos scan --from=responsive.json
# Replace scan-ID with the directory from the previous command.
npx frontend-chaos scan --from=responsive.json --compare=.frontend-chaos/scan-ID
```

Explicit widths accept 1–16 distinct integers from 240 to 3840. Each gets normal, expanded, RTL and doubled-font checks at 800px height. Add `--profiles=desktop,zoom` for just normal and doubled fonts. At custom widths, desktop and mobile both select normal text. With profiles alone the original fixed sizes apply. Combine profiles with `--widths=auto` to extend the chosen profiles to discovered widths. Network checks still run once at 1280px.

For MCP, pass `widths: [320, 640, 768, 820, 1024]` to `chaos_plan` and send its input to `chaos_scan`. The plan lists known checks before navigation. Discovery happens during execution. CSS discovery covers simple width conditions in px, rem and em (16px base), from 241 to 1920px. Inaccessible stylesheets, container queries, compound ranges and dynamically loaded styles can require explicit widths.

**Read the report.** The viewport table links to each profile, control warnings and the previous run when supplied. A new width has no baseline. Repeat the same plan with both screenshot sets enabled for a visual comparison. Use synthetic data and repeatable masks. With new measurement rules, create a fresh 0.9 baseline before comparing. An earlier run with the same plan can contribute widths even if its CSS rule was removed.

**Keep the regression.** Scans with visible controls produce `geometry.spec.mjs.txt` in the local report directory. Review the source before saving it as a Playwright test. It contains the test origin, route and readiness selector, which can be sensitive. Session contents are excluded. Use a local dev dependency on frontend-chaos and @playwright/test. Run from the configured project root.

```sh
mkdir -p tests
cp -i .frontend-chaos/scan-ID/geometry.spec.mjs.txt tests/responsive.spec.mjs
npx playwright test tests/responsive.spec.mjs
```

For routes containing a query, set `CHAOS_PATH` to the original relative route. For a custom session file, set `CHAOS_STORAGE_STATE` to its local path. Keep session files private. Generated tests preserve viewport and stress, check for disappearing controls by type, measure accessible scroll bounds and sample a grid across visible controls for occlusion. Dynamic lists may need a stable fixture. Review intentional overlays and add product-specific assertions for actual keyboard, wheel and submit behavior. Run the test before a repair and rerun the same test after it. Network and incomplete checks do not generate geometry tests.

Expansion repeats complete whitespace-delimited words, including the whole label for a single token. It approximates 60% growth. A transparent native checkbox or radio proxy is ignored only when it is hidden from assistive technology and pointer input, outside the tab order and paired with a visible, matching control in the same form.

## Scan reliability in 0.10.1

A ready marker can match both desktop and mobile elements. Scans, generated geometry tests and login wait for any visible match. Choose a marker that proves data has loaded. Include a visible empty state if an empty result is valid.

```sh
npx frontend-chaos scan /inbox --ready='[data-index], [data-empty]' --depth=deep --ready-failure-limit=3
npx frontend-chaos report scan-ID --json
```

- The default stops after three consecutive readiness failures. A successful check resets the counter. The report lists skipped checks and exits with code 2. Use `--ready-failure-limit=0` to continue through every width, or set `readyFailureLimit` in a plan to an integer from 0 to 20.
- CLI progress goes to stderr. MCP clients that request progress receive notifications. The planned total can grow as CSS breakpoints and new widths are discovered.
- Open `partial.json` while a scan runs or after interruption. It tracks completed checks and the current attempt. Each finished check gets a private `check-<name>.json` file. The report command reads the partial summary until the final report is available. A partial summary cannot serve as a comparison baseline.
- Control patterns group structural targets by symptom, suspected cause and receiver. Repeated rows with different DOM paths stay separate. Control agreement across attempts can differ from the whole check when layout, assets, list or keyboard evidence changes. Review the examples before counting defects.
- Inspect suppressed counts for focus-only navigation and small decorative input icons. Verify keyboard reachability separately. Start a fresh baseline when upgrading from 0.10.0 because the measurement rules changed.

## Reporting in 0.12.0

**Updated in 0.12.1.** The summary keeps dedicated delay and retry results separate from layout checks. It prioritizes distinct suspected causes within each confidence tier and avoids duplicate action titles. The full report retains all candidates. Named icon hints include SVG titles, icon identifiers and visually hidden labels. These are best-effort descriptions, not accessibility assertions.

When a fully visible control is obstructed, the scanner tries to center it vertically in scrollable containers and repeats pointer sampling. If the obstruction clears, the geometry records it under `suppressed` as `interception cleared after centering`. The original offsets are restored. This checks pointer geometry without activating a control. Start a new comparison baseline after upgrading.

Annotated screenshots use smaller numbered badges and a readable key below the image. A window number refers to a separately sampled part of a virtualized list.

Start with the short version of a completed scan. Replace `scan-ID` with the directory name printed by the scanner.

```sh
npx frontend-chaos report scan-ID --summary
```

The JSON summary gives check counts, skipped and intermittent checks, network outcomes, an example of restored reachability when available, and up to three priority actions. In Cursor, Claude Code or Codex, ask the agent to call `chaos_investigate` with `{"dir":".frontend-chaos/scan-ID","summaryOnly":true}` in the same MCP session. This includes ten candidate defects per page. Pass `offset: 10` for the next page. Run a fresh scan for evidence missing from older reports.

- **Start with the affected control.** A label like “Set status (button) · row 7” uses the DOM row index. The scanner matches a fixed vocabulary against accessible labels, text and structural hints. Give an icon button a meaningful accessible name or use a recognized hint such as `data-chaos-control="assignee"`. Unknown actions get a generic name to keep arbitrary app text out of control labels.
- **Review one suspected cause at a time.** The HTML and JSON reports group related control observations across widths and rows by component, failure type and likely cause. Repeated high-confidence evidence ranks first. Each candidate includes a suggested fix and examples. Use the detailed groups to check whether one change really addresses all observations.
- **Read the image directly.** The numbered key below each annotated image describes up to six findings. Overlap measures shared area. Blocked hits measure sampled pointer positions. A fully overlapping control can still receive input. Raw screenshots still need masks for sensitive content.
- **Check scrolling.** Open the horizontal probes to see which containers moved. The scanner restores each offset in turn to check whether that movement was necessary with the others held fixed. A reachable control may still require sideways scrolling.
- **Check recovery.** Before the first matching response, the browser remembers visible alerts by node, text and accessible label attribute. The timeline records counts. An unchanged generic alert alone permits a pass after successful recovery. An unchanged explicit `errorMarker` still warrants review. A new or changed alert persisting through follow-up samples warrants review too. Replaced nodes count as new. Timing alone cannot prove that the injected fault caused a message.

## Control evidence in 0.11.0

For a list that reuses DOM nodes, use a stable numeric row marker such as `data-index`. Start with a small set of widths and a synthetic dataset.

```sh
npx frontend-chaos scan /inbox --ready='[data-index]' --profiles=desktop,expand --widths=320,1024,1280 --virtualized --max-rows=50 --repeat=2 --controls-only
```

In Cursor, Claude Code or Codex, ask the agent to call `chaos_plan` and then `chaos_scan` with this input after checking the local origin.

```json
{
  "path": "/inbox",
  "ready": "[data-index]",
  "profiles": ["desktop", "expand"],
  "widths": [320, 1024, 1280],
  "virtualized": true,
  "maxRows": 50,
  "repeat": 2,
  "controlsOnly": true
}
```

1. **Inspect the affected row.** Open the sampled windows in the HTML report. Each attempt saves separate JSON for every visited offset, including visible row bounds, control measurements, hit tests and scroll probes. Repeated observations share a summary by structural slot, symptom, suspected cause and receiver. The raw files preserve each occurrence. Numeric row indexes distinguish recycled nodes. Changing list order can change their meaning.
2. **Check the receiver.** A status button can lose clicks along its edge to an avatar even when its center works. Look for `peer`, the receiver rectangle and the intersection. The scanner checks interactive siblings inside clickable rows. It uses accessible labels, associated labels and role hints with an allowlist for display names. For custom controls, add semantics or `data-chaos-control="Assignee"`. Unknown text falls back to a generic control type.
3. **Check the available space.** Horizontal probes record initial and maximum-scroll rectangles, actual offsets, horizontal visibility and center hit. A control reachable at an intermediate offset can pass even if the far end hides it. A suspected sidebar constraint includes the panel width, viewport share and remaining column width. Validate the cause in the component.
4. **Read the verdict.** A high-confidence control failure must recur on every completed attempt for confirmation. An unrelated change in focus, assets or layout can make the overall repeat intermittent while `controlsStatus` remains confirmed. An incomplete repeat cannot confirm the control.
5. **Inspect the image.** Red badges show geometric overlap and blue badges show visible area. Numbers refer to that image's problem list. Crowded or off-screen controls may lack badges. Use `chaos_evidence` with `variant: "window"`, a zero-based `index` and a one-based `attempt` for a sampled window map when images were enabled and the window had findings. Maps use numeric geometry. Generated Playwright tests revisit the first attempt's offsets. Review these against stable synthetic rows before CI.

For network checks, supply a specific `errorMarker` and `loading` selector. After a successful delayed read or retry, the runner samples the UI at settle and again about 125 and 375 ms later. A cleared alert can pass. A persistent explicit error, generic alert, lingering loader or uncertain reading requires review. A generic alert alone cannot establish a backend failure. These samples cannot rule out later changes.

Start a fresh baseline after upgrading because control identities and layout comparisons have changed.

## Interaction testing in 0.10.0

A menu can receive the click meant for a neighboring button. A narrow sidebar can leave a toolbar visible in the DOM but impossible to reach. Start with a reproducible example from the local playground. Run these commands from this checkout after building, in two terminals.

```sh
pnpm run playground
```

```sh
node src/cli.js scan /lab/actions/broken --origin=http://127.0.0.1:4173 --depth=quick --screenshots
node src/cli.js scan /lab/actions/fixed --origin=http://127.0.0.1:4173 --depth=quick --screenshots
```

The broken demo deliberately returns exit code 1. Open [the lab](http://127.0.0.1:4173/lab/actions/broken) to switch between 13 failure and repair examples. Each includes a local check, CLI command and agent prompt. Use **Run check** to exercise the interaction. A layout scan alone cannot trigger an order or prove stream completion.

### Ask your coding agent

> Use Frontend Chaos to check whether users can reach the controls on this local page. Choose a ready marker that proves data is loaded. Check narrow widths and expanded labels, repeat suspicious hits and show the receiving element and coverage. Use synthetic data and controls-only evidence. Leave application code unchanged.

After setup in Cursor, Claude Code or Codex, verify the live server with `chaos_catalog`. Version 1.3.0 registers 32 tools, including `chaos_login`, `chaos_explore` and `chaos_verify_exploration`. The additional tools work with the existing `chaos_plan` and `chaos_scan` workflow.

| MCP tool                                                    | Input and purpose                                                                                                                                                                                           |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chaos_investigate`, `chaos_reachability`, `chaos_hit_test` | Pass the scan `dir`, optional `check` name and zero-based `offset` for ten control findings at a time.                                                                                                      |
| `chaos_breakpoints`, `chaos_network_timeline`               | Pass `dir` for discovered widths, transitions or observed GET events.                                                                                                                                       |
| `chaos_keyboard`                                            | Takes a scan plan and adds a bounded focus audit.                                                                                                                                                           |
| `chaos_fixture`                                             | Takes `count`, optional `seed` and a field map. Returns synthetic rows.                                                                                                                                     |
| `chaos_reproduce`, `chaos_verify_fix`                       | Pass `dir` to repeat the original plan and compare results under the same permissions.                                                                                                                      |
| `chaos_evidence`                                            | Pass `dir`, `check` and a variant of `annotated`, `original`, `before`, `repeat`, `comparison`, `paired-closeup` or `closeup`. Close-up index starts at 0. Returns a local path and PNG content up to 4 MB. |

These lookups use the last ten scans in the running server. Retrieving an image sends it to your MCP client. Review private evidence locally first. Missing variants require a matching scan or comparison. Do not rerun authenticated checks or request images without permission.

### Choose the scope

```sh
npx frontend-chaos scan /inbox --depth=quick --keyboard
npx frontend-chaos scan /inbox --depth=deep --max-probes=8 --repeat=2
npx frontend-chaos scan /inbox --depth=mobile --controls-only
npx frontend-chaos scan /inbox --widths=768,820 --height=390 --profiles=desktop,unicode
npx frontend-chaos scan /inbox --virtualized --max-rows=50 --profiles=desktop
npx frontend-chaos scan --changed --plan
```

- **quick** checks 375 and 1280. **standard** uses the default discovery matrix. **deep** adds expanded, zoomed and RTL views and up to ten midpoint probes across observed pass transitions. Set `--max-probes` from 0 to 24. Boundaries can change more than once. CSS container widths are candidate viewport probes. CSS rules in opaque sheets and transitions between passing samples can be missed.
- **mobile** samples six widths with landscape heights from 640px. **tablet** covers 768, 820, 912 and 1024. **desktop** covers 1024, 1280, 1440, 1536 and 1920. Explicit heights accept 240–2160px.
- `--profiles` also accepts `expand,rtl,zoom,names,numbers,images,empty,tokens,tags,unicode,dense,narrow,short,combined`. Tags clone a marked tag using `[data-chaos-tag]`, `.tag` or `[data-tag]`. Dense mode repeats the first list or table item. Use inert synthetic content. Cloned DOM is a visual stressor and has no framework bindings.
- Virtual scanning samples marked rows with `data-index`, `aria-rowindex` or `data-chaos-row`, checks rendered windows for gaps and overlapping bounds and visits the end. The row budget is approximate because whole windows are measured. It restores the container offset. Dynamically loaded data can change during scrolling.
- Keyboard checks sample up to 60 Tab stops and check reverse order, focus visibility and possible cycles. Focus styling is advisory. In an anonymous synthetic plan, add `"keyboard":true,"activation":{"trigger":"#open","dialog":"dialog","key":"Enter"}` to test opening with Enter or Space, closing with Escape and returning focus. Activation can run application handlers. Use isolated fixtures only.
- `--changed` infers up to ten candidate routes from Git changes in app/pages layouts and direct references. Review unmapped paths and supply dynamic routes manually. Omit `--plan` to execute. For explicit scenario mappings keep using `suite --diff`.

### Interpret a hit

The scanner measures a 7 × 7 grid, center point and intersections between eligible peer controls on pages with up to 600 peers. On larger pages, intersection probes focus on peers in the same marked row. It adjusts scroll positions, checks clipping ancestors and restores offsets. **Geometric coverage** is the selected receiver's rectangle intersecting the target as a percentage of target area. **Sampled interception** counts missed points in the visible sampling grid. Neither number measures a user's actual click history. Check partially covered controls even if the center works.

Repeated high-confidence interception and unreachable bounds can produce a confirmed result. Disabled controls, inactive panels, intentional truncation candidates and focus-only links get separate treatment. Inspect the skipped counts, raw measurements and keyboard results before accepting a repair. Browser hit testing is limited to the current document. Shadow trees, iframes, custom canvas controls and animated overlays need targeted tests.

The offline report includes estimated causes, structural selectors, numbered measurements and PNG overlays. Blue shows the target, red the receiver, orange the intersection or clip, purple the constraint and green a previously affected control. A position measured after scrolling has no marker on the unscrolled image. Readiness waits up to two seconds for visible images, same-origin CSS backgrounds, fonts and stable sampled geometry. Check pending assets even if the controls fit.

### Keep and verify the regression

```sh
npx frontend-chaos investigate scan-ID:desktop:1
npx frontend-chaos report scan-ID
npx frontend-chaos reproduce scan-ID
npx frontend-chaos export scan-ID tests/inbox.spec.ts --standalone
BASE_URL=http://localhost:3000 npx playwright test tests/inbox.spec.ts
# After an authorized repair, rerun that identical test and compare the page.
npx frontend-chaos verify scan-ID
npx frontend-chaos compare scan-ID scan-NEW
npx frontend-chaos clean --days=14
```

Use the scan directory name from your run. Reproduction reruns the original matrix. An explicit `--repeat=1` disables automatic pointer reproduction. Use 2–5 for additional fresh contexts. Text assertions have their own two-run confirmation. `verify` also returns 1 on review. Moved or missing controls and changes to recognized control roles require investigation. Paired close-ups center matching controls independently when both are visible before scrolling. Keep the same origin, session configuration and plan. For plans with query strings or expected text, supply the original private `--from=plan.json`. Include `--origin` or `--storage-state` again when needed. Cleanup previews old scan directories. Add `--apply` to remove them, including comparison images. Sessions are separate.

Both .spec.ts and .spec.mjs are supported. Standalone geometry tests need only @playwright/test. They use CHAOS_ORIGIN, BASE_URL, Playwright baseURL or localhost:3000 in that order. Use loopback HTTP(S) in CI. Without an override, the managed export can instead apply the project's local domain, CA and scoped session through frontend-chaos/project. Tests using the fixture inherit Playwright project setup, including any global login hooks. Review these first. Supply a disposable session via CHAOS_STORAGE_STATE if needed. Exported geometry checks do not recreate network failures or custom fixtures. Review structural locators and count assertions for dynamic pages. Prove the original failure and rerun unchanged after the fix.

### Network states and fixtures

```sh
npx frontend-chaos scan /inbox --api=/api/messages --ready='#loaded' --slow=3000 --fault=503 --failures=1 --loading='#busy' --error-marker='#error'
```

Use `400,401,403,404,429,500,502,503,504,timeout,offline,empty,invalid,partial` as individual fault choices. The last five simulate a request abort or a synthetic payload. These target matching reads only. The recovery check requires another matching successful GET. Use a scenario for apps that display an error without retrying. Timings are observed intervals between matching requests. Loading and error markers are sampled, so brief states may be missed. A matching request can also come from polling. Use explicit scenarios for cancelled requests, held responses, mocked saves, streams and sockets.

```ts
import { fixture } from "frontend-chaos";
const rows = fixture({
  count: 50,
  seed: 42,
  fields: {
    id: "id",
    title: "long-text",
    tags: "many-tags",
    status: "long-label",
  },
});
await page.route("**/api/messages", (route) =>
  route.fulfill({ json: { items: rows } }),
);
```

Other field generators include long-name, hash, url, number, empty, null, date and unicode. Map the generated rows to your actual response envelope in a test fixture. The library never imports private production data to infer that envelope.

### Evidence privacy

Passing checks need `--screenshots` or `--screenshot` to keep an image. Inputs, selects, textareas, editable content marked true and `[data-chaos-private]` are masked in scans. Add one `--mask` per required selector. Missing required masks stop capture. For numeric geometry rendered on a blank canvas use `--controls-only`. Raw screenshots may contain other page content. Plans, selectors, routes and screenshots can be sensitive. Keep the whole .frontend-chaos directory local and ignored by Git.

### Find and verify a layout repair

The terminal highlights one location per affected profile. Open the local HTML report for every group, including the structural location (for example, **main › header › button**), measured pixels where available, likely cause, repair advice and a suggested regression check. Expand **Agent prompt and selector** to take a finding into your editor. The generated selector is a temporary locator. Prefer a role or test ID for a permanent test.

- **High** means clipping began on the same element under stress. Check the affected label first.
- **Medium** indicates a measurement that needs visual review.
- **Low** marks possible intentional behavior such as CSS ellipsis or a positioned or transformed off-screen panel. Check that controls remain reachable.

These are review priorities. They never confirm a defect or change an assertion. With screenshots enabled, numbered outlines map visible representatives of the first five groups to the report. Open the PNG for the original masked capture. Off-screen elements have no visible box. Keep screenshots and sessions private.

```sh
npx frontend-chaos scan /orders --ready=main --plan > orders.json
npx frontend-chaos scan --from=orders.json
# After the change, replace scan-ID with the first run's directory name.
npx frontend-chaos scan --from=orders.json --compare=.frontend-chaos/scan-ID
```

To compare images, add `--screenshot` and any required `--mask=SELECTOR` options when **creating** the plan. Keep both local directories. The report links to the previous screenshot. A baseline requires a compatible report with the same origin, session path and parsed input. Use the same test data. Matching uses profile, issue kind and structural selector. Inspect new and missing groups after DOM changes or list reordering. Confirm repairs with the original regression test. An incomplete run cannot establish a fix.

**Cursor, Claude Code and Codex.** Run `chaos_scan`, then request the MCP prompt `chaos_diagnose` with the returned `dir` in a client that supports prompts. It provides up to five groups per profile from one of the ten most recent scans in that server session. The scan tool returns up to ten groups per profile with omitted counts. The full list stays in the local JSON and HTML report. The coding agent reviews source and proposes a test. The CLI provides local rules and does not call an AI service. In clients without prompts, ask the agent directly:

> Review the new clipping in the last chaos_scan. Find the responsible component and check whether truncation is intentional. Propose a failing Playwright test and a minimal fix. Wait for approval before edits. After the repair repeat chaos_scan with the same input and compare set to the original dir. Explain any new findings.

### Capture virtualized windows

Add `--virtualized --screenshot --window-screenshots` to capture every sampled window, including windows without findings. In MCP set `virtualized`, `screenshot` and `windowScreenshots` to true. Use `chaos_evidence` with variant `window-capture`, a one-based attempt and a zero-based index. The `window` variant remains a geometry map. Each capture uses the same masks as the main screenshot. Add masks for names and other private labels. Use `--controls-only` for geometry without app pixels.

### Test a signed-in page from chat

> Test my protected inbox with my disposable account. Open sign-in if needed and continue when the inbox loads.

The agent can start `chaos_login` with `{"path":"/sign-in","verify":"/inbox","ready":"[data-testid=inbox-loaded]"}`. The MCP server needs a local desktop. Enter credentials only in the browser. Verification runs in a separate read-only browser even if the sign-in page stalls. No terminal confirmation is required.

The agent calls `chaos_login` with `{"action":"wait"}` until verified, then retries the original authorized request once. Each wait returns within ten seconds. Use `status` for an immediate update or `cancel` to stop. If verification times out, the message says whether no sign-in was detected, the app still asked for sign-in, or the marker did not appear. Refresh a saved session with `replace: true`. The tool remembers the verified target and selector for that origin and sign-in path. The login window closes after verification or a five-minute timeout. Use a marker that also appears for an empty account.

### CLI alternative

Use a disposable account on a trusted local app. Keep the dev server running. The examples use a sign-in route and an inbox that renders a specific marker after loading. Substitute your own paths and selectors.

```sh
npx frontend-chaos login /sign-in --verify=/inbox --ready='[data-testid="inbox-loaded"]'
npx frontend-chaos scan /inbox --auth --ready='[data-testid="inbox-loaded"]'
```

1. Sign in in the temporary Chromium window. The CLI checks that the marker is absent for a guest, then opens the protected path in a fresh read-only context with your session. When the marker appears and stays visible, it saves automatically, even if the original page stays on “Signing in”. Close the sign-in window to cancel. Failed verification leaves the previous session file intact. Never paste a password, cookie or state file into chat.
2. Add `--auth` only to scans that should use this session. The dedicated login file is bound to the configured origin, including its port. It lives in `.frontend-chaos/session/state.json`, with a local Git ignore rule and owner-only permissions on POSIX. Treat it as a credential. A saved cookie alone cannot prove a successful login.
3. Run `npx frontend-chaos login /sign-in --replace` to refresh. The verified path and marker are remembered locally for the same origin and sign-in path without a query. Use a query-free verification path. Use `--manual` to open the protected route yourself and type `save`. Without a stored check or `--verify`, login uses manual mode. Run `npx frontend-chaos logout` to remove the local login file. This leaves server sessions and separately supplied Playwright files unchanged.

Login permits same-origin POST form submissions in addition to GET and HEAD. Redirects, third-party sign-in and other origins are blocked. If your flow requires them, use a test state prepared separately in Playwright and pass `--storage-state=.frontend-chaos/auth.json` with a ready marker. The scan itself never forwards POST. A project `storageState` setting applies to ordinary scans. Explicit `--auth` selects the login file instead.

### Test slow responses and retries

```sh
npx frontend-chaos scan /inbox --auth --ready='.inbox-loaded' --trpc=messages.list --slow=1200
npx frontend-chaos scan /products --ready='#products-loaded' --api=/api/products
npx frontend-chaos scan /catalog --ready='#catalog-loaded' --graphql=ListProducts
```

Choose one matching GET request triggered during page load. The scanner waits for the matching response during each layout check. A separate run returns one synthetic HTTP 503 and watches for a matching successful request from the app. `--slow=1200` adds a separate check delaying the first matching request by 1200 ms. The scanner does not issue the retry itself.

| Option                   | Match                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `--api=/api/products`    | Exact GET path including query string, successful HTTP status                                                                        |
| `--trpc=messages.list`   | Procedure under `/api/trpc`, including batched GETs. The retry must have the same serialized procedure input and a result with data. |
| `--graphql=ListProducts` | GET to `/graphql` with matching `operationName` and query parameters, non-null data and no GraphQL errors                            |
| `--endpoint=/custom`     | Override the tRPC prefix or GraphQL path                                                                                             |

A fault affects the whole HTTP batch. A repeated procedure name in one tRPC batch is ambiguous and skipped. GraphQL POST, server-side fetching, mutations, and click-triggered requests are outside this scan. Use an explicit scenario for mocked writes and interactive flows. A successful GET and a visible marker verify those observations only. Choose a data-specific marker or assert the final text to check the result users see.

### Read the result

The terminal prints one line per check and the local HTML report path. Each report includes JSON and a breakdown of related measurements. Inspect up to five groups using structural selectors in the matching page state. Dynamic markup can change those selectors across loads.

| Outcome    | Meaning                                                                                                      | Scan exit |
| ---------- | ------------------------------------------------------------------------------------------------------------ | --------- |
| Pass       | Checks completed with no detected mismatch                                                                   | 0         |
| Review     | Layout findings, unmeasured controls, or a text mismatch that did not repeat identically                     | 0         |
| Confirmed  | A declared text mismatch, uncaught exception or high-confidence control finding reproduced in fresh contexts | 1         |
| Incomplete | Blocked page data, missing readiness, navigation, retry evidence or another execution failure                | 2         |

Confirmed defects take precedence in the exit code, then incomplete checks. A layout count is evidence for review. Existing `run` and `suite` commands still enforce their original `maxIssues` and severity thresholds.

```sh
npx frontend-chaos scan /orders --ready='#loaded' --expect='#status' --text='Complete'
npx frontend-chaos scan /orders --profiles=desktop,mobile,expand,rtl,zoom --screenshot --mask='.customer'
npx frontend-chaos scan /orders --ready='#loaded' --plan > orders-plan.json
npx frontend-chaos scan --from=orders-plan.json --json
```

Use an independent readiness marker. Text is checked on ordinary and network runs before any artificial text expansion. Scans keep images of confirmed defects only, unless you add `--screenshot`. Use repeatable `--mask` selectors on every capture. A missing mask makes that check incomplete. Screenshots may contain private page data. Inspect them locally. Plans can include selectors, URLs and expected text, so use synthetic inputs. `--timeout=15000` controls individual waits in milliseconds, up to 30000. A scan plan is separate from the lower-level scenario format used by `run` and `replay`.

### Ask Cursor, Claude Code or Codex

After setup, restart the editor and try a short request.

> Test the alerts page.

In Cursor and Claude Code you can also type `/chaos alerts` or `/chaos check checkout on mobile`. The agent looks up the route and ready marker, plans the checks and reports what actually ran. For an authorized protected page the agent can open sign-in and continue after browser verification. If the route or permission is unclear, expect a focused question.

### Cursor modes in 1.1.0

Full Cursor setup installs `.cursor/rules/frontend-chaos.mdc`. Choose a mode with `init` or `update`. A subsequent update keeps the selected mode.

| Mode                | When to use it                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `natural` (default) | Ask for browser checks in ordinary language. The rule guides tool selection. The model still decides which tools to call. |
| `explicit`          | Tell the agent to wait for `/chaos` or an explicit Frontend Chaos request.                                                |
| `automatic`         | Use natural requests and ask the agent to verify after relevant frontend edits.                                           |

```sh
pnpm exec frontend-chaos update --agent=cursor --cursor-mode=automatic --dry-run
pnpm exec frontend-chaos update --agent=cursor --cursor-mode=automatic
```

Automatic mode adds `afterFileEdit` and `stop` entries in `.cursor/hooks.json`. It requests one follow-up for a completed generation with matching file edits. This is a prompt, not a blocking gate. Shell-only edits may be missed. An empty marker under `.frontend-chaos/cursor` records the hashed conversation and generation IDs. The hook stores no source text or file path. Switching to natural or explicit removes the managed hook entries. Review customized files flagged by the CLI. Restart Cursor after changing modes.

Your coding agent supplies the reasoning and the local tools validate and execute its plan. `chaos_plan` can infer a single unambiguous data-testid, tRPC read or named GraphQL query from an optional sanitized excerpt. Verify each inference. Pass only the returned `input` object to `chaos_scan`. For a CLI-only agent, use `scan --plan` and `scan --from`. No script is needed.

## Local projects and HTTPS

Run setup at the repository root. It looks for a frontend in `apps/web`, the root package, then other `apps/*` or `packages/*` directories. Use `--app=apps/site` to choose explicitly. The dev script can supply a port and HTTPS flag. The wizard never runs that script.

For a development hostname already mapped to loopback, preview the setup below. Substitute your actual origin, public CA file and a route that loads directly. Remove `--dry-run` to apply.

```sh
npx frontend-chaos init --agent=cursor --app=apps/web --dry-run \
  --origin=https://app.example.test:3000 --ca=certs/dev-ca.crt --start-path=/sign-in
```

Next.js apps, nested apps, explicit origins, a CA, a saved session or a start path trigger config creation. Use `--write-config` for a simple localhost app. You can also create `frontend-chaos.config.ts` manually alongside the root package.json.

```ts
export default {
  app: "apps/web",
  origin: "https://app.example.test:3000",
  caFile: "certs/dev-ca.crt",
  startPath: "/sign-in",
  // nextDebug: true,
  // allowOrigins: ["https://api.example.test:8000"],
  // screenshots: "off",
  // storageState: ".frontend-chaos/auth.json",
};
```

Use one static object literal. Comments and trailing commas work. Imports, expressions and environment lookups are unsupported. Edit an existing file directly. The wizard preserves existing scenarios. Change their `path` separately because `startPath` only affects newly generated starters.

```sh
npx frontend-chaos doctor --offline
npx frontend-chaos suite chaos
npx frontend-chaos run chaos/mobile-layout.json
```

**Next.js development builds.** If the server returns HTML but React leaves placeholders on screen, Next.js 16.4 may be waiting for its React debug stream. Set `nextDebug: true` in the project config, or add `--next-debug` on first setup. Restart MCP and verify a control that appears only after hydration. Setup and project loading detect a Next.js dependency and enable it automatically. Use `--no-next-debug` on first setup or `nextDebug: false` in config to opt out. It receives matching React debug frames from the local `/_next/hmr` endpoint using the same loopback and certificate checks. Browser cookies and client messages are omitted. Application sockets and live reload stay blocked. Use it only with trusted development servers.

Launch CLI and MCP from this directory. Restart the editor after config changes and check `chaos_catalog`. The project origin takes precedence over MCP's `CHAOS_ORIGIN`. An explicit CLI origin must match. Doctor checks configuration and name resolution. Run a scenario to check the live app and TLS handshake.

- Every resolved address must be loopback. Project requests use a verified address and preserve the hostname for TLS. Supply a public PEM CA certificate for a private issuer. Certificate verification stays enabled. Files must be inside the project.
- Use a disposable test account. Save Playwright state locally with `await context.storageState({ path: ".frontend-chaos/auth.json" })` after signing in. Keep this directory ignored in Git. Enable the commented setting above or pass `--storage-state=.frontend-chaos/auth.json` on first setup. Review the config before starting MCP. Never share the state file with an agent.
- Only active cookies for the matching hostname and storage for the exact origin are loaded. Cookies are host scoped across ports. Start each run at a direct route with synthetic data. Traces are disabled with saved state. Screenshots and assertion text may still reveal page data.
- Project forwarding buffers same-origin GET and HEAD responses. Redirects, live sockets and writes to the server are blocked. Use mocks for writes and synthetic streams for streaming tests. For a login redirect, choose the sign-in page or provide a valid test session.
- For SDK use, import `readProject` and `createLocalPage` from `frontend-chaos/project`, pass the config to `await createLocalPage(browser, config)`, then use `runScenario(page, config.origin, plan)` and close the page. Exported tests do not embed credentials or certificate settings. Ordinary SDK pages, standalone exports and the extension retain their existing localhost restrictions.

## Check and update an existing setup

**Cursor upgrades.** Run `npx frontend-chaos update --agent=cursor --dry-run` to preview the change. Remove `--dry-run` to sync skills and rotate a recognized local server key, including legacy aliases such as `frontend-chaos-v08`. Approve the new entry in Cursor and verify `chaos_plan` and `chaos_scan` in a fresh agent chat. Repeating the update keeps the same key. If discovery is stale, run `npx frontend-chaos update --agent=cursor --refresh-mcp` to force a new identifier. Custom commands, disabled entries and ambiguous registrations require manual review. Update preserves the launch arguments, environment and comments.

Doctor checks a fresh stdio connection and looks for the two tool descriptors in the standard local Cursor project index. That index can be missing or stale. Only the editor can confirm what its live chat sees.

From the directory containing your app's package.json, run

```sh
npx frontend-chaos doctor
npx frontend-chaos update --dry-run
npx frontend-chaos update
npx frontend-chaos doctor
```

**Upgrading from 0.4.1 or earlier?** Those versions predate both commands. For npm or pnpm projects with a local dev dependency, run `npx frontend-chaos@latest update --latest` once. Alternatively, upgrade with your own package manager, then run `npx frontend-chaos update`. Restart the editor after changes.

### What doctor checks

- Compares the running CLI and local package versions. Checks npm for a newer release and looks for the Playwright Chromium executable. Browser presence alone does not verify launch or system dependencies.
- Compares installed instructions, references, examples and scenarios with the bundled files. Checks the separate `/chaos` shortcut for Claude Code and Cursor.
- Reads project MCP configurations for Claude Code, Cursor and Codex. For the standard local Node command, starts a temporary stdio server and verifies its identity, version, tools and catalog origin. Custom launch commands are never run. The probe uses the configured loopback origin and does not forward arbitrary configuration environment variables.
- A successful probe describes a new server process. Check your editor's active tool list after restarting. Doctor does not connect to the editor or your app, or run scenarios.

### Command options

| Command                                          | Behavior                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `npx frontend-chaos doctor --agent=cursor`       | Check only the Cursor setup, including missing files                                                               |
| `npx frontend-chaos doctor --offline --json`     | Skip npm lookup and emit structured results for CI                                                                 |
| `npx frontend-chaos update --dry-run`            | Preview skill and Cursor registration changes without writing files                                                |
| `npx frontend-chaos update --agent=claude,codex` | Sync selected clients, creating missing skill directories                                                          |
| `npx frontend-chaos update --latest`             | Upgrade the local npm or pnpm dev dependency and lockfile if a newer public version is available, then sync skills |

Plain `update` works offline with the installed version. It refreshes known unmodified copies, restores missing bundled files and leaves customized files alone. A customized SKILL.md protects the whole skill directory. Review warnings manually. No files are deleted. For Cursor, update rotates the generated project server identifier to the installed version. Claude Code and Codex MCP configurations, app scenarios under `chaos/`, saved runs and standalone exports stay untouched. To update an exported test, regenerate it under a new filename and verify the assertion. Reload unpacked extensions separately.

Use `--latest --dry-run` to preview a dependency upgrade. If the new package is not installed yet, the preview describes the upgrade only. For Yarn, Bun or custom workspace layouts, update the package separately first. Use these commands in trusted projects.

If a project has the skill but no MCP server, `update` and `doctor` print the `init` command that adds it. Doctor exits 1 on setup failures, including missing or outdated files, invalid configuration or a failed handshake. Warnings such as manual customizations, optional MCP setup and unavailable version information do not fail the check. Invalid arguments and command execution failures exit 2.

## Claude Code in five minutes

### 1. Install in your project

For the bundled playground walkthrough, use a disposable directory with a package.json and run

```sh
npx frontend-chaos init --agent=claude --origin=http://127.0.0.1:4173
```

For your own application, use its local origin instead and skip to step 4. If you already completed setup, keep your existing registration. The [skill](skills/frontend-chaos/SKILL.md) adds the manual `/chaos` shortcut.

**Skill only:** the agent can use the CLI without MCP. Start your app, open Claude Code with `claude`, and enter this prompt, replacing the origin and feature as needed.

```text
/chaos diff Review my changed search component at http://localhost:3000.
Use synthetic responses. Reproduce any stale result twice.
Save a failing standalone Playwright test. Do not edit application code yet.
```

**Skill + MCP:** use the configured server to control each request interactively. The skill explains what to test. The server provides browser tools.

### 2. Connect MCP to a known example

In terminal A, start the included playground and leave it running.

```sh
npx frontend-chaos serve
```

In terminal B, from the same project:

```sh
claude mcp list
claude
```

Look for **Connected**. Inside Claude Code, use `/mcp` to inspect the server. A connection proves the protocol handshake. The first browser run also needs Chromium and a reachable app. Review tool approvals in your client.

### 3. Try this prompt in Claude Code

```text
/chaos Use frontend-chaos MCP. Check chaos_catalog and confirm the origin is
http://127.0.0.1:4173. Load race-broken with chaos_example and pass the
returned scenario to chaos_run. Replay its dir with chaos_replay.
Show expected vs actual, then run race-fixed as a separate control.
Return a standalone Playwright test for race-broken. Do not modify files.
```

Expected: race-broken fails with expected London and actual Paris. Replay should reproduce Paris. The separate race-fixed component passes. For a real repair, run the **same failing assertion** before and after the code change.

### 4. Connect to your own app

Stop the playground and start your development server. Set `mcpServers.frontend-chaos.env.CHAOS_ORIGIN` in .mcp.json to the exact loopback origin, such as `http://localhost:3000`. Restart Claude Code and verify the origin with chaos_catalog. Each server is bound to one origin.

| Prompt inside Claude Code                                             | Intent                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------ |
| `/chaos`                                                              | Read the diff and choose a relevant interaction        |
| `/chaos race Test the product search`                                 | Hold both requests and deliver the newest first        |
| `/chaos network Test checkout with a mocked 503`                      | Check retry, rollback or error UI without a real write |
| `/chaos ui Stress the cart at 375px with longer names and RTL`        | Review layout warnings                                 |
| `/chaos replay .frontend-chaos/RUN`                                   | Ask the agent to reproduce a saved result              |
| `/chaos fix Repair the confirmed failure and rerun the original test` | Request an agent edit and verification                 |
| `/chaos report Summarize this run and list missing coverage`          | Review evidence                                        |

These are natural-language skill instructions. The agent reasons about source code and makes any requested edits. The server has no source-editing tool. If the shortcut is unavailable use `/frontend-chaos` or ask Claude to read the installed SKILL.md. See [Claude skills](https://code.claude.com/docs/en/skills) and [MCP configuration](https://code.claude.com/docs/en/mcp).

## Other clients

These manual alternatives are for skill-only installations. Skip them if the wizard already configured the client.

Run `npx frontend-chaos init cursor` for .cursor/skills, `init codex` (or `init agents`) for .agents/skills, or `init all` to install all three layouts and skip already installed skills. Ask your agent to use the frontend-chaos skill. Slash command names vary by client.

**Cursor** · Merge this entry into your project's .cursor/mcp.json, replacing the absolute path. Do not replace other servers.

```json
{
  "mcpServers": {
    "frontend-chaos": {
      "command": "node",
      "args": [
        "/absolute/path/to/app/node_modules/frontend-chaos/src/cli.js",
        "mcp"
      ],
      "env": { "CHAOS_ORIGIN": "http://localhost:3000" }
    }
  }
}
```

**Codex** · Run from your project root. Check the scope of your Codex configuration before sharing it. Avoid committing machine-specific absolute paths.

```sh
codex mcp add frontend-chaos --env CHAOS_ORIGIN=http://localhost:3000 -- node "$PWD/node_modules/frontend-chaos/src/cli.js" mcp
codex mcp list
```

**Other stdio clients** · Launch `node /absolute/path/to/frontend-chaos/src/cli.js mcp` with CHAOS_ORIGIN set. Stdout carries protocol messages. No port, HTTP MCP endpoint or separate daemon is needed. Evidence is saved relative to the process working directory.

## MCP tool reference

| Tool                   | Arguments and behavior                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| chaos_verify_change    | Optional pages, base, scenarios, checklist, plan and rerun. Returns PASS, FAIL or INCOMPLETE for the current change           |
| chaos_checklist        | action show or propose, with request and items. Asks the user to approve the list                                             |
| chaos_plan             | Path, optional sanitized source, ready selector, profiles, checks and network options. Generates scan input without execution |
| chaos_login            | Open local sign-in, verify a protected marker, wait, check status or cancel. Credentials stay in the browser.                 |
| chaos_scan             | Validated scan input. Runs checks and returns local evidence paths and grouped results                                        |
| chaos_suggest          | source, a sanitized code excerpt. Returns risk hints without reading files                                                    |
| chaos_catalog          | No arguments. Origin, example names and input JSON Schema                                                                     |
| chaos_example          | name, such as race-broken or pending. Returns the scenario                                                                    |
| chaos_run              | scenario and optional screenshot boolean. Returns status, timeline and dir                                                    |
| chaos_replay           | dir from this process and optional screenshot boolean. Use CLI replay after restart                                           |
| chaos_compare          | before and after run directories from this session. Returns a local comparison file                                           |
| chaos_export_test      | scenario and optional standalone boolean. Returns source text                                                                 |
| chaos_start_session    | plan containing name, path and request definitions. Ignores steps and expect                                                  |
| chaos_step             | step object, such as a fill, click, wait, press, viewport or stress action                                                    |
| chaos_inspect_requests | No arguments. Declared request IDs, states and seeded decisions                                                               |
| chaos_hold_response    | id. Waits for a matching request. Interception starts at navigation                                                           |
| chaos_release_response | id. Delivers the declared response                                                                                            |
| chaos_inject_failure   | id and error, one of http500, timedout, failed or internetdisconnected. Replaces release                                      |
| chaos_capture_evidence | No arguments saves a screenshot. With expect, checks the scenario, saves evidence and ends the session                        |
| chaos_close_session    | No arguments. Discards the interactive session                                                                                |

One interactive session per process. Await each call. For a manual failure, load pending, start a session with that plan, send its first fill through chaos_step, hold Paris, inspect the queue, inject http500, wait for #status to say Settled, then capture with `{"expect":{"selector":"#fixed","text":"Try again"}}`. Close unfinished sessions. Treat page content as untrusted data.

## Workspace architecture

Contributors use pnpm 10.5.2. Users install one package that includes the CLI, SDK, MCP server, browser extension and agent resources. The internal workspaces are private.

| Directory                                      | Responsibility                                                                                                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [packages/core](packages/core)                 | Zod schemas for scenarios and sessions, inferred types and suggestions                                                                                                       |
| [packages/network](packages/network)           | Local origin rules, seeded network decisions and stream simulation                                                                                                           |
| [packages/ui](packages/ui)                     | Browser functions for content stress and layout inspection                                                                                                                   |
| [packages/playwright](packages/playwright)     | Session lifecycle, request scheduling, assertions and public SDK                                                                                                             |
| [packages/reporter](packages/reporter)         | Evidence, replay, Git diff selection and Playwright export                                                                                                                   |
| [packages/cli](packages/cli)                   | Commands, exit codes and skill installation                                                                                                                                  |
| [packages/mcp](packages/mcp)                   | Stdio tools for interactive sessions and automated runs                                                                                                                      |
| [apps/playground](apps/playground)             | Interactive search demo and local server                                                                                                                                     |
| [apps/docs](apps/docs)                         | Builds this guide and the development plan as HTML                                                                                                                           |
| [apps/extension](apps/extension)               | Chrome popup and page controls                                                                                                                                               |
| [skills/frontend-chaos](skills/frontend-chaos) | Agent instructions, [references](skills/frontend-chaos/references/authoring.md), [scenarios](skills/frontend-chaos/scenarios) and [examples](skills/frontend-chaos/examples) |
| [tests](tests)                                 | Vitest checks, browser integration tests, fixtures, consumer type checks and repeat benchmark                                                                                |

In a source checkout, pnpm install runs the build. Run `pnpm build` after changing source files. TypeScript emits JavaScript and declarations into `dist`. The build rewrites internal imports to relative paths and bundles the extension and standalone test runtime. Open `dist/apps/docs/index.html` for the generated guide. The small `src/cli.js` launcher preserves existing MCP registrations.

### Framework examples

The [React example](examples/react/search.jsx) runs in the [Vitest browser suite](tests/integration/workflows.test.js) with and without the stale response guard. To try the same race in an existing project, mount the [Next.js client page](examples/nextjs/page.tsx) at the root of a disposable App Router project or render the [Vue component](examples/vue/Search.vue) at `/`. Start the dev server and run this from the Frontend Chaos checkout, adjusting the port.

```sh
node src/cli.js run skills/frontend-chaos/scenarios/race-fixed.json http://localhost:3000
```

Playwright supplies both search responses. London must remain visible after Paris arrives. The Next.js and Vue files are component examples and require their own framework development server.

## CLI reference

For a standalone checkout:

```sh
git clone https://github.com/celljuke/frontend-chaos.git
cd frontend-chaos
corepack enable
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm run demo
```

The demo runs seven checks on an ephemeral server. It exits successfully only if the deliberately broken result is Paris and all controls pass. For replay, use a persistent server. Run `pnpm run playground` in a second terminal. Open [the demo](http://127.0.0.1:4173) and click **Run the race**.

```sh
node src/cli.js schema
node src/cli.js list skills/frontend-chaos/scenarios
node src/cli.js check skills/frontend-chaos/scenarios/race-broken.json
node src/cli.js run skills/frontend-chaos/scenarios/race-broken.json http://127.0.0.1:4173 --trace
# The deliberate failure exits 1. Substitute the printed directory below.
node src/cli.js report .frontend-chaos/RUN
node src/cli.js replay .frontend-chaos/RUN http://127.0.0.1:4173
npx playwright show-trace .frontend-chaos/RUN/trace.zip
node src/cli.js export skills/frontend-chaos/scenarios/race-fixed.json fixed.spec.mjs --standalone
npx playwright test fixed.spec.mjs
```

In an installed project use `npx frontend-chaos` in place of `node src/cli.js`. Copy example files from node_modules/frontend-chaos/skills/frontend-chaos/scenarios into your own directory before editing. The full suite includes an intentional failure. Use demo for the library self-check.

## Write a scenario for your app

Start with [two overlapping requests](skills/frontend-chaos/scenarios/race-broken.json). A single retry example is below. It runs against the included /fixture route. Save it as chaos/retry.json and run `npx frontend-chaos run chaos/retry.json http://127.0.0.1:4173`.

```json
{
  "name": "save-retry",
  "path": "/fixture",
  "files": ["src/Save.tsx", "src/api/"],
  "requests": [
    {
      "id": "one",
      "method": "POST",
      "url": "/save",
      "response": { "kind": "json", "status": 503, "body": {} }
    },
    {
      "id": "two",
      "method": "POST",
      "url": "/save",
      "delayMs": 150,
      "response": { "kind": "json", "body": {} }
    }
  ],
  "steps": [
    { "op": "click", "selector": "#retry" },
    { "op": "hold", "id": "one" },
    { "op": "release", "id": "one" },
    { "op": "hold", "id": "two" },
    { "op": "release", "id": "two" },
    { "op": "wait", "selector": "#out", "text": "saved" }
  ],
  "expect": { "url": "/save", "method": "POST", "count": 2 }
}
```

- Match exact same-origin paths including query order. Assign a unique ID per occurrence. GET is the default. POST, PUT, PATCH and DELETE are mocked only. A response can be json, abort or pass (forward the held local GET on release). Use an abort error of failed, timedout or internetdisconnected. An aborted request simulates a browser error. To exercise an actual client deadline use a held request, a client timeout and a cancelled step.
- Each declared request is intercepted automatically. Every hold must be paired with release or cancelled. Wait for an independent UI signal between releases. For example, show London before releasing Paris, then wait until both operations settle. Never wait for the final assertion itself.
- Optional request fields delayMs and jitterMs add a fixed and a seeded random delay on release. failureRate ranges from 0 to 1. A seeded failure aborts instead of delivering the configured reply. The scenario seed defaults to 42. Releases run sequentially. To reverse order, put the newer release first.
- Steps also include fill (selector and value), press (selector and key), click (selector), wait (selector and exact trimmed text), viewport (width and height) and stress (selector and profile). timeoutMs defaults to 4000 per action or wait. Explicit delays are separate.
- Choose one final assertion: exact trimmed visible text, count of requests for a method and URL, or maximum layout warnings. Extra undeclared repeats of a configured request are blocked. Use a count assertion to detect duplicates.
- See [pending](skills/frontend-chaos/scenarios/pending.json), [empty](skills/frontend-chaos/scenarios/empty.json), [HTTP 500](skills/frontend-chaos/scenarios/http-500.json), [offline](skills/frontend-chaos/scenarios/offline.json) and [timeout](skills/frontend-chaos/scenarios/timeout.json).

## Streaming, sockets and uploads

For a chat UI, add a streams array at the top of a scenario. This fixture wraps matching browser fetch calls and returns a text/event-stream Response. Messages are raw strings. Include any SSE delimiters or JSON framing the app expects. Set interrupt to true to error after the final chunk. The fixture bypasses the backend and does not count as an HTTP rule.

```json
{
  "name": "partial-chat",
  "path": "/fixture",
  "streams": [
    {
      "url": "/chat",
      "messages": ["hello", "!"],
      "intervalMs": 30,
      "interrupt": true
    }
  ],
  "steps": [
    { "op": "click", "selector": "#chat" },
    { "op": "wait", "selector": "#out", "text": "hello! [interrupted]" }
  ],
  "expect": { "selector": "#out", "text": "hello! [interrupted]" }
}
```

This example checks delivery of the fixture. In a product test, wait for an independent completion signal and assert the rendered fallback separately.

- **Sockets** use the same shape under sockets. On /fixture click #ws with url /events and messages ["a","a"]. With interrupt enabled the expected #out is "aa [closed]". A page-level mock sends these messages on each connection and closes with code 1011. No real socket connects.
- **Uploads** use a step such as {"op":"upload","selector":"#file","name":"notes.txt","bytes":1024,"mime":"text/plain"}. The synthetic buffer contains only the letter A. Maximum size is 10 MiB. No local file is read.
- Always use a fresh page per scenario. Stream scripts and WebSocket routes stay registered for that page's lifetime. Browser fetch streams do not emulate native EventSource or server-side streaming.

## UI stress and layout checks

```json
{
  "name": "mobile-labels",
  "path": "/",
  "steps": [
    { "op": "viewport", "width": 340, "height": 650 },
    { "op": "stress", "selector": "h1", "profile": "names" }
  ],
  "expect": { "selector": "body", "maxIssues": 0 }
}
```

Profiles include expand (roughly 60% more text), names (80 characters), numbers, rtl, zoom (double font sizes), images, empty and chaos (combined). Apply names to a specific label. These are DOM mutations, so a framework rerender can replace them. The scanner flags overflow, clipping, off-screen elements, broken images, hidden controls and overlapping sibling controls. Review warnings visually. Intentional clipping, hidden controls and carousels can produce false positives. This is not an accessibility certification.

### Interpret a layout report

The scanner records each observation in `issues`. The `groups` section combines related horizontal overflow along a DOM branch and suggests a CSS check. These are likely causes. Inspect the actual element before editing. Counts use individual measurements, so a single CSS fix can clear several findings.

| Severity | Findings                                                            |
| -------- | ------------------------------------------------------------------- |
| Error    | Horizontal overflow, clipping, invisible controls and broken images |
| Warning  | Off-screen placement and overlapping sibling controls               |

For exploratory measurements, use `scan`. For assertions start at `maxIssues: 0` and justify any allowance against a reviewed baseline. Version 0.9 rejects layout budgets above 100, including old discovery scenarios using 10000. Request count assertions have their own limit. Recreate exploratory runs as scan plans instead of reducing an arbitrary budget until validation succeeds.

By default `maxIssues` counts both levels. To count only errors, use `{ "selector": "body", "maxIssues": 0, "minSeverity": "error" }`. The raw issues, warning count and suggestions remain visible. Choose the threshold before testing a repair.

The scanner skips invisible-control findings for controls without a layout rectangle, such as a responsive menu under `display: none`. It still flags rendered controls with zero dimensions, zero opacity or hidden visibility. Check separately that required controls exist at each viewport. A wide child reachable inside an on-screen horizontal scroller is allowed. Off-screen containers, clipped content and positioned elements that may escape the scroller still need review. A group combines related measurements and can contain several findings.

When elements extend past the screen, the report includes `viewport.count`, `viewport.groups` and `viewport.reasons`. Review the groups first. A single panel can put dozens of descendants outside the viewport. Each reason describes where the scanner stopped checking scroll reachability. For positioned or transformed rows, verify reachability visually. These measurements do not establish how many fixes are needed.

Long values scroll within native single-line text fields. The scanner ignores this internal horizontal overflow while still checking the control's outer bounds. Preserve native roles, keyboard behavior and form submission. Check text wrapping, grid or flex minimum widths and parent constraints first. Keep the original assertions.

### Compare a repair visually

Use synthetic data. Capture a screenshot on each run to include passing states. Failed checks already request screenshots. Copy the `dir` values printed by the commands below in place of BEFORE and AFTER.

```sh
npx frontend-chaos run chaos/mobile-layout.json http://localhost:3000 --screenshot
# Apply the repair, then rerun the saved scenario.
npx frontend-chaos replay .frontend-chaos/BEFORE http://localhost:3000 --screenshot
npx frontend-chaos compare .frontend-chaos/BEFORE .frontend-chaos/AFTER
```

Open the returned `comparison.html` locally. It displays outcomes, expected and actual values, findings, and available screenshots side by side. Missing images are labeled. The report checks that both saved plans match, including masks, seed and assertion. Origins may differ so you can compare two local builds. Compare the same browser and runner versions for consistent measurements. The report provides a visual review, without pixel matching.

With MCP, request `screenshot: true` on `chaos_run` and `chaos_replay`, then call `chaos_compare` with both directories from the same server session. Use the CLI across sessions. Screenshot masks apply to the images only. Comparison files embed images and can include sensitive text, so keep them private.

## Chrome extension

Open chrome://extensions, enable Developer mode and choose **Load unpacked**. Select the built directory `dist/apps/extension` in a checkout or `node_modules/frontend-chaos/dist/apps/extension` in your app. The [TypeScript source](apps/extension) needs a build first. No store install or persistent host permissions are needed.

1. Open the local playground. Click the extension, enter /search and choose **Hold responses**.
2. Run the race in the page. Reopen the popup after the requests complete and click **Refresh**. Release #2, then #1, or choose **Release newest first**.
3. Select **Release & stop**. Try a CSS selector such as h1 with the names profile, then **Scan**. Reload to undo DOM changes.

This manual panel wraps subsequent matching fetch GETs on loopback tabs. The backend still receives these requests. It cannot intercept XHR, cached fetch references or workers. Reverse release uses a short delay for inspection. Use the runner for deterministic barriers.

## TypeScript and Playwright

```ts
import { test, expect } from "@playwright/test";
import { runScenario, parseScenario } from "frontend-chaos";
import { readFileSync } from "node:fs";

test.use({ serviceWorkers: "block" });
test("search keeps latest results", async ({ page }) => {
  const plan = parseScenario(
    JSON.parse(readFileSync("chaos/search.json", "utf8")),
  );
  const report = await runScenario(page, "http://localhost:3000", plan);
  expect(report.status, JSON.stringify(report)).toBe("pass");
});
```

For manual control call startSession(page, origin, plan), await session.step(action), inspect session.summary(), then await session.check(assertion). Always await session.close() in finally. The caller owns its page and context. SDK and exported tests use page-level routing. Unlike CLI isolation, the caller must handle redirects, WebSockets and other pages. See [types](packages/playwright/src/index.ts) and [React example](examples/react/search.jsx).

Default export imports frontend-chaos. With `--standalone`, common text assertions with mocked responses produce a short native Playwright test. Layout, stream, cancellation, timing and other advanced cases embed the runtime to preserve their behavior. Existing standalone files retain the old scanner. Regenerate them under a new filename after upgrading and compare the assertions before replacing them. Both require @playwright/test, default to http://127.0.0.1:4173 and accept CHAOS_ORIGIN. A real repair should change the implementation, leaving the original test intact.

## CI and diff selection

```sh
npx frontend-chaos diff chaos origin/main
npx frontend-chaos suite chaos http://127.0.0.1:3000 --diff=origin/main --summary
```

Fetch the base branch and enough history for a merge base. Start your app first. Each directory contains only top-level scenario JSON files. Use files entries for exact paths or directory prefixes ending in /. Diff includes tracked changes and untracked, nonignored files. HEAD compares the working tree with HEAD. A branch uses the merge base. Selection uses explicit mappings, not an inferred dependency graph. Review unmapped files. Suggestions use patterns in the changed JS, TS, CSS, Vue or Svelte files up to 500 KiB. They help the agent identify missing scenarios. They do not generate selectors or silently expand the suite. Omit --diff to run everything. --summary writes a GitHub step summary when GITHUB_STEP_SUMMARY exists. [Example CI](.github/workflows/test.yml).

| Exit | Meaning                                            |
| ---- | -------------------------------------------------- |
| 0    | All selected assertions passed                     |
| 1    | At least one mismatch                              |
| 2    | Incomplete setup, runtime error or empty selection |

A timeout waiting for a selector is inconclusive. Reports include events, relative timing, browser version, seed and scenario fingerprint. Inspect .frontend-chaos/RUN/report.html or report.json and a failure screenshot when available. Replay uses the current app and saved scenario, not the old build or database. Changed fixtures require a new run.

## Privacy, limits and troubleshooting

- Keep evidence local. Screenshots, traces, fixture JSON and error messages may contain sensitive data. Use mask with an array of screenshot selectors. This does not redact text reports. --trace is opt-in and cannot be combined with masks. Your coding agent may transmit tool output according to its own settings.
- **Browser missing:** install the matching Playwright Chromium build. On supported Linux runners use `npx playwright@1.58.2 install --with-deps chromium`.
- **Missing request:** check hostname, method, query order, debounce, navigation and cancellation. A hold must follow the triggering action. An SSR-only request never enters the browser.
- **MCP connected but no results:** check chaos_catalog, start the app and verify its exact origin. Check that the server process has a writable working directory.
- **Scope:** Chromium, HTTP scenarios, simulated browser streams and DOM checks. No production recording, hosted execution, automated code changes by the server or cross-browser guarantee.

## Contributing

Run `pnpm build`, `pnpm typecheck`, `pnpm test`, `bash tests/smoke.sh` and `pnpm run repeat` (50 runs per search implementation). Use port 4173 for the smoke checks. Submit a minimal synthetic case and a passing control. [MIT](LICENSE).
