# Resilience campaigns

A campaign starts with one trusted scenario. It runs the original and each variant in a fresh page at least twice, saves evidence locally, and exports standalone Playwright specs for reproducible assertion failures. The coding agent edits application code. Frontend Chaos verifies the repair with the same scenario, fixtures and assertions.

Try the [search experiment](../examples/resilience.json) from a source checkout with the playground running in another terminal (`pnpm playground`). The unguarded search should fail. The example waits for the newer response before releasing the stale one.

```sh
node src/cli.js explore examples/resilience.json --plan
node src/cli.js explore examples/resilience.json http://127.0.0.1:4173
# After repairing the application, substitute the original campaign directory.
node src/cli.js explore examples/resilience.json http://127.0.0.1:4173 --baseline=.frontend-chaos/explore-ID
```

## Protected campaigns and tRPC

Preview [the protected list example](../examples/authenticated.json) with `frontend-chaos explore examples/authenticated.json --plan`. It expands to 17 cases and 34 trials. Adapt its synthetic data, selectors and path to your own development app. Use `frontend-chaos login` with a disposable account before executing. Set `auth: true` in the matrix to use the origin-bound local session. A wait without text accepts the first visible match. Use a marker found only on the protected page. For an authenticated regression export, set CHAOS_STORAGE_STATE to an isolated Playwright session. Keep session files out of Git.

Scan rows expose observed same-origin GET procedure names under `trpcReads`. For a dynamic request use `{"id":"items","url":"/api/trpc","trpc":"messages.list","response":{"kind":"json","body":{"result":{"data":[]}}}}`. Supply a single wire envelope matching the app transformer. The runner discovers input and batch position at runtime. Retries must match the original serialized input. A mixed JSON batch forwards only sibling reads, restores their positions and uses HTTP 207 for a procedure error. Single requests receive the requested HTTP status. Transport aborts and invalid JSON affect the entire batch. Choose one target per batch. Keep synthetic fixtures free of private values.

After restarting MCP, pass the previous local scan directory as `compare` to `chaos_scan` with identical inputs. The same compatibility checks apply as on the CLI. The screenshot masks include images in recognized list rows. Verify masks before sharing captures.

## Read campaign evidence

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

## Experiment options

- A layout assertion (`maxIssues` or `maxControlIssues`) with no other variants explores five widths and four profiles by default. The original case is always retained. Explicit matrices cannot override a scenario viewport.
- `faults` takes entries such as `{"kind":"retry","id":"get","status":503,"failures":2}`, `{"kind":"delay","id":"get","ms":800}`, `{"kind":"http","id":"get","status":429}`, `{"kind":"abort","id":"get","error":"timedout"}` or `{"kind":"invalid-json","id":"get"}`. Retry inserts up to five failed responses before a successful JSON fixture. The app must issue the matching GETs.
- `{"kind":"race","ids":["a","b"],"order":"reverse"}` varies adjacent release steps for previously held requests. Choose forward, reverse or concurrent. Concurrent release starts all timers together. Browser render order can still vary. Use explicit waits between releases for a precise UI ordering guarantee.
- `mutations` takes entries such as `{"kind":"remove","id":"get","path":["items",0,"name"]}`. Paths use string object keys and numeric array indices. Other kinds include null, empty, wrong-type, unicode, long, duplicate, reverse, extreme and replace (with a JSON value). `autoPayloads: true` tries up to twelve mutations on supplied fixture bodies. Never put private data in a fixture.
- Faults and payload mutations are independent of the width/profile matrix. The runner rejects oversized plans before execution. The default limit is 32 cases, extendable to 64, each with 2–4 repeats. An unchanged oracle must make sense for every variant. An intentional error message needs its own scenario.
- Use `chaos_explore` with `matrix` to preview in MCP. Add `execute: true` to run. Pass its directory as `baseline` to `chaos_verify_exploration` in the same server session. SDK helpers `explore`, `mutate` and `schedule` generate plans for `runScenario`.

## Evidence and CI

Inspect `campaign.json`, each trial's report, and comparison HTML. A verified repair requires a stable failure before, all passes after, and no ambiguous baseline checks. An already green baseline cannot prove a fix. CLI exit codes are 0 for success, 1 for stable failures and 2 for incomplete, intermittent, unverified or invalid checks. Run the generated spec against both revisions before adopting it in CI. Set a loopback CHAOS_ORIGIN, BASE_URL or Playwright baseURL. Review synthetic fixtures and copy only the selected spec into your suite.

Campaigns keep one image for each failing case. Set `screenshot` to true to capture every trial. Screenshot masks include form fields, common avatar images, header images, contact links and explicit private markers. Add selectors to the scenario's mask for app-specific data. Inspect images before sharing. Masking does not sanitize traces, JSON, exported fixture data or arbitrary text. Suppression totals count observations across sampled windows, including possible repeated controls.
