import { describe, beforeAll, afterAll, test } from "vitest";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { serve } from "../../dist/apps/playground/server.js";
import {
  runScenario,
  parseScenario,
  decisions,
} from "../../dist/packages/playwright/src/index.js";
import {
  load,
  pageFor,
  execute,
  replayData,
} from "../../dist/packages/reporter/src/index.js";
import { existsSync } from "node:fs";
const input = () => load("skills/frontend-chaos/scenarios/pending.json");
test("seeded failures and jitter are reproducible", () => {
  const plan = input();
  const rule = {
    ...plan.requests[0],
    jitterMs: 500,
    delayMs: 2,
    failureRate: 1,
  };
  assert.deepEqual(decisions(42, [rule]), decisions(42, [rule]));
  assert.equal(decisions(42, [rule])[0].fail, true);
  assert.throws(() =>
    parseScenario({
      ...plan,
      requests: [{ ...rule, method: "POST", response: { kind: "pass" } }],
    }),
  );
});
describe("resilience controls", () => {
  let server, browser;
  beforeAll(async () => {
    server = await serve();
    browser = await chromium.launch();
  });
  afterAll(async () => {
    server?.close();
    await browser?.close();
  });
  const run = async (plan) => {
    const page = await pageFor(browser, server.origin);
    try {
      return await runScenario(page, server.origin, plan);
    } finally {
      await page.close();
    }
  };
  test("repeated GET in reverse order, count and delay", async () => {
    const p = input();
    p.requests.push({ ...p.requests[0], id: "second", delayMs: 10 });
    p.steps.splice(
      2,
      0,
      { op: "fill", selector: "#query", value: "Paris" },
      { op: "hold", id: "second" },
      { op: "release", id: "second" },
    );
    p.expect = { url: "/search?q=Paris", count: 2 };
    const result = await run(p);
    assert.equal(result.status, "pass", JSON.stringify(result));
  });
  test("layout stress finds clipped text", async () => {
    const r = await run({
      name: "layout",
      path: "/",
      steps: [
        { op: "viewport", width: 340, height: 650 },
        { op: "stress", selector: "h1", profile: "names" },
      ],
      expect: { selector: "body", maxIssues: 0 },
    });
    assert.equal(r.status, "fail", JSON.stringify(r));
    assert.ok(r.issues.length);
  });
  test("live GET and trace, masks guard", async () => {
    const p = input();
    p.requests[0].response = { kind: "pass" };
    const report = await execute(browser, server.origin, p, { trace: true });
    assert.equal(report.status, "pass", JSON.stringify(report));
    assert.ok(existsSync(report.dir + "/trace.zip"));
    assert.deepEqual(replayData(report.dir).scenario, p);
    await assert.rejects(
      execute(
        browser,
        server.origin,
        { ...p, mask: ["input"] },
        { trace: true },
      ),
    );
  });
  test("POST is mocked and retry after 503 passes", async () => {
    const post = (id) => ({
      id,
      url: "/save",
      method: "POST",
      response: { kind: "json", status: id === "first" ? 503 : 200, body: {} },
    });
    const r = await run({
      name: "retry",
      path: "/fixture",
      requests: [post("first"), post("retry")],
      steps: [
        { op: "click", selector: "#retry" },
        ...["first", "retry"].flatMap((id) => [
          { op: "hold", id },
          { op: "release", id },
        ]),
        { op: "wait", selector: "#out", text: "saved" },
      ],
      expect: { url: "/save", method: "POST", count: 2 },
    });
    assert.equal(r.status, "pass", JSON.stringify(r));
  });
  test("detect explicit cancellation", async () => {
    const r = await run({
      name: "cancel",
      path: "/fixture",
      requests: [
        {
          id: "one",
          url: "/old",
          response: { kind: "abort", error: "failed" },
        },
      ],
      steps: [
        { op: "click", selector: "#start" },
        { op: "hold", id: "one" },
        { op: "click", selector: "#stop" },
        { op: "cancelled", id: "one" },
      ],
      expect: { selector: "#out", text: "cancelled" },
    });
    assert.equal(r.status, "pass", JSON.stringify(r));
  });
});
test("synthetic streams, sockets and file input", async (t) => {
  const server = await serve();
  t.onTestFinished(server.close);
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  for (const [key, extra, action, value] of [
    [
      "socket",
      { sockets: [{ url: "/events", messages: ["a", "a"], interrupt: true }] },
      { op: "click", selector: "#ws" },
      "aa [closed]",
    ],
    [
      "stream",
      {
        streams: [{ url: "/chat", messages: ["hello", "!"], interrupt: true }],
      },
      { op: "click", selector: "#chat" },
      "hello! [interrupted]",
    ],
    [
      "file",
      {},
      { op: "upload", selector: "#file", name: "notes.txt", bytes: 1024 },
      "1024",
    ],
  ]) {
    const page = await pageFor(browser, server.origin);
    const result = await runScenario(page, server.origin, {
      name: key,
      path: "/fixture",
      ...extra,
      steps: [action, { op: "wait", selector: "#out", text: value }],
      expect: { selector: "#out", text: value },
    });
    await page.close();
    assert.equal(result.status, "pass", JSON.stringify(result));
  }
});
