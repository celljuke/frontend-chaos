# Setup

## What the wizard does

Run `npx frontend-chaos init` in a trusted frontend project with a package.json and Node 22.13 or newer. Review the proposed changes and type **y**. The wizard detects your framework and editor markers, adds a pinned development dependency with npm or pnpm, installs Playwright Chromium, copies agent skills and configures project MCP servers. It also adds `.frontend-chaos/` to .gitignore. It leaves your application code alone.

Start your development server, then run the command printed by the wizard. For a typical Next.js app this is

```sh
npx frontend-chaos scan /
```

For an editable suite, run `npx frontend-chaos suite chaos http://localhost:3000`. The two starter checks open `/` at 375px and expand text at desktop width. Review reported overflow or clipping before treating it as a bug. Adapt the path and selectors once your app is ready. To see a repeatable network race without starting your own server, run `npx frontend-chaos demo`.

## Setup options

| Command | Purpose |
| --- | --- |
| `npx frontend-chaos init --dry-run` | Preview without writing project files |
| `npx frontend-chaos init --agent=claude,cursor --origin=http://localhost:8080` | Select specific tools and a loopback origin |
| `npx frontend-chaos init --agent=all --yes` | Set up all three clients without a confirmation prompt |
| `npx frontend-chaos init --skip-browser` | Manage the Playwright browser download separately |
| `npx frontend-chaos init --no-mcp` | Skip MCP configuration |
| `npx frontend-chaos init claude` | Copy only the Claude Code skills, preserving the legacy command |

The wizard uses project markers and home-directory folder names. If none match, it selects the shared `.agents/skills` layout and Codex. Override that guess with `--agent=claude`, `--agent=cursor` or `--agent=codex`. The default port is 3000 for Next.js and Nuxt, 5173 for Vite and SvelteKit, 4200 for Angular and 3000 otherwise. Check the actual dev server address.

| Client | Project skill | Project MCP file |
| --- | --- | --- |
| Claude Code | `.claude/skills/frontend-chaos` and `.claude/skills/chaos` | `.mcp.json` |
| Cursor | `.cursor/skills/frontend-chaos` and `.cursor/skills/chaos` | `.cursor/mcp.json` |
| Codex | `.agents/skills/frontend-chaos` | `.codex/config.toml` |

Restart the editor, trust the project if appropriate and approve the server when prompted. Launch from the project root so the relative CLI path resolves. Setup preserves existing skills, starter files and named MCP entries. When there is no project config, edit the server's `CHAOS_ORIGIN` in the file above. Review the changes before committing. Keep private configuration out of Git.

Run setup at the workspace root when using --app. For Yarn, Bun or a workspace with custom hoisting, first add frontend-chaos as a dev dependency with your package manager and ensure `node_modules/frontend-chaos` exists locally. If Chromium installation fails, retry with `npx playwright@1.58.2 install chromium` and rerun init. Linux may also need Playwright system dependencies.

## Local projects and HTTPS

Run setup at the repository root. It looks for a frontend in `apps/web`, the root package, then other `apps/*` or `packages/*` directories. Use `--app=apps/site` to choose explicitly. The dev script can supply a port and HTTPS flag. The wizard never runs that script.

For a development hostname already mapped to loopback, preview the setup below. Substitute your actual origin, public CA file and a route that loads directly. Remove `--dry-run` to apply.

```sh
npx frontend-chaos init --agent=cursor --app=apps/web --dry-run \
  --origin=https://app.example.test:3000 --ca=certs/dev-ca.crt --start-path=/sign-in
```

Next.js apps, nested apps, explicit origins, a CA, a saved session or a start path trigger config creation. Use `--write-config` for a simple localhost app. You can also create `frontend-chaos.config.ts` manually alongside the root package.json.

```ts
export default {
  app: "apps/web",
  origin: "https://app.example.test:3000",
  caFile: "certs/dev-ca.crt",
  startPath: "/sign-in",
  // nextDebug: true,
  // allowOrigins: ["https://api.example.test:8000"],
  // screenshots: "off",
  // pageText: "off",
  // realSaves: "https://app.example.test:3000",
  // storageState: ".frontend-chaos/auth.json",
};
```

Use one static object literal. Comments and trailing commas work. Imports, expressions and environment lookups are unsupported. Edit an existing file directly. The wizard preserves existing scenarios. Change their `path` separately because `startPath` only affects newly generated starters.

```sh
npx frontend-chaos doctor --offline
npx frontend-chaos suite chaos
npx frontend-chaos run chaos/mobile-layout.json
```

**Next.js development builds.** If the server returns HTML but React leaves placeholders on screen, Next.js 16.4 may be waiting for its React debug stream. Set `nextDebug: true` in the project config, or add `--next-debug` on first setup. Restart MCP and verify a control that appears only after hydration. Setup and project loading detect a Next.js dependency and enable it automatically. Use `--no-next-debug` on first setup or `nextDebug: false` in config to opt out. It receives matching React debug frames from the local `/_next/hmr` endpoint using the same loopback and certificate checks. Browser cookies and client messages are omitted. Application sockets and live reload stay blocked. Use it only with trusted development servers.

Launch CLI and MCP from this directory. Restart the editor after config changes and check `chaos_catalog`. The project origin takes precedence over MCP's `CHAOS_ORIGIN`. An explicit CLI origin must match. Doctor checks configuration and name resolution. Run a scenario to check the live app and TLS handshake.

