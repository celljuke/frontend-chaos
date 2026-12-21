import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { chromium } from "playwright";
import { serve } from "../demo/server.js";
import { runScenario } from "../src/index.js";
test("real browser fixtures", async (t) => {
  const server = await serve();
  t.after(server.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const file of readdirSync("scenarios")) {
    const input = JSON.parse(readFileSync("scenarios/" + file));
    await t.test(input.name, async () => {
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
  await t.test(
    "missing traffic is inconclusive, never a product failure",
    async () => {
      const plan = JSON.parse(readFileSync("scenarios/pending.json"));
      plan.requests[0].url = "/never";
      plan.timeoutMs = 800;
      const page = await browser.newPage({ serviceWorkers: "block" });
      const result = await runScenario(page, server.origin, plan);
      assert.equal(result.status, "error");
      assert.equal(result.stage, "hold Paris");
      await page.close();
    },
  );
});
