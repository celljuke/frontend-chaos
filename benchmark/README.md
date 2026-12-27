# Benchmark

36 small pages from four made-up apps, each with one planted bug. Every page also has a fixed version without that bug. A tool should report the bug on the broken page and not on the fixed one.

See the latest [results](results.md), including the bugs we miss.

## Run it

From a [source checkout](../CONTRIBUTING.md#run-from-a-checkout) after building:

```sh
node benchmark/run.mjs                # print every finding as JSON
node benchmark/run.mjs shop           # only pages with this text in their name
node benchmark/run.mjs --save         # update results.md and results.json
```

A full run takes about three minutes with four pages at a time.

## How it counts

- **Caught** means that `verify --strict` reports something broken on the broken page that it does not report on the fixed page.
- **Missed** means that it does not. Advice that leaves the verdict at PASS counts as missed.
- **False alarm** means that it reports something broken on the fixed page.

The runner names the page and gives no selectors. The only setting is that `/api/users/search` reads data although it is a `POST`.

## Compare browser tools for agents

`agents.mjs` gives one agent the same prompt with three different tools, one at a time. These are Frontend Chaos, [IronBee DevTools](https://www.npmjs.com/package/@ironbee-ai/devtools) and [Playwright MCP](https://www.npmjs.com/package/@playwright/mcp), each at a fixed version. Page addresses are random, so they do not tell the agent which page is broken. A second call to the same model decides whether a report describes the planted bug. It does not see which tool was used. The output keeps the report that decided each match, because the judge can be wrong. `namedOnFixed` counts matches on fixed pages. Read those reports before you call one a false alarm.

```sh
node benchmark/agents.mjs                                # print how many runs it needs
node benchmark/agents.mjs --sample=8 --run              # start with 8 bugs, needs Claude Code
```

Every run costs money on your Claude account. Set `CHROMIUM_PATH` to use an installed browser, and `NO_SANDBOX=1` as root in a container. The runs that are finished stay in `benchmark/run.json`, so you can start the command again after a problem. It stops at `--max=30` dollars.

Add `--fresh` to use 24 other bugs that none of our checks was built on. [The rules](fresh.md) were written before the first run. [We lost that comparison](fresh-results.md): 11 of 24 bugs, and 24 of 24 for both other tools.

## What it does not show

Fixed only means that the planted bug is gone. The pages are small and keep some weaknesses of their own. For example, a request that never gets an answer waits forever, some buttons do nothing, and nothing is stored on the server. A tool that reports those is right.

We wrote both the pages and the tool, and we used these pages while building the checks. A high number here does not predict how many bugs it finds in your app. The pages are plain HTML and JavaScript, so they do not cover problems specific to a framework. Bugs we know we cannot catch are included on purpose, such as wrong totals.

Add a page to [apps.mjs](apps.mjs) with a broken and a fixed version. New pages that we miss are welcome.
