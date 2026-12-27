# Verify a change

`verify` answers one question. Is the change you or your agent just made safe to call done? Start your app, then run

```sh
npx frontend-chaos verify
```

It reads the changed files from Git, finds the pages that show them, and checks each page. It opens the page, checks its controls at 1280px and 375px, tries longer text, and makes each data request slow and then fail. Then it clicks controls that load more data, tries search fields and simple forms, and checks labels and contrast. It ends with one verdict and one page of evidence.

| Verdict | Meaning | Exit |
| --- | --- | --- |
| PASS | Every required check ran and nothing broke | 0 |
| FAIL | Something broke, and it broke again when repeated | 1 |
| INCOMPLETE | Something could not be checked. The report says what to add | 2 |
| SKIPPED | Only files that no page shows were changed, such as the README | 0 |

A PASS covers these checks only. Without a request checklist, it does not say whether the change does what you asked for.

**Pages it cannot find by itself.** Routes are found for Next.js, SvelteKit, Nuxt and Astro. For an address such as `/orders/[id]`, `verify` opens up to six other pages and follows the first link that works. Name the page if there is no such link, and in other apps. A `--ready` selector that appears once the data is shown makes the result more certain.

```sh
npx frontend-chaos verify /orders/42 --ready='[data-testid="order"]'
npx frontend-chaos verify --plan        # list the pages without opening a browser
npx frontend-chaos verify --base=main   # choose what to compare with
npx frontend-chaos verify verify-ID     # repeat the same checks after a fix
```

**Pages that you name are added** to the changed pages that `verify` finds. With `--auth`, the saved session is used for the others too. A page where nothing proves the sign-in is checked without it, and the report says so. Use `--only` to check just the ones you name. The report then says which changed pages were left out.

**Code that runs on the server.** When a changed file is used by an API route, `verify` checks up to three pages that name its address. If a change leads to no page at all, such as a new version in `package.json`, it checks the start page and says so.

**An app in a larger repository.** Set its folder in the project config, and run `verify` from the root. Changes to other packages that the app imports lead to its pages too.

```ts
export default { origin: "http://localhost:3000", app: "apps/web" }
```

**A page with many requests.** `verify` tests eight per page, starting with the ones that fill the content of this page. The report names the rest. They fail together once, to find error messages that a screen reader does not announce. Use `--max-reads=20` to test more.

**When a request fails**, the page must try again or show an error message. The request fails until the page stops trying again. Endless loading or a blank page is then a FAIL. An empty state such as “No failed logins” is not an error message. A page that loses its data and shows no message is a FAIL too, if `verify` could tell which part of the page needs the data. Otherwise the result is INCOMPLETE. Use `--error-marker=SELECTOR` when the message is not recognized, and `--optional-read=/api/badge` for requests users do not need to know about.

