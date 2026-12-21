import { describe, beforeAll, afterAll, test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { chromium } from "playwright";
import { serve } from "../../dist/apps/playground/server.js";
import { runScenario } from "../../dist/packages/playwright/src/index.js";
describe("real browser fixtures", () => {
  let server, browser;
  beforeAll(async () => {
    server = await serve();
    browser = await chromium.launch();
  });
  afterAll(async () => {
    server?.close();
    await browser?.close();
  });
  for (const file of readdirSync("skills/frontend-chaos/scenarios")) {
    const input = JSON.parse(
      readFileSync("skills/frontend-chaos/scenarios/" + file),
    );
    test(input.name, async () => {
      const page = await browser.newPage({ serviceWorkers: "block" });
      try {
        const result = await runScenario(page, server.origin, input);
        assert.equal(
          result.status,
          input.name === "race-broken" ? "fail" : "pass",
          JSON.stringify(result),
        );
        if (result.status === "fail") assert.equal(result.actual, "Paris");
      } finally {
        await page.close();
      }
    });
  }
  test("missing traffic is inconclusive, never a product failure", async () => {
    const plan = JSON.parse(
      readFileSync("skills/frontend-chaos/scenarios/pending.json"),
    );
    plan.requests[0].url = "/never";
    plan.timeoutMs = 800;
    const page = await browser.newPage({ serviceWorkers: "block" });
    const result = await runScenario(page, server.origin, plan);
    assert.equal(result.status, "error");
    assert.equal(result.stage, "hold Paris");
    await page.close();
  });
});
