# What a result means

## What a pass means

The runner blocks writes, redirects and other origins, so the page you test can differ from the page you use. Reports now list what was blocked, and a scan that could not see the real page no longer passes.

| Observed while the page loads | Scan result |
| --- | --- |
| A blocked or failed `fetch`, XHR or event stream to your app or another local port | Incomplete, exit 2 |
| A blocked tRPC `POST` on a page that reads through tRPC `GET` requests, such as a presence heartbeat | Review, exit 0 |
| An uncaught exception in every attempt | Confirmed, exit 1 |
| An uncaught exception when a request was also blocked, or in only some attempts | Review, exit 0 |
| A blocked `fetch` to an external service, or an HTTP 5xx reply | Review, exit 0 |
| No controls measured, or controls inside an iframe that could not be read | Review, exit 0 |
| Console errors, HTTP 4xx replies, beacons, external scripts, fonts and images | Listed only |

A confirmed defect decides the result even if other checks are incomplete, so exit 1 can also mean that something went unchecked. The report lists both. Before 1.3.1 such a scan exited with 2.

`scan --changed` exits with 2 when no changed file maps to a page. In CI, read the status as well as the exit code if review should block a merge.

**An API on another local port** needs `allowOrigins`. It opens reads to exact loopback origins. Writes stay blocked. **A `POST` that only reads data**, such as a search, needs its path in `postReads`. GraphQL queries are recognized without it. **Requests the page does not need**, such as error tracking, go in `ignoreBlocked` as a path or origin prefix. Restart MCP after editing the config.

```ts
export default {
  origin: "http://localhost:5173",
  allowOrigins: ["http://localhost:8000"],
  ignoreBlocked: ["/monitoring", "https://errors.example.com"],
};
```

Scenario reports list the same evidence under `blocked`, `pageErrors` and `consoleErrors`. The assertion still decides the result. Add `"strict": true` to a scenario to fail it on an uncaught exception and to mark it incomplete when an undeclared request to a local origin was blocked. Query strings are removed from this evidence. Exception and console text can still contain page data.

## Scan results

The terminal prints one line per check and the local HTML report path. Each report includes JSON and a breakdown of related measurements. Inspect up to five groups using structural selectors in the matching page state. Dynamic markup can change those selectors across loads.

| Outcome | Meaning | Scan exit |
| --- | --- | --- |
| Pass | Checks completed with no detected mismatch | 0 |
| Review | Layout findings, unmeasured controls, or a text mismatch that did not repeat identically | 0 |
| Confirmed | A declared text mismatch, uncaught exception, missing error message or high-confidence control finding reproduced in fresh contexts | 1 |
| Incomplete | Blocked page data, missing readiness, navigation, retry evidence or another execution failure | 2 |

Confirmed defects take precedence in the exit code, then incomplete checks. A layout count is evidence for review. Existing `run` and `suite` commands still enforce their original `maxIssues` and severity thresholds.

```sh
npx frontend-chaos scan /orders --ready='#loaded' --expect='#status' --text='Complete'
npx frontend-chaos scan /orders --profiles=desktop,mobile,expand,rtl,zoom --screenshot --mask='.customer'
npx frontend-chaos scan /orders --ready='#loaded' --plan > orders-plan.json
npx frontend-chaos scan --from=orders-plan.json --json
```

Use an independent readiness marker. Text is checked on ordinary and network runs before any artificial text expansion. Scans keep images of confirmed defects only, unless you add `--screenshot`. Use repeatable `--mask` selectors on every capture. A missing mask makes that check incomplete. Screenshots may contain private page data. Inspect them locally. Plans can include selectors, URLs and expected text, so use synthetic inputs. `--timeout=15000` controls individual waits in milliseconds, up to 30000. A scan plan is separate from the lower-level scenario format used by `run` and `replay`.
