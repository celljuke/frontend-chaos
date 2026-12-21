import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("SDK and CLI work with the v3 compatibility root and explicit v4 export", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fc-zod-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const node = (args, dir = cwd) => {
    const result = spawnSync(
      process.execPath,
      ["--import", resolve("tests/fixtures/zod-root-v3.mjs"), ...args],
      { cwd: dir, encoding: "utf8", timeout: 10000 },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  node(
    [
      "--input-type=module",
      "-e",
      `
 import assert from 'node:assert/strict';
 import {z} from 'zod';
 import {parseScenario} from 'frontend-chaos';
 assert.equal(z.json, undefined);
 assert.equal(parseScenario({name:"test",path:"/",expect:{selector:"main",maxIssues:0}}).name,"test");
 await import("./dist/packages/mcp/src/index.js");
 `,
    ],
    process.cwd(),
  );
  writeFileSync(join(cwd, "package.json"), '{"name":"fixture","private":true}');
  const cli = resolve("src/cli.js");
  expect(node([cli, "init", "--agent=cursor", "--dry-run"])).toContain(
    "Cursor",
  );
  expect(JSON.parse(node([cli, "schema"])).properties).toHaveProperty(
    "requests",
  );
  for (const file of ["core/src/index", "playwright/src/index"]) {
    expect(readFileSync("dist/packages/" + file + ".d.ts", "utf8")).not.toMatch(
      /from ["']zod["']/,
    );
  }
});
