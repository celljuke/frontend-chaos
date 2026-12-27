# Check pull requests

The GitHub Action starts your app, runs [`verify`](verify.md) on the pages a pull request changes, and fails when the change breaks something. A problem that was there before does not block the pull request.

```yaml
name: Frontend Chaos
on: pull_request
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 2 # the version before the change
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - uses: celljuke/frontend-chaos@v1.6.3
        with:
          setup: npm ci && npm run build
          start: npm run start
          # Without this line, a check that could not run is only a warning.
          require-complete: "true"
```

Without a config file, the address is guessed from your framework. Set `origin: http://localhost:3000` if the guess is wrong. For addresses such as `/orders/[id]`, a link on another page is used. For apps without file routes, and when there is no such link, name the pages.

```yaml
          pages: / /orders/42
```

## What you see

The result is on the summary page of the run. New problems come first. Problems that are older than the change are in their own list. The full reports and masked images are a file named `frontend-chaos` on the same page. They stay in your GitHub, and nothing is sent to us. GitHub deletes the file after 14 days, or after the number of days in `retention-days`.

| Result | The check |
| --- | --- |
| PASS | Passes |
| FAIL. The change broke something | Fails |
| INCOMPLETE. Some checks could not run | Fails with `require-complete: "true"`, or else passes with a warning. See [what makes a run INCOMPLETE](#what-makes-a-run-incomplete) |
| SKIPPED. The change cannot reach a page | Passes |

## What makes a run INCOMPLETE

INCOMPLETE means that nothing new broke, but something could not be checked. The example has `require-complete: "true"`, so the check is red. Remove the line to let it pass with a warning. The report says what to do. These are common reasons.

| Reason | What to do |
| --- | --- |
| A changed page has an address such as `/orders/[id]`, and no other page links to one | Name a real one, such as `pages: /orders/42` |
| Changed code sends data, and its form or button could not be tested or did not handle a double click or a failed save | Fix what the report shows, or [add the two scenarios](scenarios.md#test-a-failed-save) |
| A request failed, and no error message was found | Show one, or see [when a request fails](verify.md) |
| The page needs a sign-in | Give the app a test session, or name other pages |
| The page makes more than 20 requests | Add `args: --max-reads=40` |

A pull request that only changes files no page shows, such as the README or tests, is SKIPPED. If other files lead to no page, such as a job on the server or `package.json`, the start page is checked, and the report says so.

## How it finds old problems

When something broke, the action checks out the version before the change in another folder. It runs `setup` and `start` there and repeats the same checks. A problem is old if the same check broke for the same reason. If the old version does not start, everything counts as new and the summary says so. A run that finds nothing broken skips this step.

This needs `setup` and `start`. If an earlier step already started the app, leave both out. Then every problem counts as new.

## Options

| Input | Meaning |
| --- | --- |
| `start` | Command that starts the app |
| `setup` | Command that installs and builds it |
| `pages` | Pages to check, separated by spaces |
| `origin` | Address of the running app |
| `args` | More `verify` options, such as `--strict --no-clicks` |
| `browser` | `chromium`, `firefox` or `webkit` |
| `wait` | Seconds to wait until the app answers. The default is 120 |
| `require-complete` | Also fail when a check could not run |
| `working-directory` | Folder of the app in a monorepo |
| `retention-days` | How long GitHub keeps the evidence |

The output `verdict` is PASS, FAIL, INCOMPLETE or SKIPPED.

## Keep it safe

Use the `pull_request` event. It runs code from forks without your secrets. Do not use `pull_request_target`, because it would run a stranger's code with them. Give the app test data only.

Without file routes, only pages that you name or that belong to a changed file are checked. Pages behind a sign-in need a [saved session](sign-in.md), which has to be created inside the job from a test account.

## Other CI systems and your own computer

The action runs one command that works anywhere with Node.js and Git.

```sh
npx frontend-chaos ci /orders --base=origin/main --setup="npm ci" --start="npm run dev"
```

It takes every `verify` option except `--json`, `--plan` and `--from`. It exits with 0 or 1 as in the table above, and writes `summary.md` next to the report. With `--require-complete` it exits with 2 for INCOMPLETE. Add `--install-browser` on a machine without the test browser. Stop your own server first, so that both versions can use its address.
