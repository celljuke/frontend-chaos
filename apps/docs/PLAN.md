# Frontend Chaos · Open-source development plan

## Resilience roadmap to 1.0

| Stage | Acceptance check |
| --- | --- |
| 0.13 | Review suppression counts, privacy masks, badge placement, control names and repeat variation on synthetic layouts. |
| 0.14 | Exercise concurrent release, ordered races and bounded retries on matching requests. |
| 0.15 | Verify nested JSON mutations leave source fixtures unchanged and reject unsafe paths. |
| 0.16 | Preview reproducible, bounded matrices and run each variant in a fresh page. |
| 0.17 | Confirm baseline failures, rerun after the agent edits the app and review standalone specs. A removed required control must fail verification. |
| 1.0 RC | Run browser, package, setup, demo and repeat checks. Verify 29 tools in a real editor, test a representative app, audit masks and review exported tests before stable release. |

## 1.3.0 · Proof for one change

`verify` gives one verdict for the files that changed, and a checklist compares the result with the request. Confirmed defects keep masked images. Follow-ups are running `verify` in CI, telling old problems on a page from new ones, and testing on real apps outside this repository.

## 1.2.0 · Trustworthy results

A pass must mean the page was seen. Scans report blocked requests, uncaught exceptions, server errors and unmeasured controls. Follow-ups are measuring open shadow roots and same-origin iframes, matching GraphQL POST reads, and recognizing a handled error with a manual retry button, which is still reported as incomplete.

## 0.10.0 · Interaction testing

The release focuses on answering which controls a user can reach, which element receives the pointer and whether a repair preserves the original controls. The scan, CLI, MCP and generated specs reuse the same browser measurement function.

| Area | How to verify |
| --- | --- |
| Geometry and scrolling | Run interaction.test.js on all three engines and responsive.test.js for clipping, wrapped navigation and a red-to-green exported test. |
| Focus and virtualization | Use lab.test.js for keyboard dialog recovery, scrolling windows, action interception and HTTP recovery. |
| Evidence | Inspect a masked scan and the comparison PNG. Check the controls-only map separately. |
| Distribution | Run pnpm build and bash scripts/verify-package.sh to install the tarball in clean npm and pnpm projects. |
| Agent tools | Run mcp.test.js and maintenance.test.js. Verify all 27 tools in a fresh editor after installing the release. |

### Before publishing

Use synthetic accounts to validate the actual editor and application environment. Check custom certificates, redirects, lazy assets, variable-height data, large lists and recovery behavior. Review acknowledgements for unknown controls. Confirm report masks and remove old evidence when finished. Separate hosted collaboration and managed browser capacity from the local package.

## Release 0.7.0

The first run should produce an understandable local report without requiring a project-specific script. The CLI and agent share the same plan validation and evidence rules.

- Run login interactively, keep test state bound to one origin, and allow anonymous checks in the same workspace.
- Detect Next.js hydration support from the selected package. Preserve explicit opt-outs.
- Group measurements by layout branch, count new clips on matching elements, and keep screenshots opt-in for scans.
- Separate repeated assertion mismatches, review items and incomplete checks. Keep strict existing scenarios intact.
- Let a coding agent propose, inspect, save and execute a scan without writing Playwright glue.
- Validate exact GET matching with disposable fixtures. Include one delayed response and one 503 recovery test. Support batched tRPC queries and named GraphQL GETs. Defer GraphQL POST support and general request recording.

## Release 0.5.0

A user should be able to trigger a timing failure, inspect evidence, keep a regression test and rerun it after a fix. A coding agent can plan the interaction. A browser must supply the observation. All capabilities below run locally or in a user's CI.

| Area            | Delivered                                                                                                                      | Verification                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| HTTP scheduling | Exact paths, occurrence IDs, manual ordering, cancellation, delay, seeded jitter and failures, count assertions, mocked writes | [Browser fixtures](../../tests/integration/advanced.test.js)                                                           |
| UI              | Eight content profiles, viewport, keyboard, layout heuristics, synthetic files                                                 | [Workflow tests](../../tests/integration/workflows.test.js)                                                            |
| Real-time       | Synthetic fetch chunks and WebSocket events, duplicate messages and disconnects                                                | [Test fixture](../../tests/fixtures/fixture.html)                                                                   |
| SDK and CLI     | Type declarations, JSON Schema, run, suite, Git diff, pattern suggestions, summaries, replay and two export modes              | [Smoke checks](../../tests/smoke.sh)                                                                       |
| Agents          | Claude Code shortcut, shared skill, MCP over stdio, interactive evidence collection                                            | [MCP client test](../../tests/integration/mcp.test.js)                                                                 |
| Browser panel   | Local unpacked Chrome extension, fetch queue and DOM checks                                                                    | Page-side functions tested in Chromium. Manual popup and permission UX still need cross-version review |
| Evidence        | Side-by-side HTML, severity groups, fixture fingerprints, masks and traces                                                    | [Repeat benchmark](../../tests/benchmarks/repeat.js) and CI                                                           |
| Compatibility   | Local Chromium, vanilla playground and a React debounce fixture                                                                | No claim of certification for every editor, app framework or browser                                   |

### Maintaining skill upgrades

Before editing a bundled resource, run `node scripts/skill-history.mjs <previous-release-tag>` and commit the recorded fingerprints alongside the new resource. Only record files from published versions. Run the maintenance tests against a previous install and a customized copy.

## Acceptance and next checks

1. Run pnpm install --frozen-lockfile, pnpm typecheck, pnpm test, pnpm run demo, bash tests/smoke.sh and pnpm run repeat. Require the broken search to return Paris and the guarded search London 50 times each. Keep traces and screenshots private unless explicitly reviewed.
2. Install the packed release in a clean project. Check the CLI, skill paths, schema validation and stdio health. Test the three editors with the same prompt and a disposable app. Record skill discovery, tool calls, time to evidence and whether the agent preserved the assertion. A protocol connection alone is not an end-to-end model trial.
3. In Chrome, load the unpacked extension, hold /search, run the demo, release #2 then #1 and reload. Check a normal external tab is rejected. Review any layout warnings visually.
4. Ask five developers to reproduce their own timing bug. Track setup failures, unsupported requests and whether they retained the exported test. Aim for four unassisted reproductions in under ten minutes.
5. Before registry publication, verify package ownership, review the packed files and install the tarball with an existing Playwright project. Review GitHub releases and permissions separately from npm publishing.

## Future work

- Add more real-world examples for Next.js and Vue, focus traversal, optimistic rollbacks and interrupted uploads. Expand beyond Chromium only with equivalent controls.
- Evaluate richer privacy controls for traces, comparison across runs and CI artifact links. Keep uploads opt-in.
- Evaluate hosted execution and shared history only after team interviews. Keep the local runner, skills, MCP, Chrome panel, replay and self-hosted CI free.

## Release priorities

- 0.6.0 keeps workspace discovery, static project configuration, verified local domains, development CAs and Playwright test sessions free.
- 0.7.0 adds the page scan workflow above. Measure first-run success in independent editor trials before claiming a time-to-first-finding target.
- 1.0 depends on successful real-project trials, stable scenario and report formats, and repeatable installation across the supported editors.
- Explore a paid hosted GitHub app, managed runs and shared team history after interviews establish demand. Keep local testing, export, replay and self-hosted CI available without a subscription.
