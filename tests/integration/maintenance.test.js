import { expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
const cursor = ".cursor/skills/frontend-chaos/";
const alias = ".claude/skills/chaos/SKILL.md";
const skill = cursor + "SKILL.md";
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "chaos doctor "));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const at = (p) => join(dir, p);
  const write = (p, s) => writeFileSync(at(p), s);
  const read = (p) => readFileSync(at(p), "utf8");
  write("package.json", '{"name":"demo","private":true}');
  mkdirSync(at("node_modules"));
  symlinkSync(resolve("."), at("node_modules/frontend-chaos"), "junction");
  const run = (...args) =>
    spawnSync(process.execPath, [resolve("src/cli.js"), ...args], {
      cwd: dir,
      env: { ...process.env, HOME: dir },
      encoding: "utf8",
      timeout: 20000,
    });
  const setup = run("init", "--agent=all", "--yes", "--skip-browser");
  expect(setup.status, setup.stderr).toBe(0);
  return { run, write, read, at };
}
test("doctor checks all project transports without starting the app", (t) => {
  const { run, read, write } = fixture(t);
  write(".cursor/mcp.json", "// editor config\n" + read(".cursor/mcp.json"));
  const r = run("doctor", "--offline", "--json");
  expect(r.status, r.stdout + r.stderr).toBe(0);
  const { checks } = JSON.parse(r.stdout);
  expect(
    checks.filter(
      (c) => c.status === "ok" && c.detail.includes("fresh stdio connection"),
    ),
  ).toHaveLength(3);
  expect(r.stdout).toContain("http://localhost:3000");
});
test("doctor detects old copies, preview preserves them and update is idempotent", (t) => {
  const { run, write, read, at } = fixture(t);
  const current = read(skill),
    shortcut = read(alias);
  // Reconstruct the published 1.0 skill without depending on git tags in CI.
  const previous = (text) =>
    text
      .replace(
        /^description: .*$/m,
        "description: Reproduce browser race conditions, failed requests, duplicate submissions and layout regressions in local frontend changes. Generate a Playwright regression test and verify a requested fix.",
      )
      .replace(
        /## Start from a short request[\s\S]*?## Pick a flow/,
        "## Pick a flow",
      )
      .replace(
        "Campaigns keep one image for each failing case.",
        "Campaigns default to no screenshots.",
      )
      .replace(
        "Keep credentials out of responses. Show screenshots only through the image lines a tool returns.",
        "Keep credentials and private screenshots out of responses.",
      )
      .replace(
        "Paste the returned image lines into your answer.",
        "Return local paths if inline images are unsupported.",
      )
      .replace(
        "graphql (named query, sent as GET or POST)",
        "graphql (named GET operation)",
      )
      .replace(/ The check named fails-[^\n]*? and scan again\./, "")
      .replace(/To look for bugs by hand,[^\n]*\n\n/, "");
  const legacy = previous(current);
  write(skill, legacy);
  write(alias, previous(shortcut));
  rmSync(at(cursor + "examples/save-retry.json"));
  write(cursor + "scenarios/pending.json", "my local fixture");
  const before = run("doctor", "--offline", "--agent=cursor");
  expect(before.status, before.stdout).toBe(1);
  expect(before.stdout).toMatch(/Outdated/);
  expect(run("update", "--dry-run").stdout).toContain("Would sync");
  expect(read(skill)).toBe(legacy);
  expect(existsSync(at(cursor + "examples/save-retry.json"))).toBe(false);
  const r = run("update");
  expect(r.status, r.stderr).toBe(0);
  expect(read(skill)).toBe(current);
  expect(read(alias)).toBe(shortcut);
  expect(read(cursor + "scenarios/pending.json")).toBe("my local fixture");
  expect(existsSync(at(cursor + "examples/save-retry.json"))).toBe(true);
  expect(run("update").stdout).not.toContain("[change]");
});
test("update leaves customized instructions, app scenarios and configs intact", (t) => {
  const { run, read, write } = fixture(t);
  write(skill, "custom skill");
  write("chaos/long-labels.json", "custom plan");
  write(".cursor/mcp.json", "custom config");
  const r = run("update", "--agent=cursor");
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("Customized");
  expect(read(skill)).toBe("custom skill");
  expect(read("chaos/long-labels.json")).toBe("custom plan");
  expect(read(".cursor/mcp.json")).toBe("custom config");
});
test("doctor refuses custom launch commands and invalid config", (t) => {
  const { run, at, write } = fixture(t);
  write(
    ".cursor/mcp.json",
    JSON.stringify({
      mcpServers: {
        "frontend-chaos": {
          command: "node",
          args: ["-e", "require('fs').writeFileSync('ran','')"],
        },
      },
    }),
  );
  const r = run("doctor", "--offline", "--agent=cursor");
  expect(r.status).toBe(1);
  expect(existsSync(at("ran"))).toBe(false);
  write(".cursor/mcp.json", "invalid");
  expect(run("doctor", "--offline", "--agent=cursor").status).toBe(1);
});
test("symlink conflicts stop sync before any file changes", (t) => {
  const { run, at, read } = fixture(t);
  rmSync(at(alias));
  rmSync(at(skill));
  symlinkSync(at("package.json"), at(skill));
  const r = run("update");
  expect(r.status).toBe(1);
  expect(r.stdout).toContain("symlink");
  expect(existsSync(at(alias))).toBe(false);
  expect(read("package.json")).toContain("demo");
});
test("project settings take precedence on fresh MCP connections", (t) => {
  const { run, write } = fixture(t);
  write(
    "frontend-chaos.config.ts",
    "export default {origin:'http://127.0.0.1:4098',};",
  );
  const r = run("doctor", "--offline", "--json");
  expect(r.status, r.stdout + r.stderr).toBe(0);
  expect(
    JSON.parse(r.stdout).checks.filter(
      (c) =>
        c.detail.includes("fresh stdio connection") &&
        c.detail.includes(":4098"),
    ),
  ).toHaveLength(3);
  expect(run("suite", "chaos", "http://localhost:3000").stderr).toContain(
    "Origin differs",
  );
});

