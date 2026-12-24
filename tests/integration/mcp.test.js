import { test, describe, beforeAll, afterAll } from "vitest";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { serve } from "../../dist/apps/playground/server.js";
// Image lines for the person come before the data.
const data = (r) =>
  JSON.parse(
    r.content.find((c) => c.text?.startsWith("{") || c.text?.startsWith("["))
      .text,
  );

describe("MCP stdio", () => {
  let server;
  const wire = [];
  const client = new Client({ name: "test", version: "1" });
  beforeAll(async () => {
    server = await serve();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["src/cli.js", "mcp"],
      env: { ...process.env, CHAOS_ORIGIN: server.origin },
    });
    // The SDK queues progress callbacks as microtasks but retires their
    // token synchronously on a reply in the same chunk. Verify wire order.
    transport.onmessage = (message) => {
      if (message.method === "notifications/progress")
        wire.push(message.params.message);
      else if ("result" in message) wire.push("reply");
    };
    await client.connect(transport);
  });
  afterAll(async () => {
    server?.close();
    await client.close();
  });
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name: "chaos_" + name, arguments: args });
    assert.ok(!r.isError, r.content[0].text);
    return data(r);
  };
  test("discovery, validation and export", async () => {
    const tools = (await client.listTools()).tools;
    for (const name of [
      "login",
      "explore",
      "verify_exploration",
      "investigate",
      "hit_test",
      "reachability",
      "evidence",
      "breakpoints",
      "fixture",
      "keyboard",
      "reproduce",
      "verify_fix",
      "network_timeline",
    ])
      assert.ok(
        tools.some((t) => t.name === "chaos_" + name),
        name,
      );
    assert.equal(
      (await call("fixture", { count: 1, fields: { id: "id" } }))[0].id,
      1,
    );
    assert.equal((await call("catalog")).origin, server.origin);
    const preview = await call("explore", {
      matrix: {
        scenario: {
          name: "layout",
          path: "/",
          expect: { selector: "body", minControls: 1, maxControlIssues: 0 },
        },
      },
    });
    assert.equal(preview.total, 42);
    assert.equal(preview.dir, undefined);
    assert.ok(
      (await client.listPrompts()).prompts.some(
        (p) => p.name === "chaos_diagnose",
      ),
    );
    const unknown = await client.callTool({
      name: "chaos_scan",
      arguments: { path: "/", compare: "../invalid" },
    });
    assert.ok(unknown.isError);
    const plan = await call("plan", {
      path: "/",
      ready: "#query",
      profiles: ["mobile"],
    });
    assert.equal(plan.checks[0].width, 375);
    const matrix = await call("plan", {
      path: "/",
      widths: [320, 640, 768, 820, 1024],
    });
    assert.equal(matrix.checks.length, 20);
    assert.equal(matrix.automatic, false);
    const proposed = await call("plan", {
      path: "/inbox",
      source:
        'trpc.messages.list.useInfiniteQuery({}); <main data-testid="loaded" />',
    });
    assert.equal(proposed.input.trpc, "messages.list");
    assert.equal(proposed.input.ready, '[data-testid="loaded"]');
    assert.ok(!JSON.stringify(proposed).includes("useInfiniteQuery"));
    if (process.env.FC_PROTOCOL_ONLY !== "1") {
      plan.input.screenshot = true;
      wire.length = 0;
      const updates = [];
      const reply = await client.callTool(
        { name: "chaos_scan", arguments: plan.input },
        undefined,
        { onprogress: (p) => updates.push(p) },
      );
      assert.ok(!reply.isError, reply.content[0].text);
      const scan = data(reply);
      assert.equal(wire.at(-1), "reply");
      assert.ok(
        wire.at(-2)?.includes("finished") && wire.at(-2)?.includes(scan.dir),
        JSON.stringify(wire),
      );
      const digest = await call("investigate", {
        dir: scan.dir,
        summaryOnly: true,
      });
      assert.equal(digest.summary.headline, scan.summary.headline);
      assert.ok(!digest.rows);
      assert.ok(updates.some((p) => p.message?.includes(scan.dir)));
      assert.ok(updates.every((p, i) => p.message === wire[i]));
      const image = await client.callTool({
        name: "chaos_evidence",
        arguments: { dir: scan.dir, check: "mobile" },
      });
      assert.equal(image.content[1]?.type, "image");
      for (const name of [
        "investigate",
        "hit_test",
        "reachability",
        "breakpoints",
        "network_timeline",
      ])
        assert.ok(await call(name, { dir: scan.dir }));
      // Agents may copy the absolute path from an image line.
      const absolute = resolve(scan.dir);
      assert.ok(await call("investigate", { dir: absolute }));
      const copied = await client.callTool({
        name: "chaos_evidence",
        arguments: { dir: absolute, check: "mobile" },
      });
      assert.equal(copied.content[1]?.type, "image");
      const absent = await client.callTool({
        name: "chaos_evidence",
        arguments: { dir: scan.dir, check: "mobile", variant: "comparison" },
      });
      assert.match(absent.content[0].text, /no comparison image. Available: /);
      const outside = await client.callTool({
        name: "chaos_investigate",
        arguments: { dir: resolve("..", scan.dir) },
      });
      assert.ok(outside.isError);
      assert.ok(["pass", "review"].includes(scan.status), JSON.stringify(scan));
      const prompt = await client.getPrompt({
        name: "chaos_diagnose",
        arguments: { dir: scan.dir },
      });
      assert.match(prompt.messages[0].content.text, /Playwright/);
      const restarted = new Client({ name: "after-restart", version: "1" });
      await restarted.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ["src/cli.js", "mcp"],
          env: { ...process.env, CHAOS_ORIGIN: server.origin },
        }),
      );
      const response = await restarted
        .callTool({
          name: "chaos_scan",
          arguments: { ...plan.input, compare: scan.dir },
        })
        .finally(() => restarted.close());
      assert.ok(!response.isError, response.content[0].text);
      const again = data(response);
      assert.match(again.rows[0].comparison, /retained/);
    }
    assert.ok(
      (await call("suggest", { source: "useQuery()" })).checks.includes("race"),
    );
    const scenario = await call("example", { name: "race-broken" });
    assert.match((await call("export_test", { scenario })).source, /Paris/);
    assert.equal(
      (
        await client.callTool({
          name: "chaos_replay",
          arguments: { dir: "../invalid" },
        })
      ).isError,
      true,
    );
  });
  test(
    "live session and replay",
    { skip: process.env.FC_PROTOCOL_ONLY === "1" },
    async () => {
      const scenario = await call("example", { name: "race-broken" });
      const result = await call("run", { scenario });
      assert.equal(result.status, "fail");
      assert.equal((await call("replay", { dir: result.dir })).actual, "Paris");
      const plan = await call("example", { name: "pending" });
      await call("start_session", { plan });
      await call("step", { step: plan.steps[0] });
      await call("hold_response", { id: "Paris" });
      assert.equal((await call("inspect_requests"))[0].state, "pending");
      await call("inject_failure", { id: "Paris", error: "http500" });
      await call("step", { step: plan.steps.at(-1) });
      const capture = await call("capture_evidence", {
        expect: { selector: "#fixed", text: "Try again" },
      });
      assert.equal(capture.status, "pass");
      const replay = await call("replay", {
        dir: capture.dir,
        screenshot: true,
      });
      assert.equal(replay.status, "pass");
      assert.equal(replay.screenshot, true);
      assert.match(
        (await call("compare", { before: capture.dir, after: replay.dir }))
          .file,
        /comparison.html$/,
      );
      await call("close_session");
    },
  );
});
