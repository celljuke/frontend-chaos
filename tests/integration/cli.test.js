import { test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const cli = resolve("src/cli.js");
const input = resolve("skills/frontend-chaos/scenarios/race-fixed.json");
test("agent setup and export never overwrite existing files", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fc-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const call = (...args) =>
    spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  for (const agent of ["agents", "cursor", "claude"]) {
    assert.equal(call("init", agent).status, 0);
    assert.ok(
      existsSync(join(cwd, "." + agent, "skills/frontend-chaos/SKILL.md")),
    );
    assert.equal(call("init", agent).status, 2);
  }
  assert.equal(call("check", input).status, 0);
  const out = join(cwd, "race.spec.mjs");
  assert.equal(call("export", input, out).status, 0);
  assert.match(readFileSync(out, "utf8"), /London/);
  assert.equal(call("export", input, out).status, 2);
});
