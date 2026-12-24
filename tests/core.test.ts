import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  localOrigin,
  parseScenario,
} from "../dist/packages/playwright/src/index.js";
const plan = JSON.parse(
  readFileSync("skills/frontend-chaos/scenarios/race-fixed.json", "utf8"),
);
test("only loopback origins", () => {
  for (const url of [
    "https://example.com",
    "http://localhost.example.com",
    "file:///tmp",
    "http://127.0.0.1:3000/path",
    "http://localhost@evil.org",
  ])
    assert.throws(() => localOrigin(url));
  assert.equal(localOrigin("http://localhost:3000/"), "http://localhost:3000");
});
test("requires unique requests and explicit barriers", () => {
  assert.equal(parseScenario(plan).requests.length, 2);
  for (const patch of [
    { requests: [plan.requests[0], plan.requests[0]] },
    { steps: plan.steps.slice(2) },
    { steps: plan.steps.slice(0, 4) },
    { path: "//example.org" },
    { unexpected: true },
  ])
    assert.throws(() => parseScenario({ ...plan, ...patch }));
});
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
test("diff maps edited and untracked files including spaces", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fc-git-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q");
  writeFileSync(
    join(cwd, "sample.json"),
    JSON.stringify({ ...plan, files: ["search view.ts"] }),
  );
  git("add", "sample.json");
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "fixture",
  );
  for (const f of ["search view.ts", "other.ts"])
    writeFileSync(join(cwd, f), "");
  const found = JSON.parse(
    execFileSync(process.execPath, [resolve("src/cli.js"), "diff", "."], {
      cwd,
      encoding: "utf8",
    }),
  );
  assert.deepEqual(found.selected, ["sample.json"]);
  assert.deepEqual(found.unmapped, ["other.ts"]);
});
import { suggest } from "../dist/packages/core/src/suggest.js";
test("suggestions prioritize useful patterns without claiming coverage", () => {
  assert.deepEqual(suggest("useMutation({onMutate(){}})"), [
    "duplicate-write",
    "rollback",
    "http-500",
  ]);
  assert.ok(
    suggest("const reader = data.getReader()").includes("interrupted-stream"),
  );
  assert.deepEqual(suggest("export const answer = 42"), []);
});

test("skill examples match the runnable plans in the docs", () => {
  const plans = Array.from(
    readFileSync("docs/scenarios.md", "utf8").matchAll(/```json\n([\s\S]*?)\n```/g),
    (m) => JSON.parse(m[1]),
  ).filter((x) => x.expect);
  assert.equal(plans.length, 3);
  for (const plan of plans) {
    const path = join("skills/frontend-chaos/examples", plan.name + ".json");
    assert.deepEqual(
      parseScenario(JSON.parse(readFileSync(path, "utf8"))),
      parseScenario(plan),
    );
  }
});
