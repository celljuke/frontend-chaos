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
      - uses: celljuke/frontend-chaos@v1.6.2
        with:
          setup: npm ci && npm run build
          start: npm run start
          # INCOMPLETE is green without this line. See "Make INCOMPLETE fail".
          # require-complete: "true"
```

Without a config file, the address is guessed from your framework. Set `origin: http://localhost:3000` if the guess is wrong. For apps without file routes, and for addresses such as `/orders/[id]`, name the pages.

```yaml
          pages: / /orders/42
```

## What you see

The result is on the summary page of the run. New problems come first. Problems that are older than the change are in their own list. The full reports and masked images are a file named `frontend-chaos` on the same page. They stay in your GitHub, and nothing is sent to us. GitHub deletes the file after 14 days, or after the number of days in `retention-days`.

| Result | The check |
| --- | --- |
| PASS | Passes |
| FAIL. The change broke something | Fails |
| INCOMPLETE. Some checks could not run | Passes with a warning. See [Make INCOMPLETE fail](#make-incomplete-fail) |

## Make INCOMPLETE fail

INCOMPLETE means that nothing new broke, but something could not be checked. By default the check is still green, so it is easy to miss. Remove the `#` before `require-complete: "true"` to make it red.

Look at a few results first, because a healthy app can be INCOMPLETE too. These are common reasons.

| Reason | What to do |
| --- | --- |
| The pull request changes no page, for example only the README or server code | Name a page that is always checked, such as `pages: /` |
| A changed page has an address such as `/orders/[id]` | Name a real one, such as `pages: /orders/42` |
| Changed code sends data, and no scenario tests a double click and a failed save | [Add the two scenarios](scenarios.md#test-a-failed-save) |
| The page makes more than eight requests | Add `args: --max-reads=20` |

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

The output `verdict` is PASS, FAIL or INCOMPLETE.

## Keep it safe

Use the `pull_request` event. It runs code from forks without your secrets. Do not use `pull_request_target`, because it would run a stranger's code with them. Give the app test data only.

Without file routes, only pages that you name or that belong to a changed file are checked. Pages behind a sign-in need a [saved session](sign-in.md), which has to be created inside the job from a test account.

## Other CI systems and your own computer

The action runs one command that works anywhere with Node.js and Git.

```sh
npx frontend-chaos ci /orders --base=origin/main --setup="npm ci" --start="npm run dev"
```

It takes every `verify` option except `--json`, `--plan` and `--from`. It exits with 0 or 1 as in the table above, and writes `summary.md` next to the report. With `--require-complete` it exits with 2 for INCOMPLETE. Add `--install-browser` on a machine without the test browser. Stop your own server first, so that both versions can use its address.
