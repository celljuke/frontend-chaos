import { test, expect } from "vitest";
import { createServer } from "node:http";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { procedures, trpcRead } from "../../dist/packages/network/src/index.js";
import { explore } from "../../dist/packages/core/src/index.js";
import { spec } from "../../dist/packages/reporter/src/index.js";
const matrix = JSON.parse(readFileSync("examples/authenticated.json", "utf8"));

test("authenticated preview is offline and requires a protected wait", () => {
  const plan = explore(matrix);
  expect(plan.auth).toBe(true);
  expect(plan.cases.length * plan.repeat).toBe(34);
  const copy = structuredClone(matrix);
  copy.scenario.steps.pop();
  expect(() => explore(copy)).toThrow(/protected content/);
  expect(spec(matrix.scenario, true, true)).toContain("CHAOS_STORAGE_STATE");
  copy.scenario.requests[0].method = "POST";
  expect(() => explore(copy)).toThrow(/GET endpoint/);
});

test("procedure discovery keeps peer input order and rejects ambiguous matches", () => {
  const u = new URL("http://localhost/api/trpc/a,messages.list,b?batch=1");
  u.searchParams.set("input", JSON.stringify({ 0: "A", 1: "private", 2: "B" }));
  expect(procedures(u)).toEqual(["a", "messages.list", "b"]);
  const r = trpcRead(u, "/api/trpc", "messages.list");
  expect(r.index).toBe(1);
  expect(r.peerURL.pathname).toBe("/api/trpc/a,b");
  expect(JSON.parse(r.peerURL.searchParams.get("input"))).toEqual({
    0: "A",
    1: "B",
  });
  expect(trpcRead(u, "/api/trpc", "messages")).toBeUndefined();
  u.pathname = "/api/trpc/a,a";
  expect(() => trpcRead(u, "/api/trpc", "a")).toThrow(/Ambiguous/);
});

test("34 authenticated trials preserve batch siblings and accept split retries", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fc-private-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  let peers = 0,
    visits = 0;
  const server = createServer((req, res) => {
    if (req.headers.cookie !== "demo=local-secret") {
      res.writeHead(401);
      return res.end();
    }
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/api/trpc/profile.read") {
      peers++;
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify([{ result: { data: "peer-ok" } }]));
    }
    if (url.pathname !== "/inbox") {
      res.writeHead(404);
      return res.end();
    }
    visits++;
    res.setHeader("content-type", "text/html");
    res.end(`<main><span hidden data-index="0"></span></main><script>
   (async()=>{
    const arg={json:{value:"private-input"}};
    const [peer,initial]=await fetch('/api/trpc/profile.read,messages.list?batch=1&input='+encodeURIComponent(JSON.stringify({0:{},1:arg}))).then(r=>r.json());
    if(peer.result.data!=="peer-ok")return;
    const reply=initial.error?.json?.data?.httpStatus===503?await fetch('/api/trpc/messages.list?input='+encodeURIComponent(JSON.stringify(arg))).then(r=>r.json()):initial;
    const item=reply.result.data.json.items[0];
    if(item.title && item.assignee)document.querySelector("main").innerHTML+='<button data-index="1">Save</button>';
   })()
   </script>`);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  mkdirSync(join(cwd, ".frontend-chaos/session"), { recursive: true });
  writeFileSync(
    join(cwd, ".frontend-chaos/session/state.json"),
    JSON.stringify({
      frontendChaosOrigin: origin,
      cookies: [
        {
          name: "demo",
          value: "local-secret",
          domain: "127.0.0.1",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    }),
    { mode: 0o600 },
  );
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      resolve("src/cli.js"),
      "explore",
      resolve("examples/authenticated.json"),
      origin,
    ],
    { cwd, timeout: 90000 },
  );
  const report = JSON.parse(stdout);
  expect(report).toMatchObject({ total: 34, status: "pass" });
  expect(peers).toBe(34);
  expect(visits).toBe(34);
  for (const r of report.results)
    for (const dir of r.runs)
      expect(readFileSync(join(cwd, dir, "report.json"), "utf8")).not.toMatch(
        /private-input|local-secret/,
      );
}, 100000);

import { openSession } from "../../dist/packages/playwright/src/runtime.js";
test("runtime isolates a mixed read, accepts a split retry and rejects a different input", async () => {
  const origin = "http://127.0.0.1:4173";
  const plan = explore(matrix).cases.find((c) =>
    c.label.startsWith("retry"),
  ).scenario;
  let intercept;
  const page = {
    route: (_, cb) => {
      intercept = cb;
    },
    on() {},
    off() {},
    unroute() {},
    goto() {},
  };
  const session = await openSession(page, origin, plan);
  const delivered = [];
  const route = (path) => ({
    request: () => ({ method: () => "GET", url: () => origin + path }),
    fetch: async ({ url }) => {
      expect(new URL(url).pathname).toBe("/api/trpc/profile.read");
      return {
        ok: () => true,
        json: async () => [{ result: { data: "profile" } }],
      };
    },
    fulfill: async (reply) => delivered.push(reply),
    abort: async () => delivered.push("aborted"),
  });
  await intercept(
    route('/api/trpc/profile.read,messages.list?batch=1&input={"1":"private"}'),
  );
  for (const step of plan.steps.slice(0, 2)) await session.step(step);
  expect(delivered[0]).toMatchObject({
    status: 207,
    json: [
      { result: { data: "profile" } },
      { error: { json: { data: { httpStatus: 503 } } } },
    ],
  });
  await intercept(route('/api/trpc/messages.list?input="private"'));
  for (const step of plan.steps.slice(2, 4)) await session.step(step);
  expect(session.summary().map((r) => r.isolation)).toMatchObject([
    {
      procedure: "messages.list",
      batch: true,
      index: 1,
      count: 2,
      forwarded: 1,
      transportStatus: 207,
      procedureStatus: 503,
    },
    {
      procedure: "messages.list",
      batch: false,
      index: 0,
      count: 1,
      forwarded: 0,
      transportStatus: 200,
      procedureStatus: 200,
      retryInputMatched: true,
    },
  ]);
  expect(JSON.stringify(session.summary())).not.toContain("profile");
  expect(delivered[1].json).toEqual(matrix.scenario.requests[0].response.body);
  await intercept(route('/api/trpc/messages.list?input="different"'));
  expect(delivered[2]).toBe("aborted");
  expect(JSON.stringify(session.summary())).not.toContain("private");
  await session.close();
});
