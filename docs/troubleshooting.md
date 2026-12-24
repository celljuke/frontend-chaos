# Limits and troubleshooting

Use a trusted, local development app with synthetic data. The CLI and MCP create fresh Chromium pages. They block off-origin HTTP requests, redirects, unmatched writes, unmocked WebSockets and service workers. Local GET requests still run. This can affect authentication, external resources, live reload and streaming. These checks are not a security sandbox. Do not point them at production or a local proxy to real customer systems.

- Keep evidence local. Screenshots, traces, fixture JSON and error messages may contain sensitive data. Use mask with an array of screenshot selectors. This does not redact text reports. --trace is opt-in and cannot be combined with masks. Your coding agent may transmit tool output according to its own settings.
- **Browser missing:** if a command says “The test browser is not installed”, run the install command it prints. It names the matching Playwright version. On supported Linux runners use `npx playwright@1.58.2 install --with-deps chromium`.
- **Missing request:** check hostname, method, query order, debounce, navigation and cancellation. A hold must follow the triggering action. An SSR-only request never enters the browser.
- **MCP connected but no results:** check chaos_catalog, start the app and verify its exact origin. Check that the server process has a writable working directory.
- **Scope:** Chromium, HTTP scenarios, simulated browser streams and DOM checks. No production recording, hosted execution, automated code changes by the server or cross-browser guarantee.
