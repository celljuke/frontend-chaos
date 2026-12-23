import { test, expect } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function harness(t) {
  const cwd = mkdtempSync(join(tmpdir(), "fc-agent-"));
  let expires = false,
    submits = 0;
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html");
    if (req.url === "/signin")
      return res.end(
        `<p>Signing in</p><script>setTimeout(()=>fetch('/submit',{method:'POST'}),500)</script>`,
      );
    if (req.url === "/submit" && req.method === "POST") {
      submits++;
      expires = false;
      res.setHeader(
        "Set-Cookie",
        "session=synthetic-private; HttpOnly; Path=/",
      );
      return res.end("ok");
    }
    if (req.url === "/private") {
      if (expires || req.headers.cookie !== "session=synthetic-private") {
        res.writeHead(302, { Location: "/signin?token=synthetic-private" });
        return res.end();
      }
      return res.end("<main data-ready>Protected</main>");
    }
    res.end("<p>Guest</p>");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const client = new Client({ name: "agent", version: "1" });
  t.onTestFinished(async () => {
    await client.close();
    server.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("src/cli.js"), "mcp"],
      cwd,
      env: {
        ...process.env,
        CHAOS_ORIGIN: "http://127.0.0.1:" + server.address().port,
      },
    }),
  );
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name: "chaos_" + name, arguments: args });
    const text = r.content[0].text;
    expect(text).not.toContain("synthetic-private");
    if (r.isError) throw Error(text);
    return JSON.parse(text);
  };
  return {
    call,
    file: join(cwd, ".frontend-chaos/session/state.json"),
    expire: () => {
      expires = true;
    },
    count: () => submits,
  };
}
const plan = {
  auth: true,
  path: "/private",
  ready: "[data-ready]",
  profiles: ["desktop"],
};
const login = { path: "/signin", verify: plan.path, ready: plan.ready };
test("agent detects absent sessions without opening Chromium or asking for credentials", async (t) => {
  const { call, file } = await harness(t);
  expect((await call("login", { action: "status" })).status).toBe("idle");
  expect((await call("scan", plan)).status).toBe("login_required");
  await expect(
    call("login", { ...login, verify: "//outside.test" }),
  ).rejects.toThrow();
  await expect(call("login", { ...login, password: "fake" })).rejects.toThrow();
  expect(existsSync(file)).toBe(false);
});
test.skipIf(
  (!process.env.DISPLAY && process.platform === "linux") ||
    process.env.FC_PROTOCOL_ONLY === "1",
)(
  "MCP verifies stalled sign-in, refreshes expiry and cancels without replacing state",
  async (t) => {
    const { call, file, expire, count } = await harness(t);
    const signIn = async (args) => {
      expect((await call("login", args)).status).toBe("opening");
      let result;
      do {
        result = await call("login", { action: "wait" });
      } while (["waiting", "verifying", "opening"].includes(result.status));
      expect(result).toMatchObject({ status: "verified" });
      expect((await call("scan", plan)).rows[0].status).not.toBe("incomplete");
    };
    await signIn(login);
    expire();
    expect((await call("scan", plan)).authentication.status).toBe(
      "login_required",
    );
    await signIn({ path: "/signin", replace: true });
    expect(count()).toBe(2);
    const saved = readFileSync(file, "utf8");
    await call("login", { ...login, path: "/idle", replace: true });
    expect((await call("login", { action: "cancel" })).status).toBe(
      "cancelled",
    );
    expect(readFileSync(file, "utf8")).toBe(saved);
  },
  60000,
);
