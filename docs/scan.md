# Scan a page

Start the app and use a direct path. For a page that loads asynchronously, choose a visible marker that only appears once the relevant content has rendered. A loading shell or a permanently visible navigation bar is a weak marker.

```sh
npx frontend-chaos scan /products --ready='[data-testid="products-loaded"]'
```

## Responsive checks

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

**Read the report.** The viewport table links to each profile, control warnings and the previous run when supplied. A new width has no baseline. Repeat the same plan with both screenshot sets enabled for a visual comparison. Use synthetic data and repeatable masks. Create a fresh baseline after upgrading, because measurement rules can change. An earlier run with the same plan can contribute widths even if its CSS rule was removed.

**Keep the regression.** Scans with visible controls produce `geometry.spec.mjs.txt` in the local report directory. Review the source before saving it as a Playwright test. It contains the test origin, route and readiness selector, which can be sensitive. Session contents are excluded. Use a local dev dependency on frontend-chaos and @playwright/test. Run from the configured project root.

```sh
mkdir -p tests
cp -i .frontend-chaos/scan-ID/geometry.spec.mjs.txt tests/responsive.spec.mjs
npx playwright test tests/responsive.spec.mjs
```

For routes containing a query, set `CHAOS_PATH` to the original relative route. For a custom session file, set `CHAOS_STORAGE_STATE` to its local path. Keep session files private. Generated tests preserve viewport and stress, check for disappearing controls by type, measure accessible scroll bounds and sample a grid across visible controls for occlusion. Dynamic lists may need a stable fixture. Review intentional overlays and add product-specific assertions for actual keyboard, wheel and submit behavior. Run the test before a repair and rerun the same test after it. Network and incomplete checks do not generate geometry tests.

Expansion repeats complete whitespace-delimited words, including the whole label for a single token. It approximates 60% growth. A transparent native checkbox or radio proxy is ignored only when it is hidden from assistive technology and pointer input, outside the tab order and paired with a visible, matching control in the same form.

## Choose the scope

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

## Test slow responses and retries

```sh
npx frontend-chaos scan /inbox --auth --ready='.inbox-loaded' --trpc=messages.list --slow=1200
npx frontend-chaos scan /products --ready='#products-loaded' --api=/api/products
npx frontend-chaos scan /catalog --ready='#catalog-loaded' --graphql=ListProducts
```

Choose one matching request triggered during page load. The scanner waits for the matching response during each layout check. One separate check returns HTTP 503 every time and looks for an error message once the app stops trying again. Another returns one HTTP 503 and watches for a matching successful request from the app. `--slow=1200` adds a separate check delaying the first matching request by 1200 ms. The scanner does not issue the retry itself.

| Option | Match |
| --- | --- |
| `--api=/api/products` | Exact GET path including query string, successful HTTP status |
| `--trpc=messages.list` | Procedure under `/api/trpc`, including batched GETs. The retry must have the same serialized procedure input and a result with data. |
| `--graphql=ListProducts` | GET or `POST` query to `/graphql` with matching operation name and variables, non-null data and no GraphQL errors |
| `--endpoint=/custom` | Override the tRPC prefix or GraphQL path |

