import { test, expect } from "vitest";
import { chromium } from "playwright";
import { serve } from "../../dist/apps/playground/server.js";
import { scan } from "../../dist/packages/reporter/src/scan.js";

test("all lab examples demonstrate a failure and the same user check after repair", async (t) => {
  const server = await serve();
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 375, height: 1200 },
  });
  for (const demo of [
    "search",
    "checkout",
    "dashboard",
    "login",
    "table",
    "tags",
    "actions",
    "sidebar",
    "profile",
    "navigation",
    "dialog",
    "virtual",
    "chat",
    "contact",
  ]) {
    for (const version of ["broken", "fixed"]) {
      const url = server.origin + "/lab/" + demo + "/" + version;
      await page.goto(url);
      await page.locator("#run").click();
      await expect
        .poll(() => page.locator("output").textContent(), {
          message: url,
          timeout: 4000,
        })
        .toBe(version === "broken" ? "Failure reproduced" : "Pass");
    }
  }
}, 60000);

test("scan reproduces a masked interaction defect, then compares the repaired layout", async (t) => {
  const server = await serve();
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const project = { origin: server.origin };
  const first = await scan(browser, project, {
    path: "/lab/actions/broken",
    profiles: ["desktop"],
    controlsOnly: true,
    screenshot: true,
  });
  expect(first.status).toBe("confirmed");
  expect(first.rows[0].geometry.problems.some((p) => p.centerIntercepted)).toBe(
    true,
  );
  const fixed = await scan(browser, project, {
    path: "/lab/actions/fixed",
    profiles: ["desktop"],
    keyboard: true,
  });
  expect(fixed.rows[0].geometry.errors).toEqual([]);
  expect(fixed.rows[0].keyboard.order.length).toBeGreaterThan(2);
  for (const version of ["broken", "fixed"]) {
    const dialog = await scan(browser, project, {
      path: "/lab/dialog/" + version,
      profiles: ["desktop"],
      keyboard: true,
      activation: { trigger: "#target", dialog: "dialog", key: "Enter" },
    });
    expect(
      dialog.rows[0].keyboard.issues.includes(
        "Focus did not return to trigger",
      ),
    ).toBe(version === "broken");
  }
  const virtual = await scan(browser, project, {
    path: "/lab/virtual/broken",
    profiles: ["desktop"],
    virtualized: true,
    maxRows: 8,
  });
  expect(virtual.rows[0].list.issues).toContain("Overlapping rows");
  const recovery = await scan(browser, project, {
    path: "/lab/dashboard/fixed",
    profiles: ["desktop"],
    ready: "#ready",
    api: "/lab-data",
    slowMs: 100,
    fault: "429",
  });
  expect(recovery.rows.at(-1).network.retries).toBe(1);
  expect(recovery.rows.at(-1).status).toBe("pass");
}, 60000);
