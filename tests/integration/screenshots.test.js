import { test, expect } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { PNG } from "pngjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  campaign,
  closeups,
  execute,
  imageLine,
  scan,
} from "../../dist/packages/reporter/src/index.js";
import {
  hidePrivate,
  maskedScreenshot,
} from "../../dist/packages/reporter/src/privacy.js";

const covered = `<div style="position:relative;height:60px"><button style="width:120px;height:40px">Save</button><div style="position:absolute;inset:0;background:#ccc">Footer</div></div>`;
async function setup(t, pages) {
  const server = createServer((req, res) => {
    const body = pages[req.url];
    if (body === undefined) res.statusCode = 404;
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><title>t</title>" + (body ?? "missing"));
  });
  const origin = await new Promise((done) =>
    server.listen(0, "127.0.0.1", () =>
      done("http://127.0.0.1:" + server.address().port),
    ),
  );
  const browser = await chromium.launch();
  t.onTestFinished(async () => {
    await browser.close();
    server.close();
  });
  const run = (project = {}, input = {}, baseline) =>
    scan(
      browser,
      { origin, ...project },
      { path: "/", depth: "quick", ...input },
      baseline,
    );
  return { origin, browser, run };
}
const images = (dir) => readdirSync(dir).filter((f) => f.endsWith(".png"));
// Black, blue and green ink all have a low red channel. The mask and page do not.
const ink = (bytes) => {
  const { data } = PNG.sync.read(bytes);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 200) n++;
  return n;
};

test("private text is recognized without hiding ordinary values", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
  for (const [text, result] of [
    ["Write to jane.o'neil+x@mail.example.com.", "Write to [hidden]."],
    ["Card 4111 1111 1111 1111", "Card [hidden]"],
    ["Card 4111-1111-1111-1111 cvc 123", "Card [hidden] cvc 123"],
    ["5 4111 1111 1111 1111 123", "5 [hidden] 123"],
    ["Amex 378282246310005", "Amex [hidden]"],
    ["Call +90 (532) 123 45 67", "Call [hidden]"],
    ["Call +905321234567", "Call [hidden]"],
    ["Call 0532 123 45 67 now", "Call [hidden] now"],
    [
      "Call (212) 555-0147 x",
      "Call (212) 555-0147 x".replace(/\(.*7/, "[hidden]"),
    ],
    [jwt, "[hidden]"],
    ["Authorization: Bearer abcdefghijk1", "Authorization: Bearer [hidden]"],
    ["Password: hunter2!", "Password: [hidden]"],
    ["key sk_live_abcdefghijkl123", "key [hidden]"],
  ])
    expect(hidePrivate(text)).toBe(result);
  for (const text of [
    "Order 1234567890",
    "Due 2026-12-24 16:30",
    "24.12.2026",
    "Total 1.234.567,89",
    "$12,345,678.00",
    "192.168.1.10",
    "Password: required",
    "Version 1.2.0 · 375px",
    "4111 1111 1111 1112",
    "Save @ checkout",
    "supercalifragilisticexpialidocious-word",
  ])
    expect(hidePrivate(text)).toBe(text);
  const start = Date.now();
  hidePrivate(("a1".repeat(50000) + "@ ").repeat(2) + "1 ".repeat(50000));
  expect(Date.now() - start).toBeLessThan(2000);
});

