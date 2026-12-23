import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { parse as toml } from "smol-toml";
import { parse as jsonc } from "jsonc-parser";
import { parseScenario } from "frontend-chaos";

function fixture(t, pkg = { dependencies: { next: "15" } }) {
  const cwd = mkdtempSync(join(tmpdir(), "fc setup "));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const at = (p) => join(cwd, p);
  const put = (p, value) => {
    mkdirSync(dirname(at(p)), { recursive: true });
    writeFileSync(at(p), value);
  };
  const read = (p) => readFileSync(at(p), "utf8");
  put("package.json", JSON.stringify(pkg));
  mkdirSync(at("node_modules"));
  symlinkSync(resolve("."), at("node_modules/frontend-chaos"), "junction");
  const run = (...flags) =>
    spawnSync(
      process.execPath,
      [resolve("src/cli.js"), "init", "--skip-browser", ...flags],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, HOME: cwd, USERPROFILE: cwd },
      },
    );
  return { run, put, read, at };
}
test("previews detected clients and framework without writing", (t) => {
  const { run, put, at } = fixture(t);
  put("CLAUDE.md", "");
  put(".cursor/rules/a", "");
  put("AGENTS.md", "");
  const preview = run("--dry-run");
  expect(preview.status, preview.stderr).toBe(0);
  for (const part of [
    "Next.js",
    "localhost:3000",
    "Claude Code",
    "Cursor",
    "Codex",
  ])
    expect(preview.stdout).toContain(part);
  for (const f of [
    ".gitignore",
    "chaos",
    ".mcp.json",
    ".agents",
    ".cursor/mcp.json",
    ".codex",
  ])
    expect(existsSync(at(f))).toBe(false);
});
test("merges config, preserves user edits and creates valid starter plans", (t) => {
  const { run, put, read } = fixture(t, {
    devDependencies: { vite: "6", vue: "3" },
  });
  put(
    ".cursor/mcp.json",
    '{\n// keep this\n"mcpServers":{"other":{"command":"example"},},\n}',
  );
  put(".codex/config.toml", '# keep\n[mcp_servers.other]\ncommand="example"');
  put(".mcp.json", '{"mcpServers":{"other":{"command":"example"}}}');
  put(".gitignore", "build");
  const result = run("--agent=all", "--yes");
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("Vue");
  expect(read(".cursor/mcp.json")).toContain("// keep this");
  for (const servers of [
    jsonc(read(".cursor/mcp.json")).mcpServers,
    JSON.parse(read(".mcp.json")).mcpServers,
    toml(read(".codex/config.toml")).mcp_servers,
  ]) {
    expect(servers.other.command).toBe("example");
    expect(servers["frontend-chaos"].env.CHAOS_ORIGIN).toBe(
      "http://localhost:5173",
    );
  }
  for (const name of ["mobile-layout", "long-labels"])
    expect(
      parseScenario(JSON.parse(read("chaos/" + name + ".json"))).name,
    ).toBe(name);
  put("chaos/mobile-layout.json", "custom");
  put(".claude/skills/chaos/SKILL.md", "custom");
  const again = run("--agent=all", "--yes", "--origin=http://localhost:4200");
  expect(again.status, again.stderr).toBe(0);
  expect(read("chaos/mobile-layout.json")).toBe("custom");
  expect(read(".claude/skills/chaos/SKILL.md")).toBe("custom");
  expect(read(".gitignore")).toBe("build\n.frontend-chaos/\n");
  expect(read(".mcp.json")).toContain("5173");
});
test("rejects invalid configs, non-local origins and linked output directories before writing", (t) => {
  const { run, put, at } = fixture(t);
  put(".mcp.json", "broken");
  expect(run("--agent=claude", "--yes").status).toBe(2);
  expect(run("--origin=https://example.com", "--yes").status).toBe(2);
  symlinkSync(at("node_modules"), at("chaos"), "junction");
  expect(run("--no-mcp", "--yes").status).toBe(2);
  expect(existsSync(at(".gitignore"))).toBe(false);
  expect(existsSync(at(".claude"))).toBe(false);
});
test("supports a custom port and explicit MCP opt-out", (t) => {
  const { run, read, at } = fixture(t);
  const r = run("--agent=codex", "--yes", "--origin=http://127.0.0.1:4567");
  expect(r.status, r.stderr).toBe(0);
  expect(read(".codex/config.toml")).toContain("127.0.0.1:4567");
  expect(run("--agent=cursor", "--no-mcp", "--yes").status).toBe(0);
  expect(existsSync(at(".cursor/mcp.json"))).toBe(false);
});
test("detects the web workspace and writes a reusable config", (t) => {
  const { run, put, read, at } = fixture(t, { private: true });
  put(
    "apps/web/package.json",
    JSON.stringify({
      dependencies: { next: "16" },
      scripts: { dev: "next dev --experimental-https -p 4321" },
    }),
  );
  const flags = ["--agent=cursor", "--start-path=/sign-in"];
  const preview = run(...flags, "--dry-run");
  expect(preview.stdout).toContain("https://localhost:4321");
  expect(existsSync(at("frontend-chaos.config.ts"))).toBe(false);
  const applied = run(...flags, "--yes");
  expect(applied.status, applied.stderr).toBe(0);
  const file = read("frontend-chaos.config.ts");
  expect(file).toContain("apps/web");
  expect(JSON.parse(read("chaos/mobile-layout.json")).path).toBe("/sign-in");
  expect(run("--origin=http://localhost:8000", "--yes").status).toBe(2);
  expect(read("frontend-chaos.config.ts")).toBe(file);
});
test("requires a choice between apps and rejects dynamic config", (t) => {
  const { run, put } = fixture(t, { private: true });
  for (const app of ["site", "docs"])
    put("apps/" + app + "/package.json", '{"dependencies":{"vite":"6"}}');
  expect(run("--dry-run").stderr).toContain("--app=");
  expect(run("--app=apps/site", "--dry-run").stdout).toContain("5173");
  put("frontend-chaos.config.ts", "export default process.exit(0)");
  expect(run("--dry-run").stderr).toContain("static object");
});
test("opt-in Next debug mode creates project settings", (t) => {
  const { run, read } = fixture(t);
  const r = run("--agent=cursor", "--next-debug", "--yes");
  expect(r.status, r.stderr).toBe(0);
  expect(read("frontend-chaos.config.ts")).toContain('"nextDebug": true');
});

test("automatic Cursor setup validates hooks before writing and preserves JSONC neighbors", (t) => {
  const { put, read, run, at } = fixture(t);
  const flags = ["--yes", "--agent=cursor", "--cursor-mode=automatic"];
  put(".cursor/hooks.json", "broken");
  expect(run(...flags).status).toBe(2);
  expect(existsSync(at(".cursor/mcp.json"))).toBe(false);
  put(
    ".cursor/hooks.json",
    '{ "version":1, // keep me\n "hooks": { "afterFileEdit":[{"command":"format"}], }, }',
  );
  const setup = run(...flags);
  expect(setup.status, setup.stderr).toBe(0);
  const text = read(".cursor/hooks.json");
  expect(text).toContain("// keep me");
  expect(jsonc(text).hooks.afterFileEdit[0].command).toBe("format");
  expect(jsonc(text).hooks.stop).toHaveLength(1);
  expect(run(...flags).status).toBe(0);
  expect(read(".cursor/hooks.json")).toBe(text);
});
