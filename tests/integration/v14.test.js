import { expect, test } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { scan, readableScan } from "../../dist/packages/reporter/src/index.js";
import { focusAudit } from "../../dist/packages/reporter/src/probes.js";
import {
  measureControls,
  stress,
} from "../../dist/packages/playwright/src/index.js";

async function setup(t, pages) {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const server = createServer((req, res) => {
    if (req.url === "/items") {
      res.setHeader("content-type", "application/json");
      return res.end('["one","two","three"]');
    }
    const page = pages[req.url];
    res.setHeader("content-type", "text/html");
    res.end(
      "<!doctype html><title>t</title><style>button{width:120px;height:48px}</style><main>" +
        (typeof page === "function" ? page() : (page ?? "")) +
        "</main>",
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const project = { origin: "http://127.0.0.1:" + server.address().port };
  return {
    browser,
    project,
    fails: async (path, extra) => {
      const report = await scan(browser, project, {
        path,
        api: "/items",
        ready: "main",
        networkOnly: true,
        ...extra,
      });
      return {
        report,
        row: report.rows.find((r) => r.name.startsWith("fails-")),
      };
    },
  };
}
// Loads a list and retries like a data library, then runs `onError`.
const list = (onError, retries = 2, start = "<p aria-busy=true>Loading</p>") =>
  `<h1>Alerts</h1><button>Filter</button><div id=slot>${start}</div><script>
const go=n=>fetch('/items').then(r=>{if(!r.ok)throw 1;return r.json()}).then(d=>{slot.innerHTML='<ul>'+d.map(x=>'<li>'+x+'</li>').join('')+'</ul>'}).catch(()=>{if(n<${retries})return setTimeout(()=>go(n+1),200*2**n);${onError}});go(0)</script>`;

test("a page that hides a lasting failure is a confirmed defect", async (t) => {
  const { fails } = await setup(t, {
    "/silent": list("slot.innerHTML=''"),
    "/empty": list("slot.innerHTML='<p>No alerts found</p>'"),
    "/no-retry": list("slot.innerHTML=''", 0),
    "/stuck": list(""),
  });
  const [silent, empty, noRetry, stuck] = await Promise.all(
    ["/silent", "/empty", "/no-retry", "/stuck"].map((path) => fails(path)),
  );
  for (const { report, row } of [silent, empty, noRetry, stuck]) {
    expect(row, row.detail).toMatchObject({ status: "confirmed" });
    expect(row.detail).toContain("Repeated 2 of 2");
    expect(report.status).toBe("confirmed");
    expect(report.defects[0]).toMatchObject({
      cause: "Missing error state",
      examples: ["fails-503"],
    });
  }
  expect(silent.row.network.retries).toBe(2);
  expect(silent.row.detail).toContain("after 2 retries");
  expect(noRetry.row.detail).toContain("not retried");
  expect(existsSync(join(silent.report.dir, silent.row.image))).toBe(true);
  expect(readableScan(silent.report)).toContain("No error message");
}, 90000);

test("pages that handle a lasting failure, or might, are not called defects", async (t) => {
  const { fails } = await setup(t, {
    "/alert": list("slot.innerHTML='<p role=alert>Hoppla</p>'"),
    "/text": list("slot.innerHTML='<p>Could not load alerts</p>'"),
    "/kept": list("", 2, "<ul><li>one</li><li>two</li><li>three</li></ul>"),
    "/other-language": list("slot.innerHTML='<p>Bir hata olustu</p>'"),
    "/polling": list("slot.innerHTML='';setInterval(()=>fetch('/items'),400)"),
  });
  const [alert, text, kept, other, polling, marked] = await Promise.all([
    fails("/alert"),
    fails("/text"),
    fails("/kept"),
    fails("/other-language"),
    fails("/polling"),
    fails("/other-language", { errorMarker: "#slot p" }),
  ]);
  for (const { row } of [alert, text, kept, marked])
    expect(row.status, row.detail).toBe("pass");
  for (const { report, row } of [other, polling]) {
    expect(row.status, row.detail).toBe("review");
    expect(report.defects).toEqual([]);
  }
  expect(JSON.stringify(alert.report)).not.toContain("Hoppla");
  expect(other.row.detail).toContain("errorMarker");
  expect(polling.row.detail).toContain("still sending");
}, 90000);

test("a control and its wrapper are reported once, by a useful name", async (t) => {
  const { browser } = await setup(t, {});
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const cut = (html) =>
    `<div style="overflow:hidden;width:60px;height:60px;position:relative">${html}</div>`;
  await page.setContent(
    "<!doctype html><style>button{width:120px;height:40px;margin-left:80px}</style>" +
      cut(
        `<div role="button" tabindex="0" data-testid="severity-filter" style="width:200px"><button>Jane Doe</button></div>`,
      ) +
      cut(`<button data-testid="user-829-menu">Jane Doe</button>`) +
      cut(`<button id="react">Jane Doe</button>`) +
      `<script>const own=(name,up)=>({type:{name},_debugOwner:up});
document.getElementById("react").__reactFiber$x={_debugOwner:own("Button",own("TooltipTrigger",own("BulkAssignPanel")))}</script>`,
  );
  const g = await page.evaluate(measureControls);
  expect(g.problems.map((p) => p.name)).toEqual([
    "Severity filter (control)",
    expect.stringMatching(/^(Action|Menu) \(button\)$/),
    "Bulk assign panel component (button)",
  ]);
  expect(g.errors).toHaveLength(3);
  expect(g.suppressed["wrapper of a reported control"]).toBe(1);
  expect(JSON.stringify(g)).not.toMatch(/Jane|829/);
});

test("keyboard warnings name the control and survive a list that renders again", async (t) => {
  const { browser } = await setup(t, {});
  const page = await browser.newPage();
  // Focusing a row replaces all rows before it, as a virtual list does.
  await page.setContent(`<!doctype html><button>Search</button>
<div id=l></div><button>Save</button><script>
l.innerHTML=[0,1,2].map(i=>'<div data-index='+i+' style="position:relative;height:40px"><button>Open</button></div>').join('');
l.addEventListener('focusin',e=>{const r=e.target.closest('[data-index]');if(r.dataset.index==='2'){l.firstChild.remove();r.insertAdjacentHTML('beforeend','<i style="position:absolute;inset:0;background:red"></i>')}})</script>`);
  await page.evaluate(measureControls);
  const audit = await focusAudit(page);
  expect(audit.order).toHaveLength(5);
  expect(audit.issues).toEqual([
    "Focus obscured at Open (button) · row 2 · button #3",
  ]);
});

test("a keyboard warning that comes and goes is marked unstable", async (t) => {
  let loads = 0;
  const { browser, project } = await setup(t, {
    "/": () =>
      `<button>Save</button><div style="position:relative;width:120px"><button>Open</button>${loads++ % 2 ? "" : '<i style="position:absolute;inset:0;pointer-events:none"></i>'}</div>
<script>addEventListener('focusin',e=>{const i=document.querySelector('i');if(i&&e.target.textContent==='Open')i.style.pointerEvents='auto'})</script>`,
  });
  const report = await scan(browser, project, {
    path: "/",
    ready: "main",
    profiles: ["desktop"],
    keyboard: true,
  });
  const [row] = report.rows;
  expect(row.keyboard.issues, row.detail).toEqual([]);
  expect(row.keyboard.unstable.join()).toContain("Open (button)");
}, 60000);

test("a common label is the name, and other text is withheld", async (t) => {
  const { browser } = await setup(t, {});
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const own = `n=>{for(const e of document.querySelectorAll('button,a,[aria-haspopup]'))e.__reactFiber$x={_debugOwner:{type:{name:n}}}}`;
  await page.setContent(
    "<!doctype html><style>.cut{overflow:hidden;width:60px;height:50px;position:relative}button,a{display:block;width:120px;height:40px;margin-left:80px}</style>" +
      [
        // A wide wrapper with the same text as the button inside it.
        '<div aria-haspopup="dialog" style="width:900px"><button>Severity <b>3</b></button></div>',
        "<button role=combobox>Last updated</button>",
        "<button>Jane Case</button>",
        "<nav><ul><li><a href=/x9>Threat reports</a></li></ul></nav>",
        "<table><tr><td><button>Failed login alert</button></td></tr></table>",
      ]
        .map((html) => `<div class=cut>${html}</div>`)
        .join("") +
      `<script>(${own})("FilterChip")</script>`,
  );
  const g = await page.evaluate(measureControls);
  expect(g.problems.map((p) => p.name)).toEqual([
    "Severity (button)",
    "Last updated (button)",
    "Filter chip component (button)",
    "Threat reports (a) · list",
    "Filter chip component (button) · list",
  ]);
  expect(JSON.stringify(g)).not.toMatch(/Jane|login/i);
});

test("a real focus trap is still reported", async (t) => {
  const { browser } = await setup(t, {});
  const page = await browser.newPage();
  await page.setContent(
    `<!doctype html><button>Search</button><button id=a>Open</button><button id=b>Close</button><button>Save</button>
<script>b.addEventListener('keydown',e=>{if(e.key==='Tab'){e.preventDefault();a.focus()}})</script>`,
  );
  await page.evaluate(measureControls);
  expect((await focusAudit(page)).issues).toEqual([
    "Possible focus cycle at Open (button) · button #2",
  ]);
});

test("stress text never becomes part of a control name", async (t) => {
  const { browser } = await setup(t, {});
  const page = await browser.newPage();
  const names = async (mode) => {
    await page.setContent(
      "<!doctype html><style>div{overflow:hidden;width:60px;height:50px;position:relative}button,a{position:absolute;left:80px;width:120px;height:40px}</style>" +
        [
          "<button>New <b>Alerts</b></button>",
          "<button role=combobox>SLA Priority</button>",
          '<a href="/x9">IOC Registry</a>',
          "<a href=#main>Skip to main content</a>",
        ]
          .map((html) => `<div>${html}</div>`)
          .join("") +
        "<main id=main></main>",
    );
    if (mode) await page.locator("body").evaluate(stress, mode);
    return (await page.evaluate(measureControls)).problems.map((p) => p.name);
  };
  const expected = [
    "New alerts (button)",
    "SLA priority (button)",
    "IOC registry (a)",
    "Skip to main content (a)",
  ];
  expect(await names()).toEqual(expected);
  for (const mode of ["expand", "unicode", "names"])
    expect(await names(mode), mode).toEqual(expected);
});

test("an empty state with error words does not pass as an error message", async (t) => {
  const show = (html) => list(`slot.innerHTML='${html}'`);
  const { fails } = await setup(t, {
    "/no-failed": show("<p>No failed logins</p>"),
    "/alert-role": show("<p role=alert>No failed logins</p>"),
    "/real": show("<p>No data, the request failed</p>"),
    "/both": show("<p>No failed logins</p><p>Could not load alerts</p>"),
    "/open": show("<p>No failed logins</p><button>Try again</button>"),
  });
  const [noFailed, alertRole, real, both, open] = await Promise.all(
    ["/no-failed", "/alert-role", "/real", "/both", "/open"].map((path) =>
      fails(path),
    ),
  );
  for (const { row, report } of [noFailed, alertRole]) {
    expect(row.status, row.detail).toBe("confirmed");
    expect(report.defects[0].cause).toBe("Missing error state");
  }
  for (const { row } of [real, both])
    expect(row, row.detail).toMatchObject({
      status: "pass",
      recovery: "error-shown",
    });
  expect(open.row.status, open.row.detail).toBe("review");
}, 90000);
