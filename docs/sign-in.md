# Test a signed-in page

## From your coding agent

> Test my protected inbox with my disposable account. Open sign-in if needed and continue when the inbox loads.

The agent can start `chaos_login` with `{"path":"/sign-in","verify":"/inbox","ready":"[data-testid=inbox-loaded]"}`. The MCP server needs a local desktop. Enter credentials only in the browser. Verification runs in a separate read-only browser even if the sign-in page stalls. No terminal confirmation is required.

The agent calls `chaos_login` with `{"action":"wait"}` until verified, then retries the original authorized request once. Each wait returns within ten seconds. Use `status` for an immediate update or `cancel` to stop. If verification times out, the message says whether no sign-in was detected, the app still asked for sign-in, or the marker did not appear. Refresh a saved session with `replace: true`. The tool remembers the verified target and selector for that origin and sign-in path. The login window closes after verification or a five-minute timeout. Use a marker that also appears for an empty account.

## From the command line

Use a disposable account on a trusted local app. Keep the dev server running. The examples use a sign-in route and an inbox that renders a specific marker after loading. Substitute your own paths and selectors.

```sh
npx frontend-chaos login /sign-in --verify=/inbox --ready='[data-testid="inbox-loaded"]'
npx frontend-chaos scan /inbox --auth --ready='[data-testid="inbox-loaded"]'
```

1. Sign in in the temporary Chromium window. The CLI checks that the marker is absent for a guest, then opens the protected path in a fresh read-only context with your session. When the marker appears and stays visible, it saves automatically, even if the original page stays on “Signing in”. Close the sign-in window to cancel. Failed verification leaves the previous session file intact. Never paste a password, cookie or state file into chat.
2. Add `--auth` only to scans that should use this session. The dedicated login file is bound to the configured origin, including its port. It lives in `.frontend-chaos/session/state.json`, with a local Git ignore rule and owner-only permissions on POSIX. Treat it as a credential. A saved cookie alone cannot prove a successful login.
3. Run `npx frontend-chaos login /sign-in --replace` to refresh. The verified path and marker are remembered locally for the same origin and sign-in path without a query. Use a query-free verification path. Use `--manual` to open the protected route yourself and type `save`. Without a stored check or `--verify`, login uses manual mode. Run `npx frontend-chaos logout` to remove the local login file. This leaves server sessions and separately supplied Playwright files unchanged.

Login permits same-origin POST form submissions in addition to GET and HEAD. Redirects, third-party sign-in and other origins are blocked. If your flow requires them, use a test state prepared separately in Playwright and pass `--storage-state=.frontend-chaos/auth.json` with a ready marker. The scan itself never forwards POST. A project `storageState` setting applies to ordinary scans. Explicit `--auth` selects the login file instead.
