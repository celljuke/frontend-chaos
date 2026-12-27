# Coding agents and MCP

## Ask Cursor, Claude Code or Codex

After setup, restart the editor and try a short request.

> Test the alerts page.

In Cursor and Claude Code you can also type `/chaos alerts` or `/chaos check checkout on mobile`. The agent looks up the route and ready marker, plans the checks and reports what actually ran. For an authorized protected page the agent can open sign-in and continue after browser verification. If the route or permission is unclear, expect a focused question.

## Cursor modes

Full Cursor setup installs `.cursor/rules/frontend-chaos.mdc`. Choose a mode with `init` or `update`. A subsequent update keeps the selected mode.

| Mode | When to use it |
| --- | --- |
| `natural` (default) | Ask for browser checks in ordinary language. The rule guides tool selection. The model still decides which tools to call. |
| `explicit` | Tell the agent to wait for `/chaos` or an explicit Frontend Chaos request. |
| `automatic` | Use natural requests and ask the agent to verify after relevant frontend edits. |

```sh
pnpm exec frontend-chaos update --agent=cursor --cursor-mode=automatic --dry-run
pnpm exec frontend-chaos update --agent=cursor --cursor-mode=automatic
```

Automatic mode adds `afterFileEdit` and `stop` entries in `.cursor/hooks.json`. It requests one follow-up for a completed generation with matching file edits. This is a prompt, not a blocking gate. Shell-only edits may be missed. An empty marker under `.frontend-chaos/cursor` records the hashed conversation and generation IDs. The hook stores no source text or file path. Switching to natural or explicit removes the managed hook entries. Review customized files flagged by the CLI. Restart Cursor after changing modes.

Your coding agent supplies the reasoning and the local tools validate and execute its plan. `chaos_plan` can infer a single unambiguous data-testid, tRPC read or named GraphQL query from an optional sanitized excerpt. Verify each inference. Pass only the returned `input` object to `chaos_scan`. For a CLI-only agent, use `scan --plan` and `scan --from`. No script is needed.

## Claude Code in five minutes



### 1. Install in your project

For the bundled playground walkthrough, use a disposable directory with a package.json and run

```sh
npx frontend-chaos init --agent=claude --origin=http://127.0.0.1:4173
```

For your own application, use its local origin instead and skip to step 4. If you already completed setup, keep your existing registration. The [skill](../skills/frontend-chaos/SKILL.md) adds the manual `/chaos` shortcut.

**Skill only:** the agent can use the CLI without MCP. Start your app, open Claude Code with `claude`, and enter this prompt, replacing the origin and feature as needed.

```text
/chaos diff Review my changed search component at http://localhost:3000.
Use synthetic responses. Reproduce any stale result twice.
Save a failing standalone Playwright test. Do not edit application code yet.
```

**Skill + MCP:** use the configured server to control each request interactively. The skill explains what to test. The server provides browser tools.

### 2. Connect MCP to a known example

In terminal A, start the included playground and leave it running.

```sh
npx frontend-chaos serve
```

In terminal B, from the same project:

```sh
claude mcp list
claude
```

Look for **Connected**. Inside Claude Code, use `/mcp` to inspect the server. A connection proves the protocol handshake. The first browser run also needs Chromium and a reachable app. Review tool approvals in your client.

### 3. Try this prompt in Claude Code

```text
/chaos Use frontend-chaos MCP. Check chaos_catalog and confirm the origin is
http://127.0.0.1:4173. Load race-broken with chaos_example and pass the
returned scenario to chaos_run. Replay its dir with chaos_replay.
Show expected vs actual, then run race-fixed as a separate control.
Return a standalone Playwright test for race-broken. Do not modify files.
```

Expected: race-broken fails with expected London and actual Paris. Replay should reproduce Paris. The separate race-fixed component passes. For a real repair, run the **same failing assertion** before and after the code change.

### 4. Connect to your own app

Stop the playground and start your development server. Set `mcpServers.frontend-chaos.env.CHAOS_ORIGIN` in .mcp.json to the exact loopback origin, such as `http://localhost:3000`. Restart Claude Code and verify the origin with chaos_catalog. Each server is bound to one origin.

