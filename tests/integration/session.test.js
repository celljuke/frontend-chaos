import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  runScenario,
  startSession,
} from "../../dist/packages/playwright/src/index.js";
import { changes } from "../../dist/packages/mcp/src/page-view.js";
import { pageFor, spec } from "../../dist/packages/reporter/src/index.js";

const html = `<!doctype html><title>Tasks</title>
<style>body{margin:8px} #box{height:80px;overflow:auto} #box p{height:300px}
.card{width:120px;height:30px;background:#ddd;user-select:none}</style>
<h1>Tasks for jane.roe@example.com</h1>
<label>Password <input type="password" value="hunter22"></label>
<p>Password hint: hunter22</p>
<div data-chaos-private><button>Call Hal Orson</button></div>
<div id="staff">Salary of Jane "JR" Roe</div>
<label>Title <input id="title"></label><button id="add">Add</button>
<ul id="list"><li>First</li></ul>
<button id="delete">Delete first</button><p id="deleted"></p>
<div id="box"><p>Long terms</p><p>The end</p></div>
<button id="one">Pick one</button><button id="three">Pick three</button>
<p id="picked"></p>
<div class="card" id="a">Card A</div><div class="card" id="b">Card B</div>
<p id="dropped"></p><p id="moved"></p>
<button id="graph">Graph</button><p id="graphed"></p>
<script>
const $ = (id) => document.getElementById(id);
const send = (url, method, body) => fetch(url, {method, headers: {"content-type": "application/json"}, body: body && JSON.stringify(body)});
$("add").onclick = async () => {
  const r = await send("/tasks?key=private", "POST", {title: $("title").value});
  const task = await r.json();
  const li = document.createElement("li");
  li.textContent = task.title + (task.id ? " saved" : "");
  $("list").append(li);
};
$("title").onkeydown = (e) => { if (e.key === "Enter") $("add").click(); };
$("delete").onclick = async () => {
  if (!confirm("Delete for jane.roe@example.com?")) return;
  const r = await send("/tasks/1", "DELETE");
  if (r.ok) $("deleted").textContent = "Deleted";
};
$("one").onclick = $("three").onclick = (e) => {
  $("picked").textContent = e.shiftKey ? "Range picked" : "One picked";
};
let from;
for (const id of ["a", "b"]) {
  $(id).onpointerdown = (e) => (from = {id, x: e.clientX});
  $(id).onpointerup = (e) => { if (from.id !== id) $("dropped").textContent = from.id + " on " + id; };
}
addEventListener("pointerup", (e) => { if (from) $("moved").textContent = "Moved " + Math.round(e.clientX - from.x); });
$("graph").onclick = () => send("/graphql", "POST", {query: "mutation A { a }"}).then(() => "answered", () => "refused").then((t) => ($("graphed").textContent = t));
</script>`;