test("masks cover private text in every text style without moving the page", async (t) => {
  const value = "jane@example.com";
  const { origin, browser } = await setup(t, {
    "/inner": `<body style="margin:0">${value}`,
    "/": `<meta http-equiv="content-security-policy" content="style-src 'nonce-a'"><style nonce="a">
      p{margin:6px;font:18px sans-serif}.shadow{text-shadow:20px 20px 0 blue}.line{text-decoration:underline 3px}
      .stroke{-webkit-text-stroke:1px black}.important{color:green!important}
      .fill{-webkit-text-fill-color:blue}@keyframes m{to{transform:translateX(200px)}}.move{animation:m 1s infinite}
      </style><p>${value}<p class="shadow">${value}<p class="line">${value}<p class="stroke">${value}<p class="important">${value}
      <p class="fill">${value}<p class="move">${value}<p><b>jane</b><i>@exam</i>ple.com<p>4111 <span>1111</span> 1111<span> 1111</span></p>
      <svg width="300" height="30"><text y="20" fill="blue" stroke="black">${value}</text></svg>
      <div id="host"></div><iframe src="/inner" height="40" frameborder="0"></iframe>
      <script>host.attachShadow({mode:"open"}).innerHTML="<p>${value}</p>"</script>`,
  });
  const page = await browser.newPage({ viewport: { width: 500, height: 600 } });
  await page.goto(origin);
  const html = await page.content();
  const box = () =>
    page.evaluate(() =>
      JSON.stringify(
        [...document.querySelectorAll("p,svg,iframe")].map((e) => {
          const r = e.getBoundingClientRect();
          return e.className === "move" ? 0 : [r.x, r.y, r.width, r.height];
        }),
      ),
    );
  const before = await box();
  expect(ink(await page.screenshot())).toBeGreaterThan(500);
  expect(
    ink(await maskedScreenshot(page, [], { animations: "disabled" })),
  ).toBe(0);
  expect(await box()).toBe(before);
  expect(await page.content()).toBe(html);
  expect(
    await page.evaluate(
      () => CSS.highlights.size + document.adoptedStyleSheets.length,
    ),
  ).toBe(0);

  // Text that changes on every frame cannot be proven hidden, so nothing is saved.
  await page.evaluate(() => {
    const p = document.querySelector("p");
    const tick = () => {
      p.textContent = "u" + Math.random() + "@example.com";
      setTimeout(tick, 0);
    };
    tick();
  });
  await expect(maskedScreenshot(page, [])).rejects.toThrow(/kept changing/);
});

test("only confirmed defects keep images by default", async (t) => {
  const pages = { "/": "<main><button>Save</button></main>" };
  const { run } = await setup(t, pages);
  const clean = await run();
  expect(clean.status).toBe("pass");
  expect(images(clean.dir)).toEqual([]);
  expect(closeups(clean)).toEqual([]);

  pages["/"] = `<main>jane@example.com${covered}</main>`;
  const broken = await run();
  expect(broken.status).toBe("confirmed");
  expect(images(broken.dir)).toEqual([
    "normal-1280-annotated.png",
    "normal-1280-issue-1-closeup.png",
    "normal-1280.png",
    "normal-375-annotated.png",
    "normal-375-issue-1-closeup.png",
    "normal-375.png",
  ]);
  // One defect at two widths needs one close-up.
  expect(closeups(broken)).toHaveLength(1);
  expect(existsSync(closeups(broken)[0])).toBe(true);

  const none = await run({}, { screenshot: false });
  expect(none.status).toBe("confirmed");
  expect(images(none.dir)).toEqual([]);

  // A repair keeps one image so both sides can be compared.
  pages["/"] =
    '<main>jane@example.com<div style="height:60px"><button style="width:120px;height:40px">Save</button></div></main>';
  const fixed = await run({}, {}, broken.dir);
  expect(fixed.rows.every((r) => r.image && r.pair)).toBe(true);
  expect(fixed.rows.every((r) => r.status !== "confirmed")).toBe(true);
});

test("a missing mask never changes the verdict of an automatic image", async (t) => {
  const { run } = await setup(t, { "/": `<main>${covered}</main>` });
  const report = await run({}, { mask: [".absent"] });
  expect(report.status).toBe("confirmed");
  expect(images(report.dir)).toEqual([]);
  const requested = await run({}, { mask: [".absent"], screenshot: true });
  expect(requested.status).toBe("incomplete");
});

test("all keeps every image and off overrides every request", async (t) => {
  const { origin, browser, run } = await setup(t, {
    "/": "<main><button>Save</button></main>",
    "/bad": `<main>${covered}</main>`,
  });
  const all = await run({ screenshots: "all" });
  expect(all.rows.every((r) => r.image)).toBe(true);
  for (const input of [
    { screenshot: true },
    { controlsOnly: true },
    { screenshot: true, virtualized: true, windowScreenshots: true },
  ]) {
    const off = await run({ screenshots: "off" }, { path: "/bad", ...input });
    expect(images(off.dir)).toEqual([]);
  }

  const scenario = {
    name: "shot",
    path: "/",
    steps: [],
    expect: { selector: "button", text: "Other" },
  };
  const project = { origin, screenshots: "off" };
  const failed = await execute(browser, origin, scenario);
  expect(failed.status).toBe("fail");
  expect(images(failed.dir)).toEqual(["screen.png"]);
  const silent = await execute(browser, origin, scenario, {
    project,
    screenshot: true,
    trace: true,
  });
  expect(silent.status).toBe("fail");
  expect(images(silent.dir)).toEqual([]);
  const zip = readFileSync(join(silent.dir, "trace.zip")).toString("latin1");
  expect(zip).not.toMatch(/\.(jpeg|png)/);

  const count = (r) =>
    r.results.flatMap((x) => x.runs).flatMap((d) => images(d)).length;
  expect(count(await campaign(browser, origin, { scenario }))).toBe(1);
  expect(
    count(
      await campaign(
        browser,
        origin,
        { scenario, screenshot: true },
        { project },
      ),
    ),
  ).toBe(0);
});