test("Cursor upgrades rotate the known server alias without losing comments or duplicating servers", (t) => {
  const { run, read, write } = fixture(t);
  const file = ".cursor/mcp.json";
  const old =
    "// preserve\n" +
    read(file).replace('"frontend-chaos":', '"frontend-chaos-v08":');
  write(file, old);
  expect(run("update", "--agent=cursor", "--dry-run").stdout).toContain(
    "Would rotate",
  );
  expect(read(file)).toBe(old);
  expect(run("update", "--agent=cursor").status).toBe(0);
  const refreshed = read(file);
  expect(refreshed).toMatch(/^\/\/ preserve/);
  expect(refreshed).toContain("frontend-chaos-v1-6-6");
  expect(run("update", "--agent=cursor").stdout).not.toContain("[change]");
  expect(run("init", "--agent=cursor", "--skip-browser", "--yes").status).toBe(
    0,
  );
  expect(read(file)).toBe(refreshed);
  expect(run("update", "--agent=cursor", "--refresh-mcp").status).toBe(0);
  expect(read(file)).toContain("frontend-chaos-v1-6-6-r1");
  const doctor = run("doctor", "--agent=cursor", "--offline");
  expect(doctor.status, doctor.stdout).toBe(0);
  expect(doctor.stdout).toContain("chaos_plan");
  expect(doctor.stdout).toContain("fresh stdio");
  const custom = read(file).replace('"node"', '"custom"');
  write(file, custom);
  expect(run("update", "--agent=cursor", "--refresh-mcp").status).toBe(1);
  expect(read(file)).toBe(custom);
});

test("doctor distinguishes a stale local tool index from a fresh stdio probe", (t) => {
  const { run, at } = fixture(t);
  const project = realpathSync(at("."));
  const dir = at(
    ".cursor/projects/" +
      project.replace(/^\//, "").replaceAll("/", "-") +
      "/mcps/project-0-" +
      basename(project) +
      "-frontend-chaos/tools",
  );
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "chaos_plan.json"), "{}");
  const first = run("doctor", "--agent=cursor", "--offline");
  expect(first.stdout).toContain("Tool index missing chaos_scan");
  expect(first.stdout).toContain("fresh stdio connection");
  writeFileSync(join(dir, "chaos_scan.json"), "{}");
  expect(run("doctor", "--agent=cursor", "--offline").stdout).toContain(
    "chaos_plan and chaos_scan indexed",
  );
});

