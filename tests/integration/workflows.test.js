import { test } from "vitest";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright";
import { runScenario } from "../../dist/packages/playwright/src/index.js";
import { load } from "../../dist/packages/reporter/src/index.js";
import { serve } from "../../dist/apps/playground/server.js";
import { panel } from "../../dist/apps/extension/panel.js";
import { stress, inspect } from "../../dist/packages/ui/src/index.js";
test("React debounce: identical assertion before and after fix", async (t) => {
  const compiled = await build({
    entryPoints: ["examples/react/search.jsx"],
    bundle: true,
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const app = createServer((req, res) => {
    res.setHeader(
      "Content-Type",
      req.url === "/app.js" ? "text/javascript" : "text/html",
    );
    res.end(
      req.url === "/app.js"
        ? compiled.outputFiles[0].contents
        : '<div id="app"></div><script src="/app.js"></script>',
    );
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.onTestFinished(() => app.close());
  const origin = "http://127.0.0.1:" + app.address().port;
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const plan = load("skills/frontend-chaos/scenarios/race-fixed.json");
  plan.expect.selector = "#result";
  plan.steps.find((s) => s.selector === "#fixed").selector = "#result";
  for (const broken of [true, false]) {
    const page = await browser.newPage();
    const r = await runScenario(page, origin, {
      ...plan,
      path: broken ? "/?broken" : "/",
    });
    assert.equal(r.status, broken ? "fail" : "pass", JSON.stringify(r));
    assert.equal(r.actual, broken ? "Paris" : "London");
    await page.close();
  }
});
test("extension queue and UI profiles execute in Chromium", async (t) => {
  const app = await serve();
  t.onTestFinished(app.close);
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const p = await browser.newPage();
  await p.goto(app.origin);
  const queue = (op, id) =>
    p.evaluate(({ op, id }) => window.testPanel(op, "/search", id), { op, id });
  await p.addScriptTag({ content: "window.testPanel = " + panel.toString() });
  await queue("arm");
  await p.click("#run");
  const { expect } = await import("vitest");
  await expect
    .poll(async () => (await queue("list")).ids.sort(), { timeout: 5000 })
    .toEqual([1, 2]);
  assert.deepEqual((await queue("one", 2)).ids, [1]);
  await p.waitForFunction(
    () => document.querySelector("#log").children.length === 1,
    null,
    { timeout: 4000 },
  );
  assert.equal(
    await p.textContent("#fixed"),
    "London",
    await p.innerText("main"),
  );
  await queue("reverse");
  await p.waitForFunction(
    () => document.querySelector("#status").innerText === "Settled",
  );
  assert.equal(await p.innerText("#broken"), "Paris");
  assert.equal((await queue("reset")).active, false);
  for (const mode of [
    "names",
    "numbers",
    "rtl",
    "images",
    "empty",
    "zoom",
    "expand",
    "chaos",
  ]) {
    await p.setContent(
      '<main><h1>99</h1><img src="data:image/png;base64,AA=="></main>',
    );
    assert.equal(await p.locator("main").evaluate(stress, mode), true);
    assert.ok(Array.isArray(await p.locator("main").evaluate(inspect)));
  }
});
