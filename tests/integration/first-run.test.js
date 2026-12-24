import { expect, test } from "vitest";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const cli = resolve("src/cli.js");
function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), "chaos-first-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const missing = { PLAYWRIGHT_BROWSERS_PATH: join(cwd, "no-browsers") };
  const run = (args, env) =>
    new Promise((done) =>
      execFile(
        process.execPath,
        [cli, ...args],
        { cwd, env: { ...process.env, ...env }, encoding: "utf8" },
        (error, stdout, stderr) =>
          done({ code: error?.code ?? 0, stdout, stderr }),
      ),
    );
  return { cwd, missing, run };
}
const command = /^ {2}npx playwright@\d+\.\d+\.\d+ install chromium$/m;

test("the demo prints a short result and keeps JSON as an option", async (t) => {
  const { run } = setup(t);
  const demo = await run(["demo"]);
  expect(demo.code, demo.stderr).toBe(0);
  expect(demo.stdout.trim().split("\n").length).toBeLessThan(20);
  expect(demo.stdout).toContain("BUG FOUND");
  expect(demo.stdout).toContain(
    "Expected “London”, but the page shows “Paris”",
  );
  expect(demo.stdout.match(/^PASS /gm)).toHaveLength(6);
  expect(demo.stdout).toContain("npx frontend-chaos init");
  const data = JSON.parse((await run(["demo", "--json"])).stdout);
  expect(data.reports).toHaveLength(7);
});

test("a missing browser is explained with the command that installs it", async (t) => {
  const { cwd, missing, run } = setup(t);
  const server = createServer((_, res) => res.end("<main>Ready</main>"));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  for (const args of [["demo"], ["scan", "/", "--origin=" + origin]]) {
    const failed = await run(args, missing);
    expect(failed.code, args[0]).toBe(2);
    expect(failed.stderr).toContain("test browser is not installed");
    expect(failed.stderr).toMatch(command);
    expect(failed.stderr).not.toContain("Executable");
  }
  const client = new Client({ name: "first-run", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "mcp"],
      cwd,
      env: { ...process.env, ...missing, CHAOS_ORIGIN: origin },
    }),
  );
  t.onTestFinished(() => client.close());
  const reply = await client.callTool({
    name: "chaos_scan",
    arguments: { path: "/", profiles: ["mobile"] },
  });
  expect(reply.isError).toBe(true);
  expect(JSON.stringify(reply)).toMatch(
    /npx playwright@\d+\.\d+\.\d+ install chromium/,
  );
});
