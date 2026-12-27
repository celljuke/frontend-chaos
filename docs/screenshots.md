# Screenshots and privacy

A scan now keeps images of confirmed defects without being asked. Each one has the full page, an annotated copy and a close-up of the affected control. Passing and review checks keep none. After a repair, a scan with `--compare` keeps one image of the fixed page so you can see both sides.

![An annotated scan image. The Menu button, outlined in red, covers the Change status button, outlined in blue](images/covered-button.png)

Choose what to keep with `screenshots` in `frontend-chaos.config.ts`, then restart MCP.

| Value | Images kept |
| --- | --- |
| `"failures"` (default) | Confirmed scan defects and failed scenarios |
| `"all"` | Every check, the same as adding `--screenshots` |
| `"off"` | None. This overrides every flag and agent request |

**You see the images in the answer.** Tool results include an image line for the page and up to three close-ups, and the skill tells your agent to paste them into its answer. Your client draws them from the local files. This includes signed-in pages, because only the file path reaches the AI provider. A client that cannot draw local images, such as a plain terminal, shows the path instead. After upgrading from 1.3.0, run `npx frontend-chaos update` and restart MCP to get the new instructions.

**Your agent also gets close-ups.** `chaos_scan` attaches up to three close-ups of distinct confirmed defects to its reply. Your agent's AI provider receives them. Scans of signed-in pages attach none unless `screenshot` is true. In a session, it also gets an image when it calls `chaos_capture_evidence` with `look: true`. Use `"off"` if page images must never leave your machine.

**Private text is masked first.** Form fields, avatars and email links were already covered. Email addresses, card numbers, formatted phone numbers, access tokens, labeled passwords and long opaque identifiers are now covered wherever they appear as page text. If text keeps changing and cannot be masked, no image is saved.

Masking has limits. It cannot recognize names, postal addresses or account balances. It cannot read text inside images, canvas, CSS content or closed shadow DOM. Add `data-chaos-private` to those elements, or pass `--mask=SELECTOR`. Masks apply to images and to [page text](#page-text), not to the text in reports. Use synthetic data.

A plan saved before 1.3.0 may contain `"screenshot": false`. That still means no images. Remove the line to use the project setting.

## Page text

When your agent uses a page step by step with `chaos_start_session`, each step returns the text of the page or what changed in it. Your agent's AI provider receives this text. Scans and `verify` do not send it.

Password, one-time code and card fields are hidden, and so is everything inside `[data-chaos-private]` or a selector listed under `mask` in the plan. Email addresses, card numbers, formatted phone numbers and access tokens are hidden as well. Names, postal addresses and balances are not recognized. Requests are listed with their method and path only.

| `pageText` | What your agent receives |
| --- | --- |
| Not set | Page text, unless `storageState` is set. Signed-in pages can show real data |
| `"on"` | Page text, also on signed-in pages |
| `"off"` | No page text, messages or errors. Only request states and how far the page scrolled |

## What a control name can contain

Reports name controls so that you can find them. A name comes from one of these:

- **The control's label**, if every word is on a fixed list of common interface words such as “alerts”, “priority” or “saved”. Digits and punctuation are left out. This includes labels that people typed, such as a saved filter or folder called “My open cases”. A label with any other word, such as a person or company name, is not used.
- **Names from the code:** a test id or `name` attribute without digits, the first part of a link's route, or a React component. Component names end in “component”.
- **A general description**, such as “Menu” or “Action”.

In table and list rows, a label is used only if it matches a short list of actions, such as “Open” or “Assign”. Navigation lists follow the first rule. Names are saved in the local report and included in the tool results your agent reads.

## Evidence privacy

Passing checks need `--screenshots` or `--screenshot` to keep an image. Inputs, selects, textareas, editable content marked true and `[data-chaos-private]` are masked in scans. Add one `--mask` per required selector. Missing required masks stop capture. For numeric geometry rendered on a blank canvas use `--controls-only`. Raw screenshots may contain other page content. Plans, selectors, routes and screenshots can be sensitive. Keep the whole .frontend-chaos directory local and ignored by Git.
