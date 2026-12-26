# Benchmark

31 small pages from four made-up apps, each with one planted bug. Every page also has a fixed version. A tool should report a problem on the broken page and stay silent on the fixed one.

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

## What it does not show

We wrote both the pages and the tool, and we used these pages while building the checks. A high number here does not predict how many bugs it finds in your app. The pages are plain HTML and JavaScript, so they do not cover problems specific to a framework. Bugs we know we cannot catch are included on purpose, such as wrong totals and unreadable colors.

Add a page to [apps.mjs](apps.mjs) with a broken and a fixed version. New pages that we miss are welcome.
