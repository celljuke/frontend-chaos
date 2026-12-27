import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { runScenario } from "../../dist/packages/playwright/src/index.js";
import { changes } from "../../dist/packages/mcp/src/page-view.js";
import { spec } from "../../dist/packages/reporter/src/index.js";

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
  let server, origin, browser;
  const dirs = [];
  const clients = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req.method + " " + req.url);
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
