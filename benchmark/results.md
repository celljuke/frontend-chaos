# Benchmark results

Frontend Chaos 1.6.0 caught 27 of 36 planted bugs and missed 9. It reported a problem on 0 of the 36 fixed pages.

| Page | Planted bug | Broken page | Fixed page |
| --- | --- | --- | --- |
| shop/products | The product list keeps loading forever when its request fails | Caught | PASS |
| shop/reviews | The Reviews tab keeps loading forever when its request fails | Caught | PASS |
| shop/load-more | Load more does nothing and says nothing when its request fails | Caught | PASS |
| shop/write-review | The review form says thanks although the save failed | Caught | PASS |
| shop/order | A double click on the order button places two orders | Caught | PASS |
| shop/cookie-bar | A cookie bar covers the checkout button on a phone | Caught | PASS |
| shop/search | A slow answer to an old search replaces the newer result | Caught | PASS |
| shop/total | The basket total leaves out the shipping cost | **Missed** | PASS |
| inbox/graphql | The page goes blank when its GraphQL request fails | Caught | PASS |
| inbox/empty | A failed request looks like an empty inbox | Caught | PASS |
| inbox/reply | The reply is cleared although it was not sent | Caught | PASS |
| inbox/details | Opening a message shows an empty box when its request fails | Caught | PASS |
| inbox/long-subject | A long subject pushes the archive button out of reach | Caught | PASS |
| inbox/component | A badge covers the send button inside a web component | Caught | PASS |
| inbox/retry | Try again only hides the error and never sends the message | Caught | PASS |
| inbox/unread | The unread count stays the same after reading a message | **Missed** | PASS |
| admin/search-users | Users loaded with a POST search keep loading forever on failure | Caught | PASS |
| admin/settings | Saving the settings fails without any message | Caught | PASS |
| admin/toolbar | The export button is cut off on a phone | Caught | PASS |
| admin/frame | A label covers the save button inside an embedded page | Caught | PASS |
| admin/crash | A chart script throws an error on every load | Caught | PASS |
| admin/loading-flash | The page says there are no users while they are still loading | **Missed** | PASS |
| admin/keyboard | A menu item cannot be reached with the keyboard | **Missed** | PASS |
| admin/contrast | Light gray help text on white cannot be read | Caught | PASS |
| admin/dialog-form | A double click in the new user dialog creates two users | **Missed** | PASS |
| admin/unlabelled | A screen reader cannot tell what a text field is for | Caught | PASS |
| admin/silent-error | A screen reader is not told that saving failed | Caught | PASS |
| admin/session | An expired session sends the user to sign in and the text is lost | Caught | PASS |
| admin/unsent | The form says saved but never sends what the user entered | **Missed** | PASS |
| admin/offline | Show more stays disabled after the connection was lost for a moment | Caught | PASS |
| booking/next-week | The calendar disappears when the next week cannot be loaded | Caught | PASS |
| booking/saving | The booking form says Saving forever when the request fails | Caught | PASS |
| booking/arrows | The month name covers the arrow buttons on a phone | Caught | PASS |
| booking/false-ok | The page says booked although the reply says it failed | **Missed** | PASS |
| booking/closed-component | A label covers a button inside a closed web component | **Missed** | PASS |
| booking/cancel | A cancelled booking disappears although the request failed | **Missed** | PASS |

This file is written by `node benchmark/run.mjs --save`. Every finding is in [results.json](results.json).
