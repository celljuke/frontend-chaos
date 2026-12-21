# Frontend Chaos

Reproduce frontend race conditions and network failures with Playwright. Run locally with Node 20+.

```sh
npm ci
npx playwright install chromium
npm run demo
```

The demo expects one stale Paris result in the broken component. The guarded component should keep London.