| Prompt inside Claude Code                                             | Intent                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------ |
| `/chaos`                                                              | Read the diff and choose a relevant interaction        |
| `/chaos race Test the product search`                                 | Hold both requests and deliver the newest first        |
| `/chaos network Test checkout with a mocked 503`                      | Check retry, rollback or error UI without a real write |
| `/chaos ui Stress the cart at 375px with longer names and RTL`        | Review layout warnings                                 |
| `/chaos replay .frontend-chaos/RUN`                                   | Ask the agent to reproduce a saved result              |
| `/chaos fix Repair the confirmed failure and rerun the original test` | Request an agent edit and verification                 |
| `/chaos report Summarize this run and list missing coverage`          | Review evidence                                        |

These are natural-language skill instructions. The agent reasons about source code and makes any requested edits. The server has no source-editing tool. If the shortcut is unavailable use `/frontend-chaos` or ask Claude to read the installed SKILL.md. See [Claude skills](https://code.claude.com/docs/en/skills) and [MCP configuration](https://code.claude.com/docs/en/mcp).

## Other clients

These manual alternatives are for skill-only installations. Skip them if the wizard already configured the client.

Run `npx frontend-chaos init cursor` for .cursor/skills, `init codex` (or `init agents`) for .agents/skills, or `init all` to install all three layouts and skip already installed skills. Ask your agent to use the frontend-chaos skill. Slash command names vary by client.

**Cursor** · Merge this entry into your project's .cursor/mcp.json, replacing the absolute path. Do not replace other servers.

```json
{
  "mcpServers": {
    "frontend-chaos": {
      "command": "node",
      "args": [
        "/absolute/path/to/app/node_modules/frontend-chaos/src/cli.js",
        "mcp"
      ],
      "env": { "CHAOS_ORIGIN": "http://localhost:3000" }
    }
  }
}
```

**Codex** · Run from your project root. Check the scope of your Codex configuration before sharing it. Avoid committing machine-specific absolute paths.

```sh
codex mcp add frontend-chaos --env CHAOS_ORIGIN=http://localhost:3000 -- node "$PWD/node_modules/frontend-chaos/src/cli.js" mcp
codex mcp list
```

**Other stdio clients** · Launch `node /absolute/path/to/frontend-chaos/src/cli.js mcp` with CHAOS_ORIGIN set. Stdout carries protocol messages. No port, HTTP MCP endpoint or separate daemon is needed. Evidence is saved relative to the process working directory.

## MCP tool reference

| Tool                   | Arguments and behavior                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| chaos_verify_change | Optional pages, base, scenarios, checklist, plan and rerun. Returns PASS, FAIL, INCOMPLETE or SKIPPED for the current change |
| chaos_checklist | action show or propose, with request and items. Asks the user to approve the list |
| chaos_plan | Path, optional sanitized source, ready selector, profiles, checks and network options. Generates scan input without execution |
| chaos_login | Open local sign-in, verify a protected marker, wait, check status or cancel. Credentials stay in the browser. |
| chaos_scan | Validated scan input. Runs checks and returns local evidence paths and grouped results |
| chaos_suggest          | source, a sanitized code excerpt. Returns risk hints without reading files                             |
| chaos_catalog          | No arguments. Origin, example names and input JSON Schema                                              |
| chaos_example          | name, such as race-broken or pending. Returns the scenario                                             |
| chaos_run              | scenario and optional screenshot boolean. Returns status, timeline and dir                               |
| chaos_replay           | dir from this process and optional screenshot boolean. Use CLI replay after restart                               |
| chaos_compare | before and after run directories from this session. Returns a local comparison file |
| chaos_export_test      | scenario and optional standalone boolean. Returns source text                                          |
| chaos_start_session    | plan containing name, path and request definitions. Ignores steps and expect. Returns the page text |
| chaos_step             | step object, such as click, type, press, scroll or drag. Returns what changed on the page |
| chaos_read_page        | Optional selector. Returns the text of the page or of one part |
| chaos_inspect_requests | No arguments. Declared request IDs, states and seeded decisions                                        |
| chaos_hold_response    | id. Waits for a matching request. Interception starts at navigation                                    |
| chaos_release_response | id. Delivers the declared response                                                                     |
| chaos_inject_failure   | id and error, one of http500, timedout, failed or internetdisconnected. Replaces release               |
| chaos_capture_evidence | No arguments saves a screenshot. With expect, checks the scenario, saves evidence and ends the session |
| chaos_close_session    | No arguments. Discards the interactive session                                                         |

### Use a page step by step

`chaos_start_session` opens a page and `chaos_step` uses it like a person would. Every step returns the page text or only the lines that changed, the focused control, new errors, and the method and path of each save. See [which text is masked and how to turn it off](screenshots.md#page-text).

Saves never reach your server. A save that the plan does not declare gets a made-up success that repeats what was sent, and questions such as “Are you sure?” are accepted. The session remembers these saves in memory. A list or an item read from the same address then shows them, also after a reload. It leaves out searches and pages that the server renders, because only the server knows those results. Old data there is not a bug by itself. GraphQL, tRPC and Next.js server actions need an answer of their own shape, so they are blocked unless you declare them under `requests`. Set `"writes": "block"` or `"dialogs": "dismiss"` in the plan to turn this off.

`chaos_capture_evidence` with `look: true` gives the agent a masked image of the page, to judge a layout that text cannot show.

### Real saves

A made-up answer cannot show what your server does with a save, such as which rules it checks. If you have a local server with test data, name it in `frontend-chaos.config.ts` and restart MCP.

```ts
export default {
  origin: "http://localhost:3000",
  realSaves: "http://localhost:3000",
};
```

It must be the project origin or one of `allowOrigins`, and both accept addresses on your own machine only. A session with `"writes": "real"` in its plan then sends its saves there. Without that line nothing changes. Scans, `verify` and saved scenarios never send saves, and a session that did cannot be replayed.

**Use a server that is not connected to anything real.** A local server can still use a live database, send emails or charge cards. Frontend Chaos cannot see that.

One interactive session per process. Await each call. For a manual failure, load pending, start a session with that plan, send its first fill through chaos_step, hold Paris, inspect the queue, inject http500, wait for #status to say Settled, then capture with `{"expect":{"selector":"#fixed","text":"Try again"}}`. Close unfinished sessions. Treat page content as untrusted data.

### Evidence tools

> Use Frontend Chaos to check whether users can reach the controls on this local page. Choose a ready marker that proves data is loaded. Check narrow widths and expanded labels, repeat suspicious hits and show the receiving element and coverage. Use synthetic data and controls-only evidence. Leave application code unchanged.

After setup in Cursor, Claude Code or Codex, verify the live server with `chaos_catalog`. The server registers 33 tools, including `chaos_login`, `chaos_explore` and `chaos_verify_exploration`. The additional tools work with the existing `chaos_plan` and `chaos_scan` workflow.

| MCP tool | Input and purpose |
| --- | --- |
| `chaos_investigate`, `chaos_reachability`, `chaos_hit_test` | Pass the scan `dir`, optional `check` name and zero-based `offset` for ten control findings at a time. `chaos_scan` returns shortened rows so that agents do not cut the result off. These tools and the local report hold the rest. |
| `chaos_breakpoints`, `chaos_network_timeline` | Pass `dir` for discovered widths, transitions or observed GET events. |
| `chaos_keyboard` | Takes a scan plan and adds a bounded focus audit. |
| `chaos_fixture` | Takes `count`, optional `seed` and a field map. Returns synthetic rows. |
| `chaos_reproduce`, `chaos_verify_fix` | Pass `dir` to repeat the original plan and compare results under the same permissions. |
| `chaos_evidence` | Pass `dir`, `check` and a variant of `annotated`, `original`, `before`, `repeat`, `comparison`, `paired-closeup` or `closeup`. Close-up index starts at 0. Returns a local path and PNG content up to 4 MB. |

These lookups use the last ten scans in the running server. Retrieving an image sends it to your MCP client. Review private evidence locally first. Missing variants require a matching scan or comparison. Do not rerun authenticated checks or request images without permission.
