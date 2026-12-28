# Frontend Chaos

[![npm](https://img.shields.io/npm/v/frontend-chaos)](https://www.npmjs.com/package/frontend-chaos) [![Browser tests](https://github.com/celljuke/frontend-chaos/actions/workflows/test.yml/badge.svg)](https://github.com/celljuke/frontend-chaos/actions/workflows/test.yml) [![MIT license](https://img.shields.io/npm/l/frontend-chaos)](https://github.com/celljuke/frontend-chaos/blob/main/LICENSE)

**Your AI says the UI is done. Get proof.**

Frontend Chaos opens your local app in a real browser and breaks things on purpose. It finds what a quick look misses, such as a failed request with no error message, a button that something else covers, or a layout that falls apart on a phone.

Use it from the terminal, or let Claude Code, Cursor or Codex run it. It runs on your machine and needs no account or API key.

<a href="https://github.com/celljuke/frontend-chaos/releases/download/v1.6.6/frontend-chaos-demo.mp4"><img src="https://raw.githubusercontent.com/celljuke/frontend-chaos/main/docs/images/demo.gif" width="480" alt="An orders page goes blank when a request fails. In a chat, Frontend Chaos reports FAIL, the agent adds an error message, and the same checks pass"></a>

## See it catch a bug

You need Node 22.13 or newer, but no app of your own. For a quick first look, install the test browser in an empty folder and run the demo. It plants one bug, an old search answer that replaces the new one, and shows how it gets caught.

```sh
npx playwright@1.66.1 install chromium
npx frontend-chaos demo
```

To see a different bug, a button that something else covers, start the demo pages.

```sh
npx frontend-chaos serve
```

In a second terminal, scan a page with that bug in it.

```sh
npx frontend-chaos scan /lab/actions/broken --origin=http://127.0.0.1:4173 --depth=quick
```

```text
Frontend Chaos · CONFIRMED
2 checks · 1 candidate defect · 1 with repeated high-confidence evidence
Change status blocked by Menu · Change status (button) at 375px
  51% overlap, 55.1% sampled interception
```

The last line of the output is the path of a local report with images of the defect. Now change `broken` to `fixed` in the command, and the scan passes.

## Add it to your project

```sh
npx frontend-chaos init
```

This shows its plan and asks before it changes anything. It adds a dev dependency, the test browser, and the skill and MCP server for your coding agent. It does not touch your application code. [Setup options](https://github.com/celljuke/frontend-chaos/blob/main/docs/setup.md) cover monorepos, HTTPS and other package managers.

## Scan a page

Start your dev server, then scan any path.

```sh
npx frontend-chaos scan /
```

For a page that loads data, name something that appears once the data is shown, and the request to break.

```sh
npx frontend-chaos scan /orders --ready='[data-testid="order"]' --api=/api/orders
```

| Result | Meaning | Exit code |
| --- | --- | --- |
| PASS | Every check ran and found nothing | 0 |
| REVIEW | Something needs a human look | 0 |
| CONFIRMED | A defect happened again in a fresh browser page | 1 |
| INCOMPLETE | Something could not be checked, so it is not a pass | 2 |

[What a result means](https://github.com/celljuke/frontend-chaos/blob/main/docs/results.md) has the exact rules.

## Check what your agent just built

Ask your agent to “test the orders page”, or run `verify` yourself. It compares your work with the main branch, finds the pages it affects and gives one verdict.

```sh
npx frontend-chaos verify
```

Pages are found for Next.js, SvelteKit, Nuxt and Astro. In other apps, name the page, as in `verify /orders`. A shortened result looks like this.

```text
FAIL · 1 file changed · 1 page

BROKE (1)
  /orders  Failed GET /api/orders. The page showed no data and no error
    message after the request kept failing.
    Next: Show a message with a way to try again when the request fails.

PASSED (5)
  /orders  Opens without errors · Controls work at 1280px · Controls work at 375px
    Long text fits · Slow GET /api/orders
```

After the fix, `verify` repeats the same checks. You can also [check the result against your original request](https://github.com/celljuke/frontend-chaos/blob/main/docs/verify.md#check-it-against-your-request), or [stop an agent from finishing until it passes](https://github.com/celljuke/frontend-chaos/blob/main/docs/verify.md#stop-an-agent-from-finishing-too-early).

## What it can break

| Area | Examples |
| --- | --- |
| Network | Slow, failed and out-of-order responses, retries, interrupted streams |
| Layout | Phone to desktop widths, long text, right-to-left text, large fonts |
| Controls | Covered, clipped or unreachable buttons, keyboard focus |
| Search and connection | Old search results that replace new ones, expired sessions, going offline and back |
| Accessibility | Controls without a name, text with too little contrast, errors that screen readers do not announce |
| Saving | A “Thanks” after the request failed, lost form text, dead retry buttons, double clicks that send twice. Responses are fake, so no real data changes |

Scans cover layout, controls and failed page data. `verify` also tries simple forms, search fields, expired sessions and lost connections, and checks labels and contrast. Other saves and response orders need a short [scenario](https://github.com/celljuke/frontend-chaos/blob/main/docs/scenarios.md), which your agent can write. Failures can be exported as Playwright tests.

## Know the limits

- **A pass is not proof that a page has no bugs.** It covers the checks in the report and nothing else.
- **Use it on local apps with test data.** It only opens addresses on your own machine and blocks requests that would change data, unless you [name a test server](https://github.com/celljuke/frontend-chaos/blob/main/docs/agents.md#real-saves) for them. It is not a security sandbox.
- **It tests in Chromium unless you choose another browser.** Add `--browser=firefox` or `--browser=webkit` to repeat the checks there. Controls inside iframes from other sites are not measured.
- **It misses bugs.** Our [benchmark](https://github.com/celljuke/frontend-chaos/tree/main/benchmark) has 36 planted bugs and lists the ones we do not catch. On 24 bugs from other projects, an agent [found 11 with Frontend Chaos and all 24 with IronBee or Playwright MCP](https://github.com/celljuke/frontend-chaos/blob/main/benchmark/fresh-results.md). We improved the tool after that run and have not repeated it on new bugs.
- **Images can reach your AI provider.** When an agent runs a scan, it receives close-ups of confirmed defects. Emails, card numbers and tokens are masked, but names are not. Set `screenshots: "off"` to keep [all images](https://github.com/celljuke/frontend-chaos/blob/main/docs/screenshots.md) from being taken.
- **Page text can reach it too.** When an agent uses a page step by step, it receives the page's text with the same masking. This is off for signed-in pages. Set `pageText: "off"` to [turn it off everywhere](https://github.com/celljuke/frontend-chaos/blob/main/docs/screenshots.md#page-text).

## Documentation

- **Start:** [Setup](https://github.com/celljuke/frontend-chaos/blob/main/docs/setup.md) · [Coding agents and MCP](https://github.com/celljuke/frontend-chaos/blob/main/docs/agents.md) · [Troubleshooting](https://github.com/celljuke/frontend-chaos/blob/main/docs/troubleshooting.md) · [Upgrading](https://github.com/celljuke/frontend-chaos/blob/main/docs/upgrading.md)
- **Test:** [Scan a page](https://github.com/celljuke/frontend-chaos/blob/main/docs/scan.md) · [Verify a change](https://github.com/celljuke/frontend-chaos/blob/main/docs/verify.md) · [Signed-in pages](https://github.com/celljuke/frontend-chaos/blob/main/docs/sign-in.md) · [Results](https://github.com/celljuke/frontend-chaos/blob/main/docs/results.md) · [Screenshots and privacy](https://github.com/celljuke/frontend-chaos/blob/main/docs/screenshots.md)
- **Go further:** [Check pull requests on GitHub](https://github.com/celljuke/frontend-chaos/blob/main/docs/ci.md) · [Scenarios and exported tests](https://github.com/celljuke/frontend-chaos/blob/main/docs/scenarios.md) · [Resilience campaigns](https://github.com/celljuke/frontend-chaos/blob/main/docs/campaigns.md) · [Chrome extension](https://github.com/celljuke/frontend-chaos/blob/main/docs/extension.md)

Found a bug or a wrong result? [Open an issue](https://github.com/celljuke/frontend-chaos/issues). To work on the code, read [Contributing](https://github.com/celljuke/frontend-chaos/blob/main/CONTRIBUTING.md).

Every check is free and stays free. A paid plan for teams is planned. See [Pricing](https://github.com/celljuke/frontend-chaos/blob/main/docs/pricing.md).

Licensed under [MIT](https://github.com/celljuke/frontend-chaos/blob/main/LICENSE).