describe("using a page by hand", () => {
  const seen = [];
  const items = [{ id: 1, name: "First", state: "open" }];
  let server, origin, browser;
  const dirs = [];
  const clients = [];
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      seen.push(req.method + " " + req.url);
      const path = req.url.split("?")[0];
      if (path.startsWith("/api/")) {
        const json = (status, body) =>
          res
            .writeHead(status, { "content-type": "application/json" })
            .end(JSON.stringify(body));
        if (req.method === "GET")
          return json(
            200,
            path === "/api/items"
              ? { items, total: items.length }
              : { name: "Shop", open: false },
          );
        let text = "";
        for await (const part of req) text += part;
        const body = JSON.parse(text || "{}");
        if (!body.name) return json(422, { message: "A name is needed" });
        items.push({ id: items.length + 1, state: "open", ...body });
        return json(201, items.at(-1));
      }
      res.setHeader("content-type", "text/html").end(html);
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    origin = "http://127.0.0.1:" + server.address().port;
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.close()));
    await browser?.close();
    server?.close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  async function connect(config) {
    const cwd = mkdtempSync(join(tmpdir(), "chaos-session-"));
    dirs.push(cwd);
    if (config?.storageState)
      writeFileSync(
        join(cwd, config.storageState),
        JSON.stringify({
          cookies: [],
          origins: [{ origin, localStorage: [{ name: "a", value: "b" }] }],
        }),
        { mode: 0o600 },
      );
    if (config)
      writeFileSync(
        join(cwd, "frontend-chaos.config.ts"),
        "export default " + JSON.stringify({ origin, ...config }),
      );
    const client = new Client({ name: "test", version: "1" });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("src/cli.js"), "mcp"],
        cwd,
        env: { ...process.env, CHAOS_ORIGIN: origin },
      }),
    );
    const call = async (name, args = {}) => {
      const r = await client.callTool({
        name: "chaos_" + name,
        arguments: args,
      });
      const texts = r.content.map((c) => c.text ?? "");
      if (r.isError) throw Error(texts.join("\n"));
      return JSON.parse(texts.find((t) => /^[{[]/.test(t)));
    };
    return { call, step: (step) => call("step", { step }) };
  }

  test("returns masked text and what changed, and saves nothing", async () => {
    seen.length = 0;
    const { call, step } = await connect();
    const start = await call("start_session", {
      plan: { name: "tasks", path: "/", mask: ["#staff"] },
    });
    expect(start.page).toContain("Tasks for [hidden]");
    expect(start.page).toContain("Delete first");
    expect(JSON.stringify(start)).not.toMatch(
      /hunter22|jane\.roe|Salary|Orson/,
    );

    await step({ op: "click", selector: "#title" });
    await step({ op: "type", text: "Buy milk" });
    const added = await step({ op: "press", key: "Enter" });
    expect(added.focused).toContain("Title");
    expect(added.changed).toMatch(/^\+ .*Buy milk saved$/m);
    expect(added.changed).not.toContain("Pick one");
    expect(added.writes).toEqual([
      { method: "POST", path: "/tasks", answer: "made up, not saved" },
    ]);

    const deleted = await step({ op: "click", selector: "#delete" });
    expect(deleted.changed).toContain("Deleted");
    expect(deleted.dialogs).toEqual([
      {
        type: "confirm",
        message: "Delete for [hidden]?",
        answer: "accepted",
      },
    ]);

    const range = await step({
      op: "click",
      selector: "#three",
      modifiers: ["Shift"],
    });
    expect(range.changed).toContain("Range picked");
    // Old writes and questions are not repeated.
    expect(range.writes).toBeUndefined();
    expect(range.dialogs).toBeUndefined();

    const down = await step({ op: "scroll", selector: "#box", y: 120 });
    expect(down.scrolled).toMatchObject({ x: 0, y: 120, left: { x: 0 } });
    expect(down.scrolled.left.y).toBeGreaterThan(100);
    expect(down.page).toBe("unchanged");

    expect(
      (await step({ op: "drag", selector: "#a", to: "#b" })).changed,
    ).toContain("a on b");
    expect(
      (await step({ op: "drag", selector: "#a", by: { x: 40, y: 0 } })).changed,
    ).toMatch(/Moved 4[01]/);

    // A guess would have the wrong shape here, so the request is refused.
    const graph = await step({ op: "click", selector: "#graph" });
    expect(graph.writes[0].answer).toBe("blocked");
    expect(graph.changed).toContain("refused");

    const part = await call("read_page", { selector: "#list" });
    expect(part.page).toContain("Buy milk");
    expect(part.page).not.toContain("Pick one");

    // The saved run keeps the answers, so it can be repeated.
    const run = await call("capture_evidence", {
      expect: { selector: "#deleted", text: "Deleted" },
    });
    expect(run.status).toBe("pass");
    expect((await call("replay", { dir: run.dir })).status).toBe("pass");
    expect(seen.filter((s) => !s.startsWith("GET "))).toEqual([]);
  });

  // Each call stands for something that the page asks its server.
  function fetcher(page) {
    const json = (url, method = "GET", body) =>
      page.evaluate(
        async ([url, method, body]) => {
          const r = await fetch(url, {
            method,
            headers: body ? { "content-type": "application/json" } : {},
            body: body && JSON.stringify(body),
          });
          return { status: r.status, body: await r.json() };
        },
        [url, method, body],
      );
    return json;
  }

  test("made-up saves show up in later reads, but only where that is certain", async () => {
    seen.length = 0;
    const page = await pageFor(browser, origin, { origin });
    const session = await startSession(page, origin, {
      name: "memory",
      path: "/",
      writes: "echo",
    });
    const json = fetcher(page);
    await json("/api/items");
    const added = await json("/api/items", "POST", { name: "Second" });
    // Fields that were not sent look like those of the other entries.
    expect(added).toEqual({
      status: 201,
      body: { id: 9001, name: "Second", state: "open" },
    });
    const names = async (url) =>
      (await json(url)).body.items.map((i) => i.name).join();
    expect((await json("/api/items")).body.total).toBe(2);
    expect(await names("/api/items?page=1&state=open")).toBe("First,Second");
    expect(await names("/api/items?state=done")).toBe("First");
    // Only the server knows what a search finds.
    expect(await names("/api/items?q=x")).toBe("First");
    await json("/api/items/9001", "PATCH", { state: "done" });
    expect(await names("/api/items?state=open")).toBe("First");
    await json("/api/items/1", "DELETE");
    expect(await names("/api/items")).toBe("Second");
    expect((await json("/api/items/1")).status).toBe(404);
    await json("/api/settings", "PUT", { open: true });
    expect((await json("/api/settings")).body).toEqual({
      name: "Shop",
      open: true,
    });
    await session.close();
    await page.close();
    expect(seen.filter((s) => !s.startsWith("GET "))).toEqual([]);
    expect(items).toHaveLength(1);
  });

  test("real saves need a named local server and never repeat", async () => {
    const plan = { name: "real", path: "/", writes: "real" };
    const open = async (config) => {
      const page = await pageFor(browser, origin, { origin, ...config });
      return { page, session: await startSession(page, origin, plan) };
    };
    await expect(open()).rejects.toThrow("needs realSaves");
    for (const realSaves of ["http://localhost:9", "https://example.com"])
      await expect(open({ realSaves })).rejects.toThrow("realSaves must be");
    // A saved scenario cannot ask for it.
    expect(() =>
      spec({ ...plan, expect: { selector: "h1", text: "Tasks" } }),
    ).toThrow();
    // Naming the server changes nothing for scenarios.
    seen.length = 0;
    const blocked = await pageFor(browser, origin, {
      origin,
      realSaves: origin,
    });
    await runScenario(blocked, origin, {
      name: "blocked",
      path: "/",
      steps: [{ op: "click", selector: "#add" }],
      expect: { selector: "#deleted", visible: true },
      timeoutMs: 500,
    });
    await blocked.close();
    expect(seen.filter((s) => !s.startsWith("GET "))).toEqual([]);

    const { page, session } = await open({ realSaves: origin });
    const json = fetcher(page);
    expect((await json("/api/items", "POST", {})).status).toBe(422);
    expect((await json("/api/items", "POST", { name: "Real" })).status).toBe(
      201,
    );
    expect(session.news().writes.map((w) => w.answer)).toEqual([
      "sent to the test server, status 422",
      "sent to the test server, status 201",
    ]);
    expect(items.map((i) => i.name)).toEqual(["First", "Real"]);
    await session.close();
    await page.close();

    const { call, step } = await connect({ realSaves: origin });
    await call("start_session", { plan });
    await step({ op: "click", selector: "#three" });
    const run = await call("capture_evidence", {
      expect: { selector: "#picked", text: "One picked" },
    });
    expect(run.replay).toMatch(/Not available/);
    await expect(call("replay", { dir: run.dir })).rejects.toThrow("Unknown");
  });

  test("page text can be turned off, and is off when signed in", async () => {
    for (const config of [
      { pageText: "off" },
      { storageState: "state.json" },
    ]) {
      const { call } = await connect(config);
      const start = await call("start_session", {
        plan: { name: "tasks", path: "/" },
      });
      expect(start.page).toContain("Page text is off");
      const clicked = await call("step", {
        step: { op: "click", selector: "#delete" },
      });
      expect(clicked.writes).toHaveLength(1);
      expect(JSON.stringify([start, clicked])).not.toMatch(
        /First|Delete|Tasks|dialogs/,
      );
      await expect(call("read_page")).rejects.toThrow("Page text is off");
    }
  });

  test("scenarios still block saves and dismiss questions", async () => {
    seen.length = 0;
    const plan = {
      name: "delete",
      path: "/",
      steps: [{ op: "click", selector: "#delete" }],
      expect: { selector: "#deleted", text: "Deleted" },
      timeoutMs: 1000,
    };
    const run = async (input) => {
      const page = await browser.newPage();
      const report = await runScenario(page, origin, input);
      await page.close();
      return report.status;
    };
    expect(await run(plan)).not.toBe("pass");
    expect(await run({ ...plan, dialogs: "accept" })).not.toBe("pass");
    expect(await run({ ...plan, dialogs: "accept", writes: "echo" })).toBe(
      "pass",
    );
    expect(seen.filter((s) => !s.startsWith("GET "))).toEqual([]);
  });

  test("exported tests keep the new steps", () => {
    const plan = {
      name: "range",
      path: "/",
      steps: [
        { op: "click", selector: "#three", modifiers: ["Shift"] },
        { op: "type", text: "a" },
        { op: "press", key: "Enter" },
      ],
      expect: { selector: "#picked", text: "Range picked" },
    };
    const source = spec(plan, true);
    expect(source).toContain('.click({ modifiers: ["Shift"] })');
    expect(source).toContain('page.keyboard.type("a")');
    expect(source).toContain('page.keyboard.press("Enter")');
    // Made-up answers need the engine.
    const full = spec({ ...plan, writes: "echo" }, true);
    expect(full).toContain('"writes": "echo"');
    for (const step of [
      { op: "scroll", selector: "#box" },
      { op: "drag", selector: "#a" },
      { op: "drag", selector: "#a", to: "#b", by: { x: 1, y: 1 } },
    ])
      expect(() => spec({ ...plan, steps: [step] })).toThrow();
  });

  test("changes show moved and replaced lines with their context", () => {
    expect(changes("a\nb\nc\nd", "a\nc\nb\nd")).toBe("  a\n- b\n  c\n+ b");
    expect(changes("a\nb", "a\nb\nc")).toBe("  b\n+ c");
  });
});
