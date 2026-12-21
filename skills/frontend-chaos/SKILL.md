---
name: frontend-chaos
description: Test changed frontend code for stale search results, loading states and failed GET requests using Frontend Chaos and Playwright. Reproduce bugs, export regression tests and verify fixes.
---

# Frontend Chaos

Use this skill when asked to test a local frontend change under unreliable network conditions. Use the user's installed CLI, either node src/cli.js in its own checkout or node_modules/.bin/frontend-chaos in a consumer project. Do not install untrusted packages or run remote targets.

1. Read git status --short, git diff HEAD and relevant untracked files. For a branch review, compare against the requested base as well. Identify one user interaction, a concrete same-origin GET path including the exact query, selectors and an expected outcome justified by requirements or tests. If no relevant change exists, report that and ask for the flow.
2. Use a trusted local test server with synthetic data. Inspect side effects first. Other traffic passes through. Do not run production flows or use real credentials. Keep .frontend-chaos/ out of Git. Check the app's documented startup command and reuse a running dev server if available.
3. Copy and adapt the example below to a JSON file. Use unique URLs for overlapping requests. For a single failure, keep only one request and use {"kind":"json","status":500,"body":{}} or {"kind":"abort","error":"timedout"}. Test pending UI before release. Adapt the final wait to an independent signal that all updates have settled. Never wait for the very assertion under test. If the app cancels the older request or has no reliable completion signal, report inconclusive and explain why.
4. Run check <file>, then run <file> <origin>. Exit 2 is incomplete. Exit 1 is a mismatch. Confirm the fixture matches the actual API, repeat with replay <directory> <origin> and inspect report.json and screen.png. Distinguish a bad fixture from a product bug. A successful run covers only this scenario.
5. For a confirmed mismatch, export <file> <name>.spec.mjs into the existing Playwright suite. Set CHAOS_ORIGIN to the test origin. Run the exported test before fixing. If asked to fix, make the smallest change and run the identical test and relevant existing tests again. Never weaken or rewrite the expected outcome to get green. Stop after two unsuccessful attempts.
6. Summarize files reviewed, checks run, expected vs actual, paths to local evidence, replay command and untested risks. Never upload screenshots or report data automatically.

## Example

The field triggers a GET per edit. London must remain selected after both requests settle.

```json
{
  "name": "race-broken",
  "path": "/",
  "requests": [
    {
      "id": "Paris",
      "url": "/search?q=Paris",
      "response": {
        "kind": "json",
        "body": {
          "result": "Paris"
        },
        "status": 200
      }
    },
    {
      "id": "London",
      "url": "/search?q=London",
      "response": {
        "kind": "json",
        "body": {
          "result": "London"
        },
        "status": 200
      }
    }
  ],
  "steps": [
    {
      "op": "fill",
      "selector": "#query",
      "value": "Paris"
    },
    {
      "op": "hold",
      "id": "Paris"
    },
    {
      "op": "fill",
      "selector": "#query",
      "value": "London"
    },
    {
      "op": "hold",
      "id": "London"
    },
    {
      "op": "release",
      "id": "London"
    },
    {
      "op": "wait",
      "selector": "#fixed",
      "text": "London"
    },
    {
      "op": "release",
      "id": "Paris"
    },
    {
      "op": "wait",
      "selector": "#status",
      "text": "Settled"
    }
  ],
  "expect": {
    "selector": "#broken",
    "text": "London"
  }
}
```
