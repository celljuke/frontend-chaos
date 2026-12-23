import { test, expect } from "vitest";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { evidence } from "../../dist/packages/reporter/src/index.js";
import {
  trialEvidence,
  classify,
} from "../../dist/packages/reporter/src/campaign.js";
import { comparisonImage } from "../../dist/packages/reporter/src/annotations.js";
import { openSession } from "../../dist/packages/playwright/src/runtime.js";
import { parseScenario } from "../../dist/packages/core/src/index.js";

test("repeated blockers remain stable when advisory observations vary", () => {
  const first = {
    status: "fail",
    actual: 1,
    requests: [],
    controlPolicy: "error",
    issues: [{ kind: "unreachable", severity: "error", location: "save" }],
  };
  const next = {
    ...first,
    issues: [
      ...first.issues,
      { kind: "partially-visible", severity: "warning", location: "link" },
    ],
  };
  expect(classify([first, next])).toBe("fail");
  expect(trialEvidence([first, next]).controls).toMatchObject({
    confirmed: 1,
    advisoryObservations: 1,
    errorObservations: 2,
  });
  expect(
    trialEvidence([first, { ...first, status: "pass", issues: [] }]).variation,
  ).toContain("Verdict changed");
});
test("comparison aligns captures and fills unused space under shorter legends", () => {
  const a = new PNG({ width: 320, height: 120 }),
    b = new PNG({ width: 320, height: 100 });
  a.data.fill(255);
  b.data.fill(120);
  const img = comparisonImage(a, b, {
    bitmap: new PNG({ width: 2280, height: 24 }),
    widths: Array(95).fill(8),
  });
  expect(img.width).toBe(652);
  expect(img.data[4 * 40 * 652]).toBe(255);
  expect(img.data[4 * (40 * 652 + 332)]).toBe(120);
  expect(img.data.at(-1)).toBe(255);
});
test("RC3 browser masks mounted and recycled avatars without hiding placeholder icons", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(
    "<style>body{margin:0}img,svg,span{display:block;width:24px;height:24px;background:lime}</style><main></main>",
  );
  for (const start of [0, 20, 40]) {
    await page.evaluate((start) => {
      const main = document.querySelector("main");
      if (!main.children.length) main.innerHTML = "<div></div>".repeat(4);
      [...main.children].forEach((el, i) => {
        el.dataset.index = String(start + i);
        el.innerHTML =
          i === 3
            ? "<svg></svg>"
            : i === 2
              ? "<span data-avatar></span>"
              : "<img src=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E\">";
      });
    }, start);
    const dir = mkdtempSync(join(tmpdir(), "rc3-"));
    t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    await evidence(page, dir, []);
    const img = PNG.sync.read(readFileSync(join(dir, "screen.png")));
    for (let i = 0; i < 4; i++) {
      const idx = 4 * ((12 + i * 24) * img.width + 12);
      expect([...img.data.subarray(idx, idx + 3)]).toEqual(
        i === 3 ? [0, 255, 0] : [255, 0, 255],
      );
    }
  }
});
test("RC3 browser keeps strict budgets and demotes only clear minor row edges", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const origin = "http://127.0.0.1:4173";
  await page.route(origin + "/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<main><div data-index="0" style="width:590px;overflow:clip"><a href="/" style="display:block;width:600px;height:50px">Row</a></div></main>',
    }),
  );
  const scenario = parseScenario({
    name: "edges",
    path: "/",
    expect: {
      selector: "main",
      minControls: 1,
      maxControlIssues: 0,
      minSeverity: "error",
    },
  });
  const session = await openSession(page, origin, scenario);
  try {
    expect(await session.check(scenario.expect)).toMatchObject({
      status: "pass",
      actual: 0,
      issues: [{ severity: "warning" }],
    });
    expect(
      (await session.check({ ...scenario.expect, minSeverity: undefined }))
        .status,
    ).toBe("fail");
    await page.locator("div").evaluate((el) => (el.style.width = "440px"));
    expect((await session.check(scenario.expect)).status).toBe("fail");
  } finally {
    await session.close();
  }
});
