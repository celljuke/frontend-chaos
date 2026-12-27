# Scenarios, exported tests and CI

When someone searches for Paris, then London, what happens if Paris returns last? Frontend Chaos pauses individual requests, delivers controlled responses and checks what the user sees. Run it from a terminal, a coding agent or an existing Playwright suite. No model API key or hosted service is required by the runner.

| Same two requests   | First result | Last response | Final UI             |
| ------------------- | ------------ | ------------- | -------------------- |
| Unguarded component | London       | Paris         | **Paris** (stale)    |
| Latest request only | London       | Paris         | **London** (correct) |

## Write a scenario for your app

Start with [two overlapping requests](../skills/frontend-chaos/scenarios/race-broken.json). A single retry example is below. It runs against the included /fixture route. Save it as chaos/retry.json and run `npx frontend-chaos run chaos/retry.json http://127.0.0.1:4173`.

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

- Match exact same-origin paths including query order. Assign a unique ID per occurrence. GET is the default. POST, PUT, PATCH and DELETE are mocked only. For GraphQL sent as POST, add `"graphql": "SaveOrder"` to a request to match one operation. The other queries on the page then still reach your local server. A response can be json, abort or pass (forward the held local GET on release). Use an abort error of failed, timedout or internetdisconnected. An aborted request simulates a browser error. To exercise an actual client deadline use a held request, a client timeout and a cancelled step.
- Each declared request is intercepted automatically. Every hold must be paired with release or cancelled. Wait for an independent UI signal between releases. For example, show London before releasing Paris, then wait until both operations settle. Never wait for the final assertion itself.
- Optional request fields delayMs and jitterMs add a fixed and a seeded random delay on release. failureRate ranges from 0 to 1. A seeded failure aborts instead of delivering the configured reply. The scenario seed defaults to 42. Releases run sequentially. To reverse order, put the newer release first.
- Steps also include fill (selector and value), press (key and optional selector), click (selector and optional modifiers such as `["Shift"]`), type (text, sent to the focused control), scroll (selector and x or y in pixels), drag (selector, and `to` a selector or `by` x and y), wait (selector and exact trimmed text), viewport (width and height) and stress (selector and profile). timeoutMs defaults to 4000 per action or wait. Explicit delays are separate.
- Requests that would change data are blocked unless you declare them. Set `"writes": "echo"` to answer the others with a made-up success that repeats what was sent. Set `"dialogs": "accept"` to say yes when the page asks “Are you sure?”. Nothing reaches your server either way.
- Choose one final assertion: exact trimmed visible text, count of requests for a method and URL, maximum layout warnings, or [a failed save](#test-a-failed-save). Extra undeclared repeats of a configured request are blocked. Use a count assertion to detect duplicates.
- See [pending](../skills/frontend-chaos/scenarios/pending.json), [empty](../skills/frontend-chaos/scenarios/empty.json), [HTTP 500](../skills/frontend-chaos/scenarios/http-500.json), [offline](../skills/frontend-chaos/scenarios/offline.json) and [timeout](../skills/frontend-chaos/scenarios/timeout.json).

## Test a failed save

A contact form says “Thanks” and the message never left. To catch that, make the request fail and use `failedSave` as the assertion.

```json
{
  "name": "failed-save",
  "path": "/lab/contact/fixed",
  "requests": [
    {
      "id": "send",
      "url": "/lab-contact",
      "method": "POST",
      "response": { "kind": "json", "status": 500, "body": {} }
    }
  ],
  "steps": [
    { "op": "fill", "selector": "[name=message]", "value": "Hello from a test" },
    { "op": "click", "selector": "form button" },
    { "op": "hold", "id": "send" },
    { "op": "release", "id": "send" }
  ],
  "expect": { "failedSave": "send", "success": "#thanks" }
}
```

`success` is what the page shows after a save that worked, as a selector or as text, such as `text=Thanks`. The scenario fails when, after the request failed, any of these is true.

- The success message shows up.
- No error message shows up, or the page keeps loading.
- Text or a choice the user entered is gone. Passwords are not checked. Text that is still readable on the page counts as kept.
- A retry button, such as “Try again”, neither sends the request again nor leads back to the form.

Every repeat of the request fails the same way, so automatic retries are fine. The check waits until they stop, for up to 30 seconds. Error messages are recognized by common English words, by an alert role, or in a browser alert. If the page shows other new text, the result is incomplete until you name the message with `"error": "#selector"`. Use `"retry": "#selector"` for a retry button with an unusual name. That button must send the request again.

The browser only sees the response. If the server answers 200 and the email fails later, this check cannot notice. Test that on the backend.

The scenario above runs against a demo form. Start `npx frontend-chaos serve`, save the scenario as `chaos/failed-save.json` and run it. Then change `fixed` to `broken` in the path to see it fail.

```sh
npx frontend-chaos run chaos/failed-save.json http://127.0.0.1:4173
```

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

| Severity | Findings |
| --- | --- |
| Error | Horizontal overflow, clipping, invisible controls and broken images |
| Warning | Off-screen placement and overlapping sibling controls |

For exploratory measurements, use `scan`. For assertions start at `maxIssues: 0` and justify any allowance against a reviewed baseline. Layout budgets above 100 are rejected. Request count assertions have their own limit. Recreate exploratory runs as scan plans instead of reducing an arbitrary budget until validation succeeds.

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

For manual control call startSession(page, origin, plan), await session.step(action), inspect session.summary(), then await session.check(assertion). Always await session.close() in finally. The caller owns its page and context. SDK and exported tests use page-level routing. Unlike CLI isolation, the caller must handle redirects, WebSockets and other pages. See [types](../packages/playwright/src/index.ts) and [React example](../examples/react/search.jsx).

Default export imports frontend-chaos. With `--standalone`, common text assertions with mocked responses produce a short native Playwright test. Layout, stream, cancellation, timing and other advanced cases embed the runtime to preserve their behavior. Existing standalone files retain the old scanner. Regenerate them under a new filename after upgrading and compare the assertions before replacing them. Both require @playwright/test, default to http://127.0.0.1:4173 and accept CHAOS_ORIGIN. A real repair should change the implementation, leaving the original test intact.

## CI and diff selection

```sh
npx frontend-chaos diff chaos origin/main
npx frontend-chaos suite chaos http://127.0.0.1:3000 --diff=origin/main --summary
```

Fetch the base branch and enough history for a merge base. Start your app first. Each directory contains only top-level scenario JSON files. Use files entries for exact paths or directory prefixes ending in /. Diff includes tracked changes and untracked, nonignored files. HEAD compares the working tree with HEAD. A branch uses the merge base. Selection uses explicit mappings, not an inferred dependency graph. Review unmapped files. Suggestions use patterns in the changed JS, TS, CSS, Vue or Svelte files up to 500 KiB. They help the agent identify missing scenarios. They do not generate selectors or silently expand the suite. Omit --diff to run everything. --summary writes a GitHub step summary when GITHUB_STEP_SUMMARY exists. [Example CI](../.github/workflows/test.yml).

| Exit | Meaning                                            |
| ---- | -------------------------------------------------- |
| 0    | All selected assertions passed                     |
| 1    | At least one mismatch                              |
| 2    | Incomplete setup, runtime error or empty selection |

A timeout waiting for a selector is inconclusive. Reports include events, relative timing, browser version, seed and scenario fingerprint. Inspect .frontend-chaos/RUN/report.html or report.json and a failure screenshot when available. Replay uses the current app and saved scenario, not the old build or database. Changed fixtures require a new run.
