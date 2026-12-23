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
