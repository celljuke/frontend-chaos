# Verify a change

`verify` answers one question. Is the change you or your agent just made safe to call done? Start your app, then run

```sh
npx frontend-chaos verify
```

It reads the changed files from Git, finds the pages that show them, and checks each page. It opens the page, checks its controls at 1280px and 375px, tries longer text, and makes each `GET` request slow and then fail. It ends with one verdict and one page of evidence.

| Verdict | Meaning | Exit |
| --- | --- | --- |
| PASS | Every required check ran and nothing broke | 0 |
| FAIL | Something broke, and it broke again when repeated | 1 |
| INCOMPLETE | Something could not be checked. The report says what to add | 2 |

A PASS covers these checks only. Without a request checklist, it does not say whether the change does what you asked for.

**Pages it cannot find by itself.** Routes are found for Next.js, SvelteKit, Nuxt and Astro. For other apps, and for addresses such as `/orders/[id]`, name the page. A `--ready` selector that appears once the data is shown makes the result more certain.

```sh
npx frontend-chaos verify /orders/42 --ready='[data-testid="order"]'
npx frontend-chaos verify --plan        # list the pages without opening a browser
npx frontend-chaos verify --base=main   # choose what to compare with
npx frontend-chaos verify verify-ID     # repeat the same checks after a fix
```

**When a request fails**, the page must try again or show an error message. The request fails until the page stops trying again. Endless loading or a blank page is then a FAIL. An empty state such as “No failed logins” is not an error message. A page that loses its data and shows no message is a FAIL too, if `verify` could tell which part of the page needs the data. Otherwise the result is INCOMPLETE. Use `--error-marker=SELECTOR` when the message is not recognized, and `--optional-read=/api/badge` for requests users do not need to know about.

**When changed code sends data**, the verdict stays INCOMPLETE until two scenarios in `chaos/` test it. One double-clicks the button and expects one request. The other makes the request fail and [checks what the user sees](scenarios.md#test-a-failed-save). Responses are fake, so nothing real is sent. Your agent can write both from the templates in the skill. Scenarios can also use `hover`, `select`, `reload` and a `visible` assertion.

`verify` finds writes by reading the changed files. It can miss one that is hidden behind a helper in a file that did not change. It does not test `POST` reads, server-side fetching or requests that only start after a click.

## Check it against your request

Your agent can turn your request into a short list with `chaos_checklist`, before it judges its own work. You approve the list in the editor if it supports that, or with

```sh
npx frontend-chaos checklist approve
```

The list is saved in `chaos/request/checklist.json`. Each item links to the scenarios that prove it. A failed item makes the verdict FAIL. An untested item, or a list you have not approved, keeps it INCOMPLETE. Changing the words drops the approval. Remove the file when the work is done.

## Stop an agent from finishing too early

This hook is off until you add it. It works in Claude Code and Codex.

```sh
npx frontend-chaos update --agent=claude --stop-hook=on
npx frontend-chaos update --agent=codex --stop-hook=on
```

When a turn changes UI files, the agent cannot finish until `verify` returns PASS for exactly those files. After three attempts it may stop, and you see a warning instead. Changes made before the turn are ignored. In Codex, trust the project and review the hook with `/hooks`. Use `--stop-hook=off` to remove it.

The hook adds entries to `.claude/settings.json` or `.codex/hooks.json`. It keeps file hashes under `.frontend-chaos/turns` and stores no source text. It is a reminder, not a security boundary, because an agent that can edit files can also edit the hook. If the hook itself fails, the agent is allowed to stop.
