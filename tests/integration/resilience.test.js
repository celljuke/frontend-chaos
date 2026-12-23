import { test, expect } from "vitest";
import { triage } from "../../dist/packages/reporter/src/triage.js";
import { chromium } from "playwright";
import { measureControls } from "../../dist/packages/playwright/src/index.js";
import { privateElements } from "../../dist/packages/reporter/src/privacy.js";
test("summary distinguishes repeat variation from retained controls", () => {
  const { summary } = triage([
    {
      name: "mobile",
      status: "review",
      geometry: { suppressed: { "interception cleared after centering": 2 } },
      reproduction: {
        attempts: 2,
        matches: 1,
        differences: ["layout"],
        result: "intermittent",
        controlMatches: [2],
      },
    },
  ]);
  expect(summary.variations[0]).toContain("layout · control findings retained");
  expect(summary.suppressed["interception cleared after centering"]).toBe(2);
});
test("only decorative edge wrappers are discounted and sensitive images are masked", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(
    '<header><img></header><div style="position:relative"><input type="search" style="width:200px;height:32px"><span style="position:absolute;left:4px;top:6px;width:16px;height:16px"><svg aria-hidden="true" width="10" height="10" style="pointer-events:none"></svg></span></div><img data-slot="avatar"><img>',
  );
  expect(await page.locator(privateElements).count()).toBe(3);
  expect(
    (await page.evaluate(measureControls)).suppressed[
      "decorative input edge candidate"
    ],
  ).toBe(1);
  await page
    .locator("span")
    .evaluate((el) => el.setAttribute("role", "button"));
  expect(
    (await page.evaluate(measureControls)).problems.some(
      (p) => p.kind === "partially-covered",
    ),
  ).toBe(true);
});

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { campaign } from "../../dist/packages/reporter/src/index.js";
test("fault matrix reproduces, rejects weaker assertions, and verifies the repair", async (t) => {
  let repaired = false;
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<main>pending</main><footer>waiting</footer><script>
 async function load(){const r=await fetch("/fixture");if(!r.ok)return load();return r.json()}
 load().then(v=>document.querySelector("main").textContent=v.title || "${repaired ? "fallback" : "broken"}").catch(()=>document.querySelector("main").textContent="fallback").finally(()=>document.querySelector("footer").textContent="done")
 </script>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.onTestFinished(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const matrix = {
    scenario: {
      name: "test",
      path: "/",
      requests: [
        {
          id: "get",
          url: "/fixture",
          response: { kind: "json", body: { title: "fallback" } },
        },
      ],
      steps: [
        { op: "hold", id: "get" },
        { op: "release", id: "get" },
        { op: "wait", selector: "footer", text: "done" },
      ],
      expect: { selector: "main", text: "fallback" },
    },
    mutations: [{ id: "get", kind: "remove", path: ["title"] }],
    faults: [
      { id: "get", kind: "retry", status: 503, failures: 2 },
      { id: "get", kind: "invalid-json" },
    ],
  };
  const before = await campaign(browser, origin, matrix);
  expect(before.results.map((r) => r.status)).toEqual([
    "pass",
    "pass",
    "pass",
    "fail",
  ]);
  expect(readFileSync(before.results[3].regression, "utf8")).toContain(
    "@playwright/test",
  );
  const weaker = structuredClone(matrix);
  weaker.scenario.expect.text = "broken";
  await expect(
    campaign(browser, origin, weaker, { baseline: before.dir }),
  ).rejects.toThrow(/Baseline/);
  repaired = true;
  const after = await campaign(browser, origin, matrix, {
    baseline: before.dir,
  });
  expect(after).toMatchObject({ status: "pass", verified: true, fixed: 1 });
  expect(readFileSync(after.results[3].comparison, "utf8")).toContain("Before");
  expect(readFileSync(after.results[3].regression, "utf8")).toBe(
    readFileSync(before.results[3].regression, "utf8"),
  );
});
