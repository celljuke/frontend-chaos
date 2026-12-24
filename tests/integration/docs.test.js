import { test } from "vitest";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { serve } from "../../dist/apps/playground/server.js";
import { chromium } from "playwright";
import { execute } from "../../dist/packages/reporter/src/index.js";

test("Scenarios in the docs match their documented outcomes", async (t) => {
  const server = await serve();
  t.onTestFinished(server.close);
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const examples = Array.from(
    readFileSync("docs/scenarios.md", "utf8").matchAll(/```json\n([\s\S]*?)\n```/g),
    (m) => JSON.parse(m[1]),
  ).filter((x) => x.expect);
  assert.equal(examples.length, 3);
  for (const plan of examples) {
    const report = await execute(browser, server.origin, plan);
    assert.equal(report.status, "pass", JSON.stringify(report));
  }
});
