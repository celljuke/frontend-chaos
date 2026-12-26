# Selecting a regression check

| Change | Starting point | Evidence to collect |
| --- | --- | --- |
| Search or autocomplete | [Stale result](../scenarios/race-broken.json) and [guarded search](../scenarios/race-fixed.json) | The second result stays visible after the first response arrives. |
| Save button | [Retry](../examples/save-retry.json) | One request per click, a visible failure and a successful retry. |
| Form or save that fails | [Failed save](../examples/failed-save.json) | No success message, a visible error, the typed text still there and a retry that sends again. |
| Chat renderer | [Partial response](../examples/partial-chat.json) | Text is visible before the last chunk. |
| Responsive layout | [Mobile labels](../examples/mobile-labels.json) | Inspect the failing narrow layout and record the affected element. |

Start the bundled playground with `npx frontend-chaos serve`. For a real app, replace the route, endpoint, synthetic payloads and selectors. Keep the same assertion before and after a fix. Use `npx frontend-chaos check chaos/case.json` before running it. If a request is cancelled, assert its cancellation instead of forcing a response. A missing selector or an unmatched request calls for fixture review.
