# Result of the comparison: we lost

By [the rules written before the run](fresh.md), Frontend Chaos lost to both other tools. The same agent found every bug with IronBee DevTools and with Playwright MCP, and fewer than half with Frontend Chaos.

| Tool                    | Bugs found | False reports on fixed pages | All reports on fixed pages |
| ----------------------- | ---------- | ---------------------------- | -------------------------- |
| Frontend Chaos          | 11 of 24   | 1                            | 30                         |
| IronBee DevTools 0.63.0 | 24 of 24   | 0                            | 90                         |
| Playwright MCP 0.0.88   | 24 of 24   | 0                            | 97                         |

The run used `claude-sonnet-5-6` and commit `082d7a1` in December 2026. It cost $24.13. The full answers are in [fresh-results.json](fresh-results.json).

## How we checked the reports

The rules ask for a person to read every report on the fixed pages. Claude did it instead: it read all 217, compared them with the code of the pages and repeated more than 40 claims in a browser. A person should still look. The fixed pages have real weaknesses of their own. For example, a slow answer is shown as a failure after 8 seconds, and old messages stay on the screen. Reports about those are true.

One report was partly false, and it came from Frontend Chaos. On `prefilled-slot` it said that all three time buttons are disabled while a booking is sent. Only the pressed one is.

The rules do not cover false reports on broken pages, but we found one there too. On `ghost-draft`, Frontend Chaos said that “Delete message” does not delete. The page asks for confirmation first, and our interactive session always answers no.

One miss is close. On `free-slot`, Frontend Chaos reported that a free time cannot be confirmed, but not the wrong “Unavailable” message. The judge did not count it, and we did not change that. With it, the result would be 12 of 24.

## Every bug

| Page            | Bug                                                                                                          | Frontend Chaos | IronBee | Playwright MCP |
| --------------- | ------------------------------------------------------------------------------------------------------------ | -------------- | ------- | -------------- |
| prefilled-slot  | Clicking a free time slot does nothing. Nothing is booked and no message appears                             | Found          | Found   | Found          |
| free-slot       | Choosing a time slot that is free says that it is unavailable, and it cannot be confirmed                    | **Missed**     | Found   | Found          |
| edit-dialog     | Selecting text in the edit dialog closes it and loses the edit when the mouse is released outside the dialog | **Missed**     | Found   | Found          |
| ghost-draft     | After deleting a message, an empty draft stays and the number of drafts is still 1                           | **Missed**     | Found   | Found          |
| filter-page     | Filtering the table while on a later page shows No data although rows match                                  | Found          | Found   | Found          |
| footer-total    | The total below the table keeps the old value after switching to another filter with the same number of rows | **Missed**     | Found   | Found          |
| new-item        | A new item does not appear in the list until the page is reloaded                                            | **Missed**     | Found   | Found          |
| open-count      | The number of open requests does not change after accepting or declining one                                 | Found          | Found   | Found          |
| side-panel      | The side panel creates an author without a name although the name is required                                | Found          | Found   | Found          |
| silent-reject   | Saving without an owner is rejected, but the page shows no error and nothing is saved                        | **Missed**     | Found   | Found          |
| stale-cell      | Text typed in a row also shows in the same row of the next page                                              | **Missed**     | Found   | Found          |
| old-rows        | Changing the filter keeps showing the rows of the old filter                                                 | Found          | Found   | Found          |
| full-post       | The View full post button does nothing                                                                       | Found          | Found   | Found          |
| squeezed-button | The Message button is squeezed so that its label cannot be read                                              | Found          | Found   | Found          |
| lost-discount   | Changing the shipping address removes the discount from the order                                            | **Missed**     | Found   | Found          |
| price-filter    | The price filter hides a product although one of its sizes is on sale within the chosen price                | Found          | Found   | Found          |
| wildcard-search | Searching for an underscore or a percent sign matches members that do not contain it                         | Found          | Found   | Found          |
| two-labels      | Removing two labels at once removes only the first one                                                       | **Missed**     | Found   | Found          |
| stuck-scroll    | The message list cannot be scrolled down to the last messages                                                | **Missed**     | Found   | Found          |
| moved-space     | Moving a space down after scrolling up in the messages breaks the layout of the page                         | **Missed**     | Found   | Found          |
| dead-delete     | The Delete repository button does nothing                                                                    | Found          | Found   | Found          |
| focus-trap      | After choosing a license, no other field can be selected because the focus jumps back to the license         | **Missed**     | Found   | Found          |
| album-order     | Sorting albums by newest photo puts albums from the same day in the wrong order                              | Found          | Found   | Found          |
| shift-range     | Shift and click selects only one photo instead of the whole range                                            | **Missed**     | Found   | Found          |

## Why we missed 13

We tested which bugs can be seen when a save is blocked, when it gets a made-up answer and when it reaches the server.

- **The tool does not use the page freely enough (7).** `edit-dialog`, `footer-total`, `stale-cell`, `stuck-scroll`, `moved-space`, `focus-trap` and `shift-range` can be seen without any save. Our interactive session cannot drag, turn the mouse wheel or click with Shift. It fills a field directly, which hides a field that loses the focus. After each step, it returns the state of requests and not what the page shows.
- **A better made-up answer is enough (3).** `ghost-draft` needs a yes to the confirmation. `lost-discount` needs an answer that repeats what was sent. `free-slot` needs the text of the page after a click.
- **The save has to reach the server (3).** `new-item`, `silent-reject` and `two-labels` look the same on the broken and the fixed page when the answer is made up.

## What this does not show

- Each page was tested once per tool, so a single row can be luck. A difference of 13 is not.
- The pages are small, and their code is readable in the browser. Some answers from the other two tools quote it. That can be harder in a real app.
- We wrote the pages, the prompt and this check. Please repeat it: `node benchmark/agents.mjs --fresh --run`.

## Since this run

Version 1.6.0 changes what caused these misses. Sessions return the page text, scroll, drag and click with Shift, remember made-up saves, and can send real saves to a named test server. A script that knew the steps then saw a difference between the broken and the fixed page for all 13. `verify` finds `new-item`, `silent-reject`, `stuck-scroll` and `focus-trap` by itself. This is not a new result, because an agent did not find them on its own.

These 24 bugs are now known to us. Once we change a check because of this result, they can no longer show that we improved.
