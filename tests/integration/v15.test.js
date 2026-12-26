import { test, expect } from "vitest";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { serve } from "../../dist/apps/playground/server.js";
import {
  parseScenario,
  runScenario,
  startSession,
} from "../../dist/packages/playwright/src/index.js";
import { spec } from "../../dist/packages/reporter/src/index.js";

const form =
  '<h1>Contact</h1><form><input name="message"><select name="topic"><option>Sales</option><option>Help</option></select><button>Send</button></form><div id="note"></div>';
// The handler decides what happens once the request has failed or worked.
const page = (done, before = "") =>
  `<!doctype html><title>t</title>${form}<script>
const f=document.querySelector("form"),note=document.querySelector("#note");
const send=()=>fetch("/api/contact",{method:"POST"});
const thanks='<p id="thanks">Thanks! We got it.</p>';
f.onsubmit=async e=>{e.preventDefault();${before};let ok=false;try{ok=(await send()).ok}catch{};${done}}</script>`;
const plan = (expect = {}, extra = {}) => ({
  name: "contact-fails",
  path: "/",
  timeoutMs: 1500,
  requests: [
    {
      id: "send",
      url: "/api/contact",
      method: "POST",
      response: { kind: "json", status: 500, body: {} },
    },
  ],
  steps: [
    { op: "fill", selector: "[name=message]", value: "Hello from a test" },
    { op: "select", selector: "[name=topic]", value: "Help" },
    { op: "click", selector: "form button" },
    { op: "hold", id: "send" },
    { op: "release", id: "send" },
  ],
  expect: { failedSave: "send", success: "#thanks", ...expect },
  ...extra,
});
async function setup(t) {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  return async (html, input = plan()) => {
    const writes = [];
    const server = createServer((req, res) => {
      if (req.method !== "GET") writes.push(req.url);
      res.setHeader("content-type", "text/html");
      res.end(html);
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const tab = await browser.newPage();
    try {
      const report = await runScenario(
        tab,
        "http://127.0.0.1:" + server.address().port,
        input,
      );
      // Nothing may reach the real server.
      expect(writes).toEqual([]);
      return report;
    } finally {
      await tab.close();
      server.close();
    }
  };
}
const error = "note.innerHTML='<p>Could not send your message.</p>'";
const retry = (action) =>
  `note.innerHTML='<p>Something went wrong.</p><button id=again>Try again</button>';again.onclick=()=>{${action}}`;

test("defects after a failed save are told apart", async (t) => {
  const run = await setup(t);
  const cases = {
    "a false thank you": [page("note.innerHTML=thanks"), ["false-success"]],
    "a false thank you under an error": [
      page(error + "+thanks"),
      ["false-success"],
    ],
    "a thank you page": [
      page("document.body.innerHTML=thanks"),
      ["false-success"],
    ],
    "success words without the known marker": [
      page("note.textContent='Your message was sent'"),
      ["false-success"],
    ],
    silence: [page(""), ["no-error"]],
    "a form that closes silently": [
      page("f.remove()"),
      ["no-error", "lost-text"],
    ],
    "an endless spinner": [
      page("", "note.textContent='Sending…'"),
      ["still-loading"],
    ],
    "an error that clears the form": [
      page(error + ";f.reset()"),
      ["lost-text"],
    ],
    "a dead retry button": [page(retry("")), ["dead-retry"]],
  };
  for (const [name, [html, problems]] of Object.entries(cases)) {
    const report = await run(html);
    expect(report.status, name + JSON.stringify(report)).toBe("fail");
    expect(report.saveProblems, name).toEqual(problems);
  }
}, 90000);

test("pages that handle a failed save raise no false alarm", async (t) => {
  const run = await setup(t);
  const cases = {
    "a clear error": page(error),
    "an alert in another language": page(
      "note.innerHTML='<p role=alert>Mesajınız gönderilemedi.</p>'",
    ),
    "a browser alert": page("if(!ok)alert('Could not send your message')"),
    "a toast that goes away": page(
      error + ";setTimeout(()=>note.innerHTML='',300)",
    ),
    "a retry that sends again": page(retry("send()")),
    "a retry that leads back to the form": page(
      "f.hidden=true;" + retry("f.hidden=false;note.innerHTML=''"),
    ),
    "a late error after automatic retries": page(
      "for(let i=0;i<2;i++){await new Promise(r=>setTimeout(r,1000));await send()}" +
        error,
    ),
    "a success message that is taken back": page(
      error,
      "note.innerHTML=thanks",
    ),
    "a saved draft next to an error": page(
      "note.innerHTML='<p>Could not send.</p><p>Your draft was saved.</p>'",
    ),
    "a chat that keeps the message": page(
      "note.innerHTML='<p>Hello from a test</p><p>Failed to send</p>';f.message.value=''",
    ),
  };
  for (const [name, html] of Object.entries(cases)) {
    const report = await run(html);
    expect(report.status, name + JSON.stringify(report)).toBe("pass");
  }
  const offline = plan();
  offline.requests[0].response = { kind: "abort", error: "failed" };
  expect((await run(page(error), offline)).status).toBe("pass");
}, 90000);

test("unreadable or misleading evidence stays open", async (t) => {
  const run = await setup(t);
  const foreign = page(
    "note.innerHTML='<p id=bad>Mesajınız gönderilemedi.</p>'",
  );
  const unknown = await run(foreign);
  expect(unknown.status).toBe("error");
  expect(unknown.error).toContain("Name the message with error");
  expect((await run(foreign, plan({ error: "#bad" }))).status).toBe("pass");
  // A marker that is always there would prove nothing.
  for (const extra of [{ success: "h1" }, { error: "h1" }]) {
    const always = await run(page(error), plan(extra));
    expect(always.status).toBe("error");
    expect(always.error).toContain("already visible");
  }
  const named = await run(
    page(retry("note.textContent='Could not send'")),
    plan({ retry: "#again" }),
  );
  expect(named.saveProblems).toEqual(["dead-retry"]);
}, 60000);

test("a failedSave scenario must really fail a write", () => {
  const bad = (change) => () => {
    const input = plan();
    change(input);
    return parseScenario(input);
  };
  expect(bad((p) => (p.requests[0].response.status = 200))).toThrow("400");
  expect(bad((p) => (p.requests[0].method = "GET"))).toThrow("POST");
  expect(bad((p) => (p.expect.failedSave = "other"))).toThrow("id");
  expect(bad((p) => delete p.expect.success)).toThrow();
  expect(bad(() => {})).not.toThrow();
});

test("the demo form, a manual session and an exported test agree", async (t) => {
  const server = await serve();
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const input = JSON.parse(
    readFileSync("skills/frontend-chaos/examples/failed-save.json", "utf8"),
  );
  const broken = { ...input, path: "/lab/contact/broken" };
  for (const [scenario, status] of [
    [broken, "fail"],
    [input, "pass"],
  ]) {
    const tab = await browser.newPage();
    const report = await runScenario(tab, server.origin, scenario);
    expect(report.status, JSON.stringify(report)).toBe(status);
    await tab.close();

    const { expect: check, ...rest } = scenario;
    const manual = await browser.newPage();
    const session = await startSession(manual, server.origin, rest);
    for (const step of scenario.steps) await session.step(step);
    expect((await session.check(check)).status).toBe(status);
    await session.close();
    await manual.close();
  }
  expect(spec(input, true)).toContain("judgeFailedSave");
}, 60000);