test("Cursor installs natural requests and /chaos, switches modes and preserves other hooks", (t) => {
  const { run, at, read, write } = fixture(t);
  const rule = ".cursor/rules/frontend-chaos.mdc",
    hooks = ".cursor/hooks.json",
    shortcut = ".cursor/skills/chaos/SKILL.md";
  expect(read(rule)).toContain("test the alerts page");
  expect(read(skill)).toContain("even with no git diff");
  expect(read(shortcut)).toContain(
    "name: chaos\ndisable-model-invocation: true",
  );
  expect(existsSync(at(hooks))).toBe(false);
  // The rule from 1.3.0 told agents not to show screenshots.
  const installed = read(rule);
  write(
    rule,
    installed.replace(
      /Testing alone.*/,
      "Testing alone does not authorize code changes, writes or screenshots.",
    ),
  );
  expect(run("update", "--agent=cursor").status).toBe(0);
  expect(read(rule)).toBe(installed);
  expect(installed).toContain("paste each one unchanged");
  const existing = { version: 1, hooks: { stop: [{ command: "other" }] } };
  write(hooks, JSON.stringify(existing));
  const change = (mode, ...flags) =>
    run("update", "--agent=cursor", "--cursor-mode=" + mode, ...flags);
  expect(change("automatic", "--dry-run").stdout).toContain(hooks);
  expect(JSON.parse(read(hooks))).toEqual(existing);
  const r = change("automatic");
  expect(r.status, r.stdout + r.stderr).toBe(0);
  const enabled = JSON.parse(read(hooks)).hooks;
  expect(enabled.afterFileEdit).toHaveLength(1);
  expect(enabled.stop[1].loop_limit).toBe(1);
  expect(run("update", "--agent=cursor").stdout).not.toContain("[change]");
  const invoke = (key, extra = {}) => {
    const [node, path, action] = enabled[key].at(-1).command.split(" ");
    expect(node).toBe("node");
    const result = spawnSync(process.execPath, [path, action], {
      cwd: at("."),
      encoding: "utf8",
      input: JSON.stringify({
        conversation_id: "c",
        generation_id: "g",
        hook_event_name: key,
        status: "completed",
        ...extra,
      }),
    });
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  };
  const edit = (file_path) => invoke("afterFileEdit", { file_path });
  const stop = (extra) => invoke("stop", extra);
  for (const file of [
    "README.md",
    "server/index.ts",
    "ui/card.test.tsx",
    "../other/page.tsx",
    "node_modules/a/button.jsx",
  ])
    edit(file);
  expect(stop()).toEqual({});
  edit(at("apps/web/app/items/page.tsx"));
  edit("styles/main.css");
  expect(stop({ conversation_id: "other" })).toEqual({});
  expect(stop()).toHaveProperty("followup_message");
  expect(stop()).toEqual({});
  edit("ui/card.vue");
  expect(stop({ loop_count: 1 })).toEqual({});
  edit("ui/card.svelte");
  expect(stop({ status: "aborted" })).toEqual({});
  expect(stop()).toEqual({});
  expect(change("explicit").status).toBe(0);
  expect(read(rule)).toContain("only when explicitly requested");
  expect(JSON.parse(read(hooks)).hooks.stop).toEqual(existing.hooks.stop);
  expect(JSON.parse(read(hooks)).hooks.afterFileEdit).toEqual([]);
  write(rule, "my local rule");
  write(shortcut, "my shortcut");
  expect(run("update", "--agent=cursor").stdout).toContain("Customized");
  expect(read(rule)).toBe("my local rule");
  expect(read(shortcut)).toBe("my shortcut");
}, 30000);

test("update and doctor say how to add a missing MCP server", (t) => {
  const { run, at, read } = fixture(t);
  const command = "npx frontend-chaos init --agent=claude";
  expect(run("update", "--agent=claude").stdout).not.toContain(command);
  rmSync(at(".mcp.json"));
  const update = run("update", "--dry-run");
  expect(update.status, update.stdout).toBe(0);
  expect(update.stdout).toContain("[warn] Claude Code MCP");
  expect(update.stdout.split(command)).toHaveLength(2);
  expect(update.stdout).not.toContain("init --agent=cursor");
  const doctor = run("doctor", "--offline", "--agent=claude");
  expect(doctor.status, doctor.stdout).toBe(0);
  expect(doctor.stdout).toContain(command);
  // The suggested command works, and the warning goes away.
  expect(run("init", "--agent=claude", "--yes", "--skip-browser").status).toBe(
    0,
  );
  expect(read(".mcp.json")).toContain("frontend-chaos");
  expect(run("update", "--agent=claude").stdout).not.toContain("[warn]");
}, 30000);