**When changed code sends data**, a double click and a failed save must be tested. The [built-in checks](#clicks-and-forms) count if they clearly used the form or button of that file and found no problem. They cannot tell when the request has no readable address and the file has more than one save. In that case, or if they found a problem, the verdict stays INCOMPLETE until two scenarios in `chaos/` test it. One double-clicks the button and expects one request. The other makes the request fail and [checks what the user sees](scenarios.md#test-a-failed-save). Responses are fake, so nothing real is sent. Your agent can write both from the templates in the skill. Scenarios can also use `hover`, `select`, `reload` and a `visible` assertion.

`verify` finds writes by reading the changed files. It can miss one that is hidden behind a helper in a file that did not change.

**GraphQL queries sent as `POST`** are tested too. Only a request made of nothing but queries reaches your local server. A stored query that sends a hash instead of its text cannot be recognized. If another `POST` address only reads data, such as a search, list it in the project config. Never list an address that also changes data, because its requests are really sent.

```ts
export default { origin: "http://localhost:3000", postReads: ["/api/search"] }
```

`verify` does not test data that the server fetches before it sends the page.

## Clicks and forms

After the page has loaded, `verify` clicks up to four controls that load data. These are tabs, buttons that expand something, and buttons with names such as “Load more” or “Next page”. It skips links and names such as “Delete” or “Sign out”. The request that the click starts then fails, and the page must show an error message.

It also fills up to three simple forms with made-up values, such as `test@example.com`. It makes the save fail and checks the same things as a [failed save scenario](scenarios.md#test-a-failed-save). Then it double-clicks the button and expects one request. The answers are fake, so nothing reaches your server. Forms with payment details or files are skipped. A form that a button opens, such as “New user”, is tested too.

More situations are tested on the same page.

- **Fast typing in a search field.** The answer to the first search arrives after the answer to the second one. The page must keep the newer result. Your app gets real searches for this. If every search shows the same result, the report says that nothing could be compared.
- **A save that sends nothing.** At least one typed text must be in the request. This finds a form that says it saved but sends an empty body. It does not find a single missing field, and it says nothing when the body cannot be read, for example because it is encrypted.
- **A session that expires.** The save gets a 401 answer, and so does every request after it. The page must say so and keep what the user entered. If it moves to a sign-in page, the text must be in `sessionStorage` or `localStorage`. Sign-in forms are skipped.
- **A lost connection.** The browser goes offline, the first control that loads data is clicked, and the connection comes back. The page must be able to load the data without a reload.
- **Values that are refused.** The server answers that it does not accept them, with status 422. For GraphQL, and for an app whose answers contain `"ok": true` or `"success": true`, it says no with status 200. The page must not say that it worked.
- **A new entry.** The save gets a made-up success. If the page shows the new entry only after a reload, that is reported. It is tested only when the page loads a list from the same address, and not when the page listens for live updates.
- **An area that stops scrolling.** Every scrolling area must reach both ends.
- **A field that keeps the focus.** After a valid value, the next field must be usable.
- **Data that takes a while.** The page must not say “No users” while the users are still loading.

### Buttons that change something

`verify` presses up to six buttons outside forms whose name says that they change something, such as “Delete”, “Cancel booking” or “Archive”. Their request is refused, so nothing reaches your server. The page must show an error message. If it already removed the item, it must bring it back. A question such as “Are you sure?” is answered with yes.

Buttons about payments or accounts are skipped. So are changes that your app sends as a `GET`, when the address says so, for example `/delete`. A `GET` with an unclear address is still sent. Use `--no-clicks` if your app changes data that way.

## Labels, contrast and spoken errors

`verify` uses rules from [axe-core](https://github.com/dequelabs/axe-core) to find controls and images without a name, and text with too little contrast. It also finds elements that react to a click but cannot be reached with the keyboard. It looks at the page after it has loaded, at 1280px. It also notes when a page shows an error that a screen reader does not announce. Put such a message in an element with `role="alert"`, or link it to the focused field with `aria-describedby`. Use `--no-accessibility` to turn these checks off. They cover a small part of accessibility, so a PASS does not mean that a page is accessible.

## New checks only advise

The checks in the two sections above are new, so by default they only advise. A finding is listed under “look at” and the verdict stays PASS. Add `--strict` to make them fail the change. This also applies to controls in web components and iframes. Use `--no-clicks` to turn clicks and forms off.

```sh
npx frontend-chaos verify /orders --strict
```

If changed code sends data, a problem with its double click or failed save keeps the verdict INCOMPLETE.

## Other browsers

Checks run in Chromium. Repeat them in Firefox or in WebKit, the engine of Safari, with one option. `scan` has it too. If the browser is missing, the command prints how to install it.

```sh
npx frontend-chaos verify /orders --browser=firefox
npx frontend-chaos verify /orders --browser=webkit
```

## Check every pull request

The [GitHub Action](ci.md) runs `verify` on GitHub and tells new problems from old ones.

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
