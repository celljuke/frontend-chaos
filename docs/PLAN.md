# Frontend Chaos development plan

## Product promise

A frontend engineer should be able to demonstrate one order-dependent UI bug, save a regression check and verify the fix without changing a backend. A coding agent can author scenarios, but a real browser supplies the evidence. The local workflow stays useful without a hosted service.

## 0.1 · Search races and GET failures

| Workstream | Delivered | Acceptance evidence |
| --- | --- | --- |
| Scheduling | Hold distinct GETs, release JSON or abort, wait for DOM milestones | [Race fixture](../scenarios/race-broken.json) returns Paris after London visibly rendered |
| Controls | Same two requests against a guarded result, pending state, empty response, 500, offline and timeout errors | [Browser suite](../test/browser.test.js) checks seven scenarios plus missing traffic |
| Diagnostics | Report, scenario, screenshot on failure, replay and explicit exit codes | [CLI smoke test](../test/smoke.sh) runs failure, verifies screenshot, replays and runs exported control |
| Agent support | Skill installation and authoring instructions for three project layouts | [CLI tests](../test/cli.test.js) check copies and overwrite refusal. Editor discovery requires separate trials |
| Distribution | MIT repository, GitHub install, local playground, CI | Clean package install and Linux Chromium run |

### Design decisions

- Keep one package until another runtime needs separate dependencies. Zod validates external JSON. The SDK takes a caller-owned page. CLI sessions use fresh Chromium pages with service workers blocked.
- Mock responses at the browser boundary. Scheduling a release does not guarantee a framework committed a render. Require an observable intermediate state and a separate settled indicator.
- Assertions belong to the scenario. A changed expected result requires human review. Missing setup must never turn into a passing test.
- Keep local evidence out of Git. No application source, model key or telemetry sent to a Frontend Chaos service. Only use isolated apps without live side effects.

## 0.1.x · Prove the workflow outside the demo

1. Exercise a React search page with a debounce and a second fixture with AbortController. Preserve the same expected result before and after the fix. Distinguish cancellation from failed interception.
2. Run a fresh-install prompt in Cursor, Claude Code and Codex. Record editor version, skill discovery, generated JSON, time to first verified result and whether an agent changed the assertion. Publish the tested compatibility matrix.
3. Repeat both race controls 50 times on CI. Collect p50/p95 duration and any false positives. Add tests for unmount, a missing selector, duplicate requests and cleanup after abort.
4. Validate with five external developers on synthetic local flows. Ask where setup stalled and whether they kept the exported test. Aim for four successful unassisted runs in under ten minutes.
5. Before npm publication verify package ownership, install from the packed archive in a clean directory, check the file list and validate installation with an existing Playwright project. Keep the Git installation path available.

**Exit gate** — zero unexplained control failures in repeated CI runs, measured editor support and one independently reproduced regression. No claim of universal agent support.

## 0.2 · More realistic network behavior

- Add request occurrence indexes for duplicate URLs and retries. Correlate an intercepted request with its scenario step. Preserve 0.1 fixture compatibility.
- Support explicit cancellation, delayed response deadlines and assertions on request counts. Test an aborted predecessor, a retry after HTTP 503 and a client-side timeout.
- Add optional traffic isolation, a local allowlist and screenshot masking. Verify that disallowed destinations never receive requests in isolation mode.
- Produce a versioned report schema with stable error codes, relative timestamps and fixture fingerprints. Add TypeScript declarations and examples.

**Exit gate** — replay the same fixture against broken and repaired builds using one unchanged assertion. Include negative controls and test mixed request sequences.

## 0.3 · Agent and CI integration

- Add machine-readable scenario discovery, schema export and a diff command that maps changed files to explicit test metadata. Clearly report unmapped files.
- Add a fixture-free Playwright export option that inlines scheduling helpers. Compare it against the SDK on the full scenario suite.
- Support CI summaries with links to private artifacts. Keep uploads opt-in. Test a clean fork without secrets.
- Evaluate other engines after the Chromium baseline is reliable. Add an MCP adapter only if repeated CLI use blocks a measured workflow.

**Exit gate** — a pull request can run selected cases and show what was skipped. A maintainer can reproduce any confirmed failure locally.

## Later decisions

Interview teams before building hosted execution, shared history or production integrations. Require specific evidence of recurring pain and willingness to pilot. Keep SDK, scenarios, replay, export and self-hosted CI free. Revisit organization ownership when another maintainer needs shared administration or a business takes responsibility for releases.

## First public demo

Start the playground. Show Paris returning after London in both columns. Run the broken scenario, show the expected and actual text, then show the guard in demo/index.html. Explain that the visual comparison uses two components and that a real fix should pass the original test unchanged. Ask viewers for a minimal example of their hardest timing bug.
