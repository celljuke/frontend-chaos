import { chromium } from "playwright";
import { serve } from "../../dist/apps/playground/server.js";
import { load } from "../../dist/packages/reporter/src/index.js";
import { runScenario } from "../../dist/packages/playwright/src/index.js";
import assert from "node:assert/strict";
const browser = await chromium.launch();
const server = await serve();
try {
  for (const name of ["race-broken", "race-fixed"]) {
    const times = [],
      plan = load("skills/frontend-chaos/scenarios/" + name + ".json");
    for (let i = 0; i < 50; i++) {
      const page = await browser.newPage({ serviceWorkers: "block" });
      const start = performance.now();
      const r = await runScenario(page, server.origin, plan);
      times.push(Math.round(performance.now() - start));
      await page.close();
      assert.equal(
        r.status,
        name === "race-broken" ? "fail" : "pass",
        JSON.stringify(r),
      );
      assert.equal(r.actual, name === "race-broken" ? "Paris" : "London");
    }
    times.sort((a, b) => a - b);
    console.log(
      name,
      "50/50 expected outcomes, p50",
      times[24],
      "ms, p95",
      times[47],
      "ms",
    );
  }
} finally {
  server.close();
  await browser.close();
}