- Every resolved address must be loopback. Project requests use a verified address and preserve the hostname for TLS. Supply a public PEM CA certificate for a private issuer. Certificate verification stays enabled. Files must be inside the project.
- Use a disposable test account. Save Playwright state locally with `await context.storageState({ path: ".frontend-chaos/auth.json" })` after signing in. Keep this directory ignored in Git. Enable the commented setting above or pass `--storage-state=.frontend-chaos/auth.json` on first setup. Review the config before starting MCP. Never share the state file with an agent.
- Only active cookies for the matching hostname and storage for the exact origin are loaded. Cookies are host scoped across ports. Start each run at a direct route with synthetic data. Traces are disabled with saved state. Screenshots and assertion text may still reveal page data.
- Project forwarding buffers same-origin reads. These are GET, HEAD, GraphQL queries sent as POST and the paths in `postReads`. Redirects, live sockets and writes to the server are blocked. Use mocks for writes and synthetic streams for streaming tests. For a login redirect, choose the sign-in page or provide a valid test session.
- For SDK use, import `readProject` and `createLocalPage` from `frontend-chaos/project`, pass the config to `await createLocalPage(browser, config)`, then use `runScenario(page, config.origin, plan)` and close the page. Exported tests do not embed credentials or certificate settings. Ordinary SDK pages, standalone exports and the extension retain their existing localhost restrictions.

## Check and update an existing setup

**Cursor upgrades.** Run `npx frontend-chaos update --agent=cursor --dry-run` to preview the change. Remove `--dry-run` to sync skills and rotate a recognized local server key, including legacy aliases such as `frontend-chaos-v08`. Approve the new entry in Cursor and verify `chaos_plan` and `chaos_scan` in a fresh agent chat. Repeating the update keeps the same key. If discovery is stale, run `npx frontend-chaos update --agent=cursor --refresh-mcp` to force a new identifier. Custom commands, disabled entries and ambiguous registrations require manual review. Update preserves the launch arguments, environment and comments.

Doctor checks a fresh stdio connection and looks for the two tool descriptors in the standard local Cursor project index. That index can be missing or stale. Only the editor can confirm what its live chat sees.

From the directory containing your app's package.json, run

```sh
npx frontend-chaos doctor
npx frontend-chaos update --dry-run
npx frontend-chaos update
npx frontend-chaos doctor
```

**Upgrading from 0.4.1 or earlier?** Those versions predate both commands. For npm or pnpm projects with a local dev dependency, run `npx frontend-chaos@latest update --latest` once. Alternatively, upgrade with your own package manager, then run `npx frontend-chaos update`. Restart the editor after changes.

### What doctor checks

- Compares the running CLI and local package versions. Checks npm for a newer release and looks for the Playwright Chromium executable. Browser presence alone does not verify launch or system dependencies.
- Compares installed instructions, references, examples and scenarios with the bundled files. Checks the separate `/chaos` shortcut for Claude Code and Cursor.
- Reads project MCP configurations for Claude Code, Cursor and Codex. For the standard local Node command, starts a temporary stdio server and verifies its identity, version, tools and catalog origin. Custom launch commands are never run. The probe uses the configured loopback origin and does not forward arbitrary configuration environment variables.
- A successful probe describes a new server process. Check your editor's active tool list after restarting. Doctor does not connect to the editor or your app, or run scenarios.

### Command options

| Command | Behavior |
| --- | --- |
| `npx frontend-chaos doctor --agent=cursor` | Check only the Cursor setup, including missing files |
| `npx frontend-chaos doctor --offline --json` | Skip npm lookup and emit structured results for CI |
| `npx frontend-chaos update --dry-run` | Preview skill and Cursor registration changes without writing files |
| `npx frontend-chaos update --agent=claude,codex` | Sync selected clients, creating missing skill directories |
| `npx frontend-chaos update --latest` | Upgrade the local npm or pnpm dev dependency and lockfile if a newer public version is available, then sync skills |

Plain `update` works offline with the installed version. It refreshes known unmodified copies, restores missing bundled files and leaves customized files alone. A customized SKILL.md protects the whole skill directory. Review warnings manually. No files are deleted. For Cursor, update rotates the generated project server identifier to the installed version. Claude Code and Codex MCP configurations, app scenarios under `chaos/`, saved runs and standalone exports stay untouched. To update an exported test, regenerate it under a new filename and verify the assertion. Reload unpacked extensions separately.

Use `--latest --dry-run` to preview a dependency upgrade. If the new package is not installed yet, the preview describes the upgrade only. For Yarn, Bun or custom workspace layouts, update the package separately first. Use these commands in trusted projects.

If a project has the skill but no MCP server, `update` and `doctor` print the `init` command that adds it. Doctor exits 1 on setup failures, including missing or outdated files, invalid configuration or a failed handshake. Warnings such as manual customizations, optional MCP setup and unavailable version information do not fail the check. Invalid arguments and command execution failures exit 2.

## If the CLI exits with `z.json is not a function`

Some workspaces expose the Zod 3 API at the package root while retaining Zod 4 under `zod/v4`. Frontend Chaos 0.5.1 uses the explicit v4 entry point. Upgrade the dependency directly if the old CLI cannot start. Use `pnpm add -Dw frontend-chaos@latest` at a pnpm workspace root, or `npm install -D frontend-chaos@latest` in an npm project. Keep the app’s existing Zod settings. Verify with `npx frontend-chaos init --agent=cursor --dry-run`.