A fault affects the whole HTTP batch. A repeated procedure name in one tRPC batch is ambiguous and skipped. Server-side fetching, mutations and requests that start after a click are outside this scan. `verify` tests [requests after a click](verify.md#clicks-and-forms). Use an explicit scenario for mocked writes and interactive flows. A successful GET and a visible marker verify those observations only. Choose a data-specific marker or assert the final text to check the result users see.

## Network states and fixtures

```sh
npx frontend-chaos scan /inbox --api=/api/messages --ready='#loaded' --slow=3000 --fault=503 --failures=1 --loading='#busy' --error-marker='#error'
```

Use `400,401,403,404,429,500,502,503,504,timeout,offline,empty,invalid,partial` as individual fault choices. The last five simulate a request abort or a synthetic payload. These target matching reads only. The recovery check requires another matching successful GET. Use a scenario for apps that display an error without retrying. Timings are observed intervals between matching requests. Loading and error markers are sampled, so brief states may be missed. A matching request can also come from polling. Use explicit scenarios for cancelled requests, held responses, mocked saves, streams and sockets.

```ts
import { fixture } from "frontend-chaos"
const rows = fixture({
  count: 50, seed: 42,
  fields: { id: "id", title: "long-text", tags: "many-tags", status: "long-label" }
})
await page.route("**/api/messages", route => route.fulfill({json: {items: rows}}))
```

Other field generators include long-name, hash, url, number, empty, null, date and unicode. Map the generated rows to your actual response envelope in a test fixture. The library never imports private production data to infer that envelope.

## Readiness and interrupted scans

A ready marker can match both desktop and mobile elements. Scans, generated geometry tests and login wait for any visible match. Choose a marker that proves data has loaded. Include a visible empty state if an empty result is valid.

```sh
npx frontend-chaos scan /inbox --ready='[data-index], [data-empty]' --depth=deep --ready-failure-limit=3
npx frontend-chaos report scan-ID --json
```

- The default stops after three consecutive readiness failures. A successful check resets the counter. The report lists skipped checks and exits with code 2. Use `--ready-failure-limit=0` to continue through every width, or set `readyFailureLimit` in a plan to an integer from 0 to 20.
- CLI progress goes to stderr. MCP clients that request progress receive notifications. The planned total can grow as CSS breakpoints and new widths are discovered.
- Open `partial.json` while a scan runs or after interruption. It tracks completed checks and the current attempt. Each finished check gets a private `check-<name>.json` file. The report command reads the partial summary until the final report is available. A partial summary cannot serve as a comparison baseline.
- Control patterns group structural targets by symptom, suspected cause and receiver. Repeated rows with different DOM paths stay separate. Control agreement across attempts can differ from the whole check when layout, assets, list or keyboard evidence changes. Review the examples before counting defects.
- Inspect suppressed counts for focus-only navigation and small decorative input icons. Verify keyboard reachability separately.

## Read a report

The summary keeps dedicated delay and retry results separate from layout checks. It prioritizes distinct suspected causes within each confidence tier and avoids duplicate action titles. The full report retains all candidates. Named icon hints include SVG titles, icon identifiers and visually hidden labels. These are best-effort descriptions, not accessibility assertions.

When a fully visible control is obstructed, the scanner tries to center it vertically in scrollable containers and repeats pointer sampling. If the obstruction clears, the geometry records it under `suppressed` as `interception cleared after centering`. The original offsets are restored. This checks pointer geometry without activating a control.

Annotated screenshots use numbered badges and a readable key below the image. A window number refers to a separately sampled part of a virtualized list.

Start with the short version of a completed scan. Replace `scan-ID` with the directory name printed by the scanner.

```sh
npx frontend-chaos report scan-ID --summary
```

The JSON summary gives check counts, skipped and intermittent checks, network outcomes, an example of restored reachability when available, and up to three priority actions. In Cursor, Claude Code or Codex, ask the agent to call `chaos_investigate` with `{"dir":".frontend-chaos/scan-ID","summaryOnly":true}` in the same MCP session. This includes ten candidate defects per page. Pass `offset: 10` for the next page. Run a fresh scan for evidence missing from older reports.

- **Start with the affected control.** A label like “Set status (button) · row 7” uses the DOM row index. The scanner matches a fixed vocabulary against accessible labels, text and structural hints. Give an icon button a meaningful accessible name or use a recognized hint such as `data-chaos-control="assignee"`. Unknown actions get a generic name. See [what a control name can contain](screenshots.md#what-a-control-name-can-contain).
- **Review one suspected cause at a time.** The HTML and JSON reports group related control observations across widths and rows by component, failure type and likely cause. Repeated high-confidence evidence ranks first. Each candidate includes a suggested fix and examples. Use the detailed groups to check whether one change really addresses all observations.
- **Read the image directly.** The numbered key below each annotated image describes up to six findings. Overlap measures shared area. Blocked hits measure sampled pointer positions. A fully overlapping control can still receive input. Raw screenshots still need masks for sensitive content.
- **Check scrolling.** Open the horizontal probes to see which containers moved. The scanner restores each offset in turn to check whether that movement was necessary with the others held fixed. A reachable control may still require sideways scrolling.
- **Check recovery.** Before the first matching response, the browser remembers visible alerts by node, text and accessible label attribute. Alerts that are empty or only available to screen readers are ignored unless you name one as `errorMarker`. The timeline records counts. An unchanged generic alert alone permits a pass after successful recovery. An unchanged explicit `errorMarker` still warrants review. A new or changed alert persisting through follow-up samples warrants review too. Replaced nodes count as new. Timing alone cannot prove that the injected fault caused a message.

## Interpret a hit

The scanner measures a 7 × 7 grid, center point and intersections between eligible peer controls on pages with up to 600 peers. On larger pages, intersection probes focus on peers in the same marked row. It adjusts scroll positions, checks clipping ancestors and restores offsets. **Geometric coverage** is the selected receiver's rectangle intersecting the target as a percentage of target area. **Sampled interception** counts missed points in the visible sampling grid. Neither number measures a user's actual click history. Check partially covered controls even if the center works.

Repeated high-confidence interception and unreachable bounds can produce a confirmed result. Disabled controls, inactive panels, intentional truncation candidates and focus-only links get separate treatment. Inspect the skipped counts, raw measurements and keyboard results before accepting a repair. Controls inside shadow DOM and iframes of the same site are measured too. Text overflow and keyboard checks do not look inside them. Closed shadow DOM that is written in the HTML, iframes from other sites, custom canvas controls and animated overlays need targeted tests.

The offline report includes estimated causes, structural selectors, numbered measurements and PNG overlays. Blue shows the target, red the receiver, orange the intersection or clip, purple the constraint and green a previously affected control. A position measured after scrolling has no marker on the unscrolled image. Readiness waits up to two seconds for visible images, same-origin CSS backgrounds, fonts and stable sampled geometry. Check pending assets even if the controls fit.

## Lists and control evidence

For a list that reuses DOM nodes, use a stable numeric row marker such as `data-index`. Start with a small set of widths and a synthetic dataset.

```sh
npx frontend-chaos scan /inbox --ready='[data-index]' --profiles=desktop,expand --widths=320,1024,1280 --virtualized --max-rows=50 --repeat=2 --controls-only
```

In Cursor, Claude Code or Codex, ask the agent to call `chaos_plan` and then `chaos_scan` with this input after checking the local origin.

```json
{
  "path": "/inbox", "ready": "[data-index]",
  "profiles": ["desktop", "expand"], "widths": [320, 1024, 1280],
  "virtualized": true, "maxRows": 50, "repeat": 2, "controlsOnly": true
}
```

1. **Inspect the affected row.** Open the sampled windows in the HTML report. Each attempt saves separate JSON for every visited offset, including visible row bounds, control measurements, hit tests and scroll probes. Repeated observations share a summary by structural slot, symptom, suspected cause and receiver. The raw files preserve each occurrence. Numeric row indexes distinguish recycled nodes. Changing list order can change their meaning.
2. **Check the receiver.** A status button can lose clicks along its edge to an avatar even when its center works. Look for `peer`, the receiver rectangle and the intersection. The scanner checks interactive siblings inside clickable rows. It uses accessible labels, associated labels and role hints with an allowlist for display names. For custom controls, add semantics or `data-chaos-control="Assignee"`. Unknown text falls back to a generic control type.
3. **Check the available space.** Horizontal probes record initial and maximum-scroll rectangles, actual offsets, horizontal visibility and center hit. A control reachable at an intermediate offset can pass even if the far end hides it. A suspected sidebar constraint includes the panel width, viewport share and remaining column width. Validate the cause in the component.
4. **Read the verdict.** A high-confidence control failure must recur on every completed attempt for confirmation. An unrelated change in focus, assets or layout can make the overall repeat intermittent while `controlsStatus` remains confirmed. An incomplete repeat cannot confirm the control.
5. **Inspect the image.** Red badges show geometric overlap and blue badges show visible area. Numbers refer to that image's problem list. Crowded or off-screen controls may lack badges. Use `chaos_evidence` with `variant: "window"`, a zero-based `index` and a one-based `attempt` for a sampled window map when images were enabled and the window had findings. Maps use numeric geometry. Generated Playwright tests revisit the first attempt's offsets. Review these against stable synthetic rows before CI.

For network checks, supply a specific `errorMarker` and `loading` selector. After a successful delayed read or retry, the runner samples the UI at settle and again about 125 and 375 ms later. A cleared alert can pass. A persistent explicit error, generic alert, lingering loader or uncertain reading requires review. A generic alert alone cannot establish a backend failure. These samples cannot rule out later changes.

## Capture virtualized windows

Add `--virtualized --screenshot --window-screenshots` to capture every sampled window, including windows without findings. In MCP set `virtualized`, `screenshot` and `windowScreenshots` to true. Use `chaos_evidence` with variant `window-capture`, a one-based attempt and a zero-based index. The `window` variant remains a geometry map. Each capture uses the same masks as the main screenshot. Add masks for names and other private labels. Use `--controls-only` for geometry without app pixels.

## Find and verify a layout repair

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

## Keep and verify the regression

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

## Practice in the lab

A menu can receive the click meant for a neighboring button. A narrow sidebar can leave a toolbar visible in the DOM but impossible to reach. Start with a reproducible example from the local playground. Run these commands from a [source checkout](../CONTRIBUTING.md#run-from-a-checkout) after building, in two terminals. In an installed project, use `npx frontend-chaos serve` and `npx frontend-chaos` instead.

```sh
pnpm run playground
```

```sh
node src/cli.js scan /lab/actions/broken --origin=http://127.0.0.1:4173 --depth=quick --screenshots
node src/cli.js scan /lab/actions/fixed --origin=http://127.0.0.1:4173 --depth=quick --screenshots
```

The broken demo deliberately returns exit code 1. Open [the lab](http://127.0.0.1:4173/lab/actions/broken) to switch between 13 failure and repair examples. Each includes a local check, CLI command and agent prompt. Use **Run check** to exercise the interaction. A layout scan alone cannot trigger an order or prove stream completion.
