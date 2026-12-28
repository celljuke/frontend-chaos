# Upgrading

Upgrade with `npx frontend-chaos@latest update --latest`, then restart your agent. These versions changed some results. [Release notes](https://github.com/celljuke/frontend-chaos/releases) cover the rest.

## 1.6.6

Run `npx frontend-chaos update` after installing, then restart your agent.

- **Failures that look like an empty list.** A tab or menu that says “Nothing to display” both when its request works and when it fails was PASSED. It is now LOOK AT, because nobody can tell a failure from an empty list there. Sentences such as “There is no file to display” are now known as well.
- **Counts that fall to 0.** If a page shows “0 files” after a failed request and “3 files” otherwise, this was PASSED. It is now reported for pages and for clicks. A page that was PASS can become INCOMPLETE because of this.

## 1.6.5

Run `npx frontend-chaos update` after installing, then restart your agent.

- **Fewer differences between runs.** On a slow page, `verify` could miss text such as “No orders” that shows while the orders are still loading. It now looks for longer and waits until the page has shown something.
- **Forms that open late.** A form in a slow dialog could go missing from the report. It is now tested, or the report says that it was not. The report also says when a page has more than three forms.
- **Empty session file.** The search for a real address now explains an empty session file.
- **Automatic saves.** A save that the page sends by itself is no longer blamed on the button that was clicked before it.
- **Notices about something else.** A message such as “Live editing is unavailable” no longer counts as the error message for a failed request if the page also shows it when nothing fails. Before, a part of the page that stayed empty could be PASSED.
- **Forms next to a live service.** The sign-in of Liveblocks, Pusher and similar services is no longer taken for the save of a form. If the save cannot be told apart from what the page sends by itself, the report says that it was not tested.
- **Tabs that stay empty.** If a tab shows nothing new even when its request works, the report now says that the result is not clear instead of PASSED. It also waits longer for a slow list before it compares.

## 1.6.4

Run `npx frontend-chaos update` after installing, then restart your agent.

- **Live updates on local names.** In 1.6.3, a stream of server-sent events ended after 1.5 seconds if the app runs on a name such as `app.test` or uses `caFile`. The app then showed messages about its connection, and a missing error message could go unnoticed. The stream now stays open there too.
- **Pages with only text.** A page without buttons, links or fields is no longer INCOMPLETE.
- **Expired sign-in.** If the search for a real address such as `/orders/42` needs a sign-in, the report says so.
- **Lines in a diagram.** A button that is placed on a line, as in a flow chart, is no longer reported.
- **Live services.** A blocked sign-in of Liveblocks, Pusher, Ably or a similar service no longer makes the page INCOMPLETE. The request is still blocked.

## 1.6.3

Run `npx frontend-chaos update` after installing, then restart your agent. Healthy changes now end as INCOMPLETE less often, so the example for GitHub sets `require-complete: "true"`. The default has not changed.

- **Changes without a page.** A change to only the README, tests or similar files is SKIPPED, with exit code 0. For other files that lead to no page, `verify` checks the start page and says so.
- **Server code.** A changed file behind an API route now leads to pages that use this route.
- **Addresses such as `/orders/[id]`.** `verify` looks for a link to a real one on other pages. It is INCOMPLETE only if there is none.
- **Forms and buttons.** You need no scenarios for a changed file if the built-in checks tested each of its saves and found no problem. A double click on a button outside a form is tested too, when changed code sends data.
- **Live updates.** A stream of server-sent events now stays open. Before, it was cut off after 15 seconds and counted as missing data.
- **Pull requests.** `frontend-chaos ci` and the GitHub Action test up to 20 requests per page. `verify` still tests eight.

## 1.6.2

Run `npx frontend-chaos update` after installing, then restart your agent.

- **Apps in a larger repository.** With `app: "apps/web"` in the project config, `verify` now finds the pages for changed files when it runs from the root. It also follows imports from other packages in the repository, such as a shared UI package.
- **Buttons on top of a row link.** A small button on an empty part of a link that fills the row is no longer reported. A button that covers the text of the link still is, and the report says so.
- **tRPC batches.** When a page sends many reads as one request, only the tested read fails. Before, all of them failed, so the report could name the wrong one. Streamed batches still fail as a whole.
- **Missing error messages.** The result no longer changes from run to run when other text on the page changes by itself, or when only a counter such as “0 of 0” is new.
- **Sign-in.** `verify /orders --auth` now uses the saved session for the other changed pages as well. Public pages are still checked without it. Add `--only` to check just the pages you name.
- **Which requests are tested.** If a page makes more requests than `--max-reads` allows, `verify` tests the page's own requests before the ones that other pages make too. The rest are now one line in the report. This can bring up problems that earlier versions missed.
- **Faster.** `verify` runs several checks at the same time, more on a computer with more cores. A doubtful result for a request is repeated with little else running. `timing.json` in the result folder shows where the time went.
- **Clearer reports.** The report says when a page shows an empty state instead of an error. Requests that lead to the same error message count as one screen reader problem, and the message is quoted unless `pageText` is `"off"`.
- **`--base=HEAD^`** and similar names now work. Wrong options are explained in words.

## 1.6.1

Run `npx frontend-chaos update` after installing, then restart your agent. Then install the new test browser with the command that `npx frontend-chaos doctor` prints.

- **GitHub Action.** 1.6.0 cannot install its browser on Ubuntu 26.04, which `ubuntu-latest` now uses. 1.6.1 can. With 1.6.0, use `runs-on: ubuntu-24.04`. The browser is also installed without system packages when they are not needed, which is faster.
- **Playwright 1.66.** The test browser is newer, so a layout can measure slightly differently.
- **Demo page.** The fixed contact form at `/lab/contact/fixed` now sends its text, and sends it once.

## 1.6.0

Run `npx frontend-chaos update` after installing, then restart your agent. A change that passed `verify` in 1.5.0 still passes. The new checks only advise until you add `--strict`.

- **Requests after a click.** `verify` clicks tabs, expandable buttons and buttons such as “Load more”, then makes the request they start fail. It does not follow links. Use `--no-clicks` to turn this and the form check off. See [Clicks and forms](verify.md#clicks-and-forms).
- **Simple forms.** `verify` fills them with made-up values, makes the save fail and tries a double click. Nothing reaches your server.
- **Pull requests.** A GitHub Action runs `verify` on each pull request. Problems that are older than the change do not block it. The same command works elsewhere as `npx frontend-chaos ci`. See [Check pull requests](ci.md).
- **Typed text.** `verify` checks that a form's request contains something that was typed into it.
- **Search, sessions and lost connections.** `verify` checks that an old search answer does not replace a newer one, that text survives an expired session, and that a page works again after being offline. `--no-clicks` turns these off as well.
- **Labels, contrast and spoken errors.** `verify` finds controls without a name, text that is hard to read, and errors that a screen reader does not announce. Use `--no-accessibility` to turn this off. See [Labels, contrast and spoken errors](verify.md#labels-contrast-and-spoken-errors).
- **Firefox and WebKit.** Add `--browser=firefox` or `--browser=webkit` to `verify` or `scan`.
- **Buttons that change something.** `verify` presses buttons such as “Delete” and refuses their request. The page must show a message and take back what it changed. Nothing reaches your server. See [Buttons that change something](verify.md#buttons-that-change-something).
- **Forms in dialogs.** A form that opens after a click is now tested like any other form.
- **Empty while loading.** `verify` holds the data and reports a page that says there is nothing to show before the answer arrives.
- **Mouse only.** `verify` reports something that reacts to a click but cannot be reached with the keyboard.
- **Closed web components.** Their controls are measured too. `scan` can report a confirmed defect there and exit with 1.
- **Agents can use a page step by step.** `chaos_step` can now scroll, drag, hold Shift during a click and type where the focus is. It returns the text of the page or what changed, with emails, card numbers and tokens masked. This text goes to your AI provider. It is off for signed-in pages, and `pageText: "off"` turns it off everywhere. See [Page text](screenshots.md#page-text).
- **Made-up answers in sessions.** Undeclared saves in `chaos_start_session` get a success that repeats what was sent, and questions such as “Are you sure?” are accepted. Both were refused before. Scenarios keep refusing them unless you set `writes` or `dialogs`. Nothing reaches your server.
- **Session results.** `chaos_start_session`, `chaos_step`, `chaos_hold_response`, `chaos_release_response` and `chaos_inject_failure` return an object with the request states under `requests`. They returned a list before.
- **Choosing an option.** The `select` step focuses the field first, as a person would.
- **Refused values.** `verify` answers a form with “not accepted”, as a server does for wrong values. The page must not say that it worked.
- **New entries.** `verify` saves a form with a made-up success and reports an entry that shows up only after a reload.
- **Scrolling and focus.** `verify` reports an area that cannot be scrolled to its end and a field that takes the focus back.
- **Real saves.** Name a local test server under `realSaves` to let an agent send saves in a session. It is off by default, and automatic checks never send any. See [Real saves](agents.md#real-saves).
- **Longer runs.** The new checks open each page several more times. Forms, search fields and buttons that load or change data add the most time. Use `--no-clicks` to turn them off.
- **GraphQL queries sent as `POST`.** They now reach your local server and are tested like a `GET`. They were blocked before, so those pages were INCOMPLETE. Mutations stay blocked. List other `POST` paths that only read data under [`postReads`](results.md).
- **Web components and iframes.** Controls inside open shadow DOM and iframes of the same site are now measured. `scan` can report a confirmed defect there and exit with 1. It returned REVIEW before. Reports no longer have the `shadowControls` count. Start a fresh baseline for pages that use them.
- **Text in scenarios.** `expect` with `text` now waits up to 5 seconds for the page to show the text, and the text has to stay. It read the page once before, right after the answer, so a correct page could fail.
- **Scenarios** can name a GraphQL operation in a request with `graphql`. See [Scenarios](scenarios.md).
- **Benchmark.** The repository has [36 planted bugs](https://github.com/celljuke/frontend-chaos/tree/main/benchmark) and publishes which ones we miss.

## 1.5.0

Run `npx frontend-chaos update` after installing, then restart your agent.

- **Failed saves.** When changed code sends data, `verify` now also asks for a scenario that makes the request fail. Without one the verdict is INCOMPLETE, even if a double-click scenario exists. Your agent can write it from the new template. See [Test a failed save](scenarios.md#test-a-failed-save).
- **Demo page.** `npx frontend-chaos serve` has a contact form at `/lab/contact/broken` that says “Thanks” after a failed request.

## 1.4.2

- **Empty states with error words.** When a request fails, text such as “No failed logins” or “0 errors” no longer counts as an error message. A page that only shows such text is now a confirmed defect, in `scan` and in `verify`. Text that could be either, such as “Sorry, no results found”, gets REVIEW in `scan` and INCOMPLETE in `verify`.

## 1.4.1

- **Readable demo.** `npx frontend-chaos demo` prints a short result instead of JSON. Add `--json` for the old output.
- **Missing browser.** Commands and MCP tools print the command that installs the test browser.

## 1.4.0

Run `npx frontend-chaos update` after installing, then restart your agent. Some results change.

- **Missing error messages.** A scan that names a request (`--api`, `--trpc` or `--graphql`) has a new check, such as `fails-503`. It fails the request until the page stops trying again. If the page then shows no data and no error message, that is a confirmed defect and the scan exits with 1. It was incomplete with no defects before. `verify` uses the same check.
- **Longer scans.** The new check waits for the last retry. It usually adds 5 to 30 seconds, and it runs twice when it finds a defect.
- **Control names.** Controls are named by their label when every word in it is on a fixed list of common interface words, such as “Severity” or “Saved filters”. See [what a control name can contain](screenshots.md#what-a-control-name-can-contain). Other controls are named after their test id, route or React component, for example “Filter chip component (button)”. A wrapper and the button inside it are counted once. Start a fresh baseline, because names and counts changed.
- **Keyboard warnings.** They name the control. A warning that does not repeat is listed as unstable and is no longer a finding.
- **Smaller `chaos_investigate` results.** Pass `check` to get the full tab order of one check.

## 1.3.2

Run `npx frontend-chaos update` after installing, then restart your agent. If it says that the MCP server is missing, run the `init` command it prints.

- **Smaller scan results.** `chaos_scan` used to return so much text that Claude Code could save it to a file and hide the image lines from the agent. Results now stay within 40,000 characters. Full evidence is in the local report and in `chaos_investigate`.
- **Image lines come first.** If your own code reads MCP results, `content[0]` can now be image lines instead of JSON. Look for the text item that holds JSON.
- **Hidden alerts.** Empty alerts and alerts only for screen readers no longer count as visible errors. Name one as `errorMarker` to check it.
- **Login.** A login that times out now says what was missing, such as the sign-in or the ready marker.
- **Paths.** Scan tools and `chaos_replay` accept the absolute path of a scan or run from the same session.

## 1.3.0

Run `npx frontend-chaos update` after installing, then restart your agent. Some results change.

- **Images.** Confirmed defects now save masked images, and close-ups go to your agent. See [Screenshots](screenshots.md) to turn this off.
- **Failed requests.** A scan with an injected failure now passes when the page shows a clear error message that stays. It was incomplete before.
- **Request counts.** A scenario that expects a request count now fails when there are too many requests and a later step gets stuck. It ended as an error before.
