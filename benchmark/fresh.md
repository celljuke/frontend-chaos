# A comparison on bugs we did not choose for ourselves

These rules were written before the first run. See [the result](fresh-results.md). They compare Frontend Chaos, IronBee DevTools and Playwright MCP, each used by the same agent with the same prompt.

## Where the bugs come from

We searched GitHub once for bug reports of each of 12 open source apps and took the first two reports per app that fit, in the order of the search results. A report fits when:

- it describes something a user can see on one page
- the steps are clear from the report, or from its title when the report could not be opened
- it needs no second browser, no server setting and no large amount of data
- it is about a web page, and the maintainers did not call it intended
- the same mistake is not in the list already

We rebuilt each bug as a small page, because the real apps are too large to run 144 times. The rebuilt page shows the same symptom, but its code is ours. When a report named no cause, we chose one. [A test](../tests/integration/fresh.test.js) uses every page like a person would. It proves that the bug is in the broken page and not in the fixed one.

| Page            | Bug                                                                                                          | Report                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| prefilled-slot  | Clicking a free time slot does nothing. Nothing is booked and no message appears                             | [calcom/cal.diy#30707](https://github.com/calcom/cal.diy/issues/30707)                 |
| free-slot       | Choosing a time slot that is free says that it is unavailable, and it cannot be confirmed                    | [calcom/cal.diy#20079](https://github.com/calcom/cal.diy/issues/20079)                 |
| edit-dialog     | Selecting text in the edit dialog closes it and loses the edit when the mouse is released outside the dialog | [mattermost/mattermost#10771](https://github.com/mattermost/mattermost/issues/10771)   |
| ghost-draft     | After deleting a message, an empty draft stays and the number of drafts is still 1                           | [mattermost/mattermost#24022](https://github.com/mattermost/mattermost/issues/24022)   |
| filter-page     | Filtering the table while on a later page shows No data although rows match                                  | [grafana/grafana#118278](https://github.com/grafana/grafana/issues/118278)             |
| footer-total    | The total below the table keeps the old value after switching to another filter with the same number of rows | [grafana/grafana#135971](https://github.com/grafana/grafana/issues/135971)             |
| new-item        | A new item does not appear in the list until the page is reloaded                                            | [makeplane/plane#4925](https://github.com/makeplane/plane/issues/4925)                 |
| open-count      | The number of open requests does not change after accepting or declining one                                 | [makeplane/plane#8473](https://github.com/makeplane/plane/issues/8473)                 |
| side-panel      | The side panel creates an author without a name although the name is required                                | [directus/directus#9006](https://github.com/directus/directus/issues/9006)             |
| silent-reject   | Saving without an owner is rejected, but the page shows no error and nothing is saved                        | [directus/directus#24710](https://github.com/directus/directus/issues/24710)           |
| stale-cell      | Text typed in a row also shows in the same row of the next page                                              | [nocodb/nocodb#5098](https://github.com/nocodb/nocodb/issues/5098)                     |
| old-rows        | Changing the filter keeps showing the rows of the old filter                                                 | [nocodb/nocodb#5053](https://github.com/nocodb/nocodb/issues/5053)                     |
| full-post       | The View full post button does nothing                                                                       | [mastodon/mastodon#41912](https://github.com/mastodon/mastodon/issues/41912)           |
| squeezed-button | The Message button is squeezed so that its label cannot be read                                              | [mastodon/mastodon#41206](https://github.com/mastodon/mastodon/issues/41206)           |
| lost-discount   | Changing the shipping address removes the discount from the order                                            | [saleor/saleor#4675](https://github.com/saleor/saleor/issues/4675)                     |
| price-filter    | The price filter hides a product although one of its sizes is on sale within the chosen price                | [saleor/storefront#1287](https://github.com/saleor/storefront/issues/1287)             |
| wildcard-search | Searching for an underscore or a percent sign matches members that do not contain it                         | [TryGhost/Ghost#34322](https://github.com/TryGhost/Ghost/issues/34322)                 |
| two-labels      | Removing two labels at once removes only the first one                                                       | [TryGhost/Ghost#32426](https://github.com/TryGhost/Ghost/issues/32426)                 |
| stuck-scroll    | The message list cannot be scrolled down to the last messages                                                | [element-hq/element-web#26076](https://github.com/element-hq/element-web/issues/26076) |
| moved-space     | Moving a space down after scrolling up in the messages breaks the layout of the page                         | [element-hq/element-web#34567](https://github.com/element-hq/element-web/issues/34567) |
| dead-delete     | The Delete repository button does nothing                                                                    | [go-gitea/gitea#10565](https://github.com/go-gitea/gitea/issues/10565)                 |
| focus-trap      | After choosing a license, no other field can be selected because the focus jumps back to the license         | [go-gitea/gitea#8919](https://github.com/go-gitea/gitea/issues/8919)                   |
| album-order     | Sorting albums by newest photo puts albums from the same day in the wrong order                              | [immich-app/immich#25072](https://github.com/immich-app/immich/issues/25072)           |
| shift-range     | Shift and click selects only one photo instead of the whole range                                            | [immich-app/immich#33593](https://github.com/immich-app/immich/issues/33593)           |

## What counts as a win

- **More bugs.** Frontend Chaos finds at least 3 more of the 24 bugs than the other tool. A smaller difference is a tie.
- **No more false reports.** On the fixed pages, it makes no more false statements than the other tool. A person reads every report on a fixed page. It is false only when the page does not do what the report says.
- **Every answer counts.** A run without an answer is repeated. A run with an answer is never repeated.

We publish the result when we lose, too.

## What is fixed before the run

The checks are those of commit `418504f`. If we change a check after seeing a result, these 24 bugs can no longer be used to compare. We did not run Frontend Chaos on the pages before the comparison.

One run per page says little about a single bug, because an agent does not do the same thing twice. We wrote the pages and the prompt, so someone else should repeat this.