test("agents receive close-ups of confirmed defects unless images are off", async (t) => {
  const { origin } = await setup(t, {
    "/": `<main>${covered}</main>`,
    "/ok": "<main><button>Save</button></main>",
  });
  const cwd = mkdtempSync(join(tmpdir(), "chaos-shots-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const configure = (extra) =>
    writeFileSync(
      join(cwd, "frontend-chaos.config.ts"),
      "export default " + JSON.stringify({ origin, ...extra }),
    );
  const session = async (use) => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("src/cli.js"), "mcp"],
        cwd,
        env: process.env,
      }),
    );
    try {
      await use((name, args) =>
        client.callTool({ name: "chaos_" + name, arguments: args }),
      );
    } finally {
      await client.close();
    }
  };
  const types = (r) => r.content.map((c) => c.type);
  configure({});
  await session(async (call) => {
    const bad = await call("scan", { path: "/", depth: "quick" });
    expect(types(bad)).toEqual(["text", "image", "text"]);
    expect(JSON.parse(bad.content[0].text).attachedImages).toHaveLength(1);
    // The person sees images only through absolute paths in the answer.
    const lines = bad.content[2].text.match(/^!\[.*$/gm);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("-annotated.png");
    expect(lines[1]).toContain("Save blocked by");
    for (const line of lines) {
      const path = line.match(/\]\(<?(\/.*?\.png)>?\)$/)[1];
      expect(existsSync(path)).toBe(true);
    }
    const scenario = {
      name: "shot",
      path: "/ok",
      expect: { selector: "button", text: "Other" },
    };
    const failed = await call("run", { scenario });
    expect(failed.content.at(-1).text).toContain("/screen.png)");
    expect(types(await call("scan", { path: "/ok", depth: "quick" }))).toEqual([
      "text",
    ]);
  });
  // A signed-in page shows its images to the person without sending them.
  mkdirSync(join(cwd, ".frontend-chaos"), { recursive: true });
  writeFileSync(
    join(cwd, ".frontend-chaos/state.json"),
    JSON.stringify({
      cookies: [
        {
          name: "session",
          value: "synthetic",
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
  configure({ storageState: ".frontend-chaos/state.json" });
  await session(async (call) => {
    const bad = await call("scan", {
      path: "/",
      depth: "quick",
      ready: "main",
    });
    expect(types(bad)).toEqual(["text", "text"]);
    expect(bad.content[1].text).toContain("were not sent");
    expect(bad.content[1].text.match(/^!\[/gm)).toHaveLength(2);
  });
  configure({ screenshots: "off" });
  await session(async (call) => {
    const bad = await call("scan", {
      path: "/",
      depth: "quick",
      screenshot: true,
    });
    expect(types(bad)).toEqual(["text"]);
    const { dir } = JSON.parse(bad.content[0].text);
    expect(images(join(cwd, dir))).toEqual([]);
    const evidence = await call("evidence", { dir, check: "normal-375" });
    expect(evidence.isError).toBe(true);
    expect(evidence.content[0].text).toContain('screenshots is "off"');
  });

  const cli = await new Promise((done) =>
    execFile(
      process.execPath,
      [resolve("src/cli.js"), "scan", "/", "--depth=quick", "--screenshots"],
      { cwd },
      (error, stdout, stderr) => done({ code: error?.code, stdout, stderr }),
    ),
  );
  expect(cli.code).toBe(1);
  expect(cli.stderr).toContain("No images will be saved");
});

test("image lines survive spaces, brackets and private text", () => {
  const line = imageLine({
    file: "/a b/(c)/x.png",
    label: "Mail [jane@example.com] `x`",
  });
  expect(line).toMatch(/^!\[Mail  .*\]\(<\/a b\/\(c\)\/x\.png>\)$/);
  expect(line).not.toContain("jane@");
  expect(line.match(/[[\]]/g)).toHaveLength(2);
});
