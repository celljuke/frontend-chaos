# Contributing

Ask setup questions in [GitHub issues](https://github.com/celljuke/frontend-chaos/issues). Use [private reporting](SECURITY.md) for security concerns. Read the [code of conduct](CODE_OF_CONDUCT.md) before participating.

Run `pnpm build`, `pnpm typecheck`, `pnpm test`, `bash tests/smoke.sh` and `pnpm run repeat` (50 runs per search implementation). Use port 4173 for the smoke checks. Submit a minimal synthetic case and a passing control. [MIT](LICENSE).

See the [reproducibility guide](docs/reproducibility.md) for the baseline and release checks.

## Run from a checkout

```sh
git clone https://github.com/celljuke/frontend-chaos.git
cd frontend-chaos
corepack enable
# Use Node 22.13+ and pnpm 10.5.2
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm run preflight
pnpm run demo
```

The demo runs seven checks on an ephemeral server. It exits successfully only if the deliberately broken result is Paris and all controls pass. For replay, use a persistent server. Run `pnpm run playground` in a second terminal. Open [the demo](http://127.0.0.1:4173) and click **Run the race**.

```sh
node src/cli.js schema
node src/cli.js list skills/frontend-chaos/scenarios
node src/cli.js check skills/frontend-chaos/scenarios/race-broken.json
node src/cli.js run skills/frontend-chaos/scenarios/race-broken.json http://127.0.0.1:4173 --trace
# The deliberate failure exits 1. Substitute the printed directory below.
node src/cli.js report .frontend-chaos/RUN
node src/cli.js replay .frontend-chaos/RUN http://127.0.0.1:4173
npx playwright show-trace .frontend-chaos/RUN/trace.zip
node src/cli.js export skills/frontend-chaos/scenarios/race-fixed.json fixed.spec.mjs --standalone
npx playwright test fixed.spec.mjs
```

In an installed project use `npx frontend-chaos` in place of `node src/cli.js`. Copy example files from node_modules/frontend-chaos/skills/frontend-chaos/scenarios into your own directory before editing. The full suite includes an intentional failure. Use demo for the library self-check.

## Workspace architecture

Contributors use pnpm 10.5.2. Users install one package that includes the CLI, SDK, MCP server, browser extension and agent resources. The internal workspaces are private.

| Directory | Responsibility |
| --- | --- |
| [packages/core](packages/core) | Zod schemas for scenarios and sessions, inferred types and suggestions |
| [packages/network](packages/network) | Local origin rules, seeded network decisions and stream simulation |
| [packages/ui](packages/ui) | Browser functions for content stress and layout inspection |
| [packages/playwright](packages/playwright) | Session lifecycle, request scheduling, assertions and public SDK |
| [packages/reporter](packages/reporter) | Evidence, replay, Git diff selection and Playwright export |
| [packages/cli](packages/cli) | Commands, exit codes and skill installation |
| [packages/mcp](packages/mcp) | Stdio tools for interactive sessions and automated runs |
| [apps/playground](apps/playground) | Interactive search demo and local server |
| [apps/docs](apps/docs) | Builds this guide and the development plan as HTML |
| [apps/extension](apps/extension) | Chrome popup and page controls |
| [skills/frontend-chaos](skills/frontend-chaos) | Agent instructions, [references](skills/frontend-chaos/references/authoring.md), [scenarios](skills/frontend-chaos/scenarios) and [examples](skills/frontend-chaos/examples) |
| [tests](tests) | Vitest checks, browser integration tests, fixtures, consumer type checks and repeat benchmark |

In a source checkout, pnpm install runs the build. Run `pnpm build` after changing source files. TypeScript emits JavaScript and declarations into `dist`. The build rewrites internal imports to relative paths and bundles the extension and standalone test runtime. Open `dist/apps/docs/index.html` for the generated guide. The small `src/cli.js` launcher preserves existing MCP registrations.

## Framework examples

The [React example](examples/react/search.jsx) runs in the [Vitest browser suite](tests/integration/workflows.test.js) with and without the stale response guard. To try the same race in an existing project, mount the [Next.js client page](examples/nextjs/page.tsx) at the root of a disposable App Router project or render the [Vue component](examples/vue/Search.vue) at `/`. Start the dev server and run this from the Frontend Chaos checkout, adjusting the port.

```sh
node src/cli.js run skills/frontend-chaos/scenarios/race-fixed.json http://localhost:3000
```

Playwright supplies both search responses. London must remain visible after Paris arrives. The Next.js and Vue files are component examples and require their own framework development server.

## Independent review

Use the [contributor walkthrough](audit/walkthrough.md) to check these instructions from a clean checkout.

## First contribution

Try validating a fixture after building with `node src/cli.js check skills/frontend-chaos/scenarios/race-fixed.json`. Compare its expected selector with race-broken.json. Validation checks the input. Running the browser checks the behavior.

### Five-minute exercise after installation

1. Copy race-fixed.json to a temporary file outside the bundled scenarios. Change only the final expected selector from `#fixed` to `#broken`.
2. Validate both files with `node src/cli.js check FILE`. Both inputs should be valid. Compare them with the [bundled broken case](skills/frontend-chaos/scenarios/race-broken.json) and [passing control](skills/frontend-chaos/scenarios/race-fixed.json).
3. With the playground running, use `node src/cli.js run FILE http://127.0.0.1:4173`. The copy should report Paris and exit 1. The original should report London and exit 0. An exit of 2 means verification could not complete.

Choose a [starter task](.github/starter-issues.md). Good first tasks include improving replay instructions, adding a synthetic broken/fixed fixture pair or writing a small reader for a sanitized result. Open an issue describing the gap before a large change. Keep discussions focused on behavior, treat contributors respectfully and flag harassment to a maintainer privately.

Read the [roadmap](ROADMAP.md), [decision process](GOVERNANCE.md), [maintainer list](MAINTAINERS.md), [security guidance](SECURITY.md) and [release checklist](docs/releases.md). Use the behavior proposal template for public format changes.
