import { expect, test } from "vitest";
import { chromium, firefox, webkit } from "playwright";
import { execute } from "../../dist/packages/reporter/src/index.js";
import { carriesTyped } from "../../dist/packages/reporter/src/interact.js";
import { isAnnounced } from "../../dist/packages/reporter/src/announced.js";
import { setup } from "../helpers/verify.js";

const search = (guard) =>
  `<h1>Orders</h1><input id="q" type="search" aria-label="Search orders"><p id="found" role="status">Type to search</p><script>
let last=0;q.oninput=async()=>{const mine=++last;const d=await fetch("/api/orders?q="+q.value).then(r=>r.json());${guard}found.textContent=d[0].name}</script>`;

test("an old search answer must not replace a newer one", async (t) => {
  const app = await setup(t, {
    "/bad": search(""),
    "/good": search("if(mine===last)"),
    // Pressing Enter starts this one, and it always shows the same thing.
    "/same": `<h1>Orders</h1><form role="search" onsubmit="event.preventDefault();fetch('/api/orders?q='+q.value).then(()=>{found.textContent='Two orders'})"><input id="q" type="search" aria-label="Search"></form><p id="found" role="status"></p>`,
  });
  const [advice, bad, good, same] = await Promise.all([
    app.verify("/bad"),
    app.verify("/bad", "--strict"),
    app.verify("/good", "--strict"),
    app.verify("/same", "--strict"),
  ]);
  expect(advice.verdict).toBe("PASS");
  expect(advice.find("search-1").status).toBe("look-at");
  expect(bad.verdict).toBe("FAIL");
  expect(bad.find("search-1").reason).toContain("Repeated 2 of 2");
  expect(good.verdict).toBe("PASS");
  expect(good.find("search-1").status).toBe("passed");
  expect(same.find("search-1")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining("same result"),
  });
}, 90000);

const article = (expired) =>
  `<div id="app"><h1>Article</h1><form id="f"><textarea name="text" aria-label="Text" required></textarea><button>Publish</button></form><p id="note" role="status"></p></div><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;const text=f.text.value;
const r=await fetch("/api/articles",{method:"POST",body:text});if(r.status===401){${expired};return}
note.textContent=r.ok?"Published":"It could not be published. Try again.";b.disabled=false}</script>`;
const signIn = `app.innerHTML="<h1>Sign in</h1>";history.pushState({},"","/sign-in")`;

test("text survives a session that expires while the page is open", async (t) => {
  const app = await setup(t, {
    "/lost": article(signIn),
    "/left": article(`location.href="/sign-in"`),
    "/kept": article(`sessionStorage.draft=text;` + signIn),
    "/stays": article(
      `note.textContent="Your session has ended. Your text could not be saved.";b.disabled=false`,
    ),
    "/silent": article(`b.disabled=false`),
    "/login": `<h1>Sign in</h1><form id="f"><input name="email" type="email" aria-label="Email" required><input type="password" aria-label="Password" required><button>Sign in</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;const r=await fetch("/api/login",{method:"POST"});note.textContent=r.ok?"Welcome":"Signing in failed.";b.disabled=false}</script>`,
  });
  const [lost, left, kept, stays, silent, login] = await Promise.all(
    ["/lost", "/left", "/kept", "/stays", "/silent", "/login"].map((p) =>
      app.verify(p, "--strict"),
    ),
  );
  for (const result of [lost, left])
    expect(result.find("form-1-session")).toMatchObject({
      status: "broke",
      reason: expect.stringContaining("without keeping what the user entered"),
    });
  expect(silent.find("form-1-session")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("no error message"),
  });
  for (const result of [kept, stays]) {
    expect(result.find("form-1-session").status).toBe("passed");
    expect(result.verdict).toBe("PASS");
  }
  // Wrong credentials also answer with 401. That is not an expired session.
  expect(login.find("form-1-failed").status).toBe("passed");
  expect(login.find("form-1-session")).toBeUndefined();
  expect(app.writes).toEqual([]);
}, 120000);

const more = (after) =>
  `<h1>Events</h1><ul id="list"></ul><p id="note" role="status"></p><button id="b">Show more</button><script>
b.onclick=async()=>{b.disabled=true;try{const d=await fetch("/api/events").then(r=>r.json());list.innerHTML+="<li>"+d[0].name;b.disabled=false}catch{note.textContent="Could not load more events.";${after}}}</script>`;

test("a page works again after the connection was lost", async (t) => {
  const app = await setup(t, {
    "/bad": more(""),
    "/good": more("b.disabled=false"),
    "/auto": more(
      `addEventListener("online",()=>{b.disabled=false;b.click()})`,
    ),
  });
  const [bad, good, auto] = await Promise.all(
    ["/bad", "/good", "/auto"].map((p) => app.verify(p, "--strict")),
  );
  expect(bad.find("#offline")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("without a reload"),
  });
  expect(good.find("#offline").status).toBe("passed");
  expect(auto.find("#offline").status).toBe("passed");
}, 90000);

const page = (label, color, role) =>
  `<h1>Invite</h1><p style="color:${color}">private-words</p><input ${label}><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" ${label ? 'alt=""' : ""}><div id="slot" ${role}></div><button onclick="load()">Refresh</button><script>
function load(){slot.innerHTML='<p aria-busy="true">Loading</p>';fetch("/api/users").then(r=>{if(!r.ok)throw 1;return r.json()}).then(d=>{slot.innerHTML='<ul data-testid="users"><li>'+d[0].name+"</ul>"}).catch(()=>{slot.textContent="The users could not be loaded."})}load()</script>`;

test("labels, contrast and spoken errors are checked", async (t) => {
  const app = await setup(t, {
    "/bad": page("", "#ccc", ""),
    "/good": page('aria-label="Email"', "#333", 'role="status"'),
  });
  const [advice, bad, good, off] = await Promise.all([
    app.verify("/bad"),
    app.verify("/bad", "--strict"),
    app.verify("/good", "--strict"),
    app.verify("/bad", "--strict", "--no-accessibility"),
  ]);
  expect(advice.verdict).toBe("PASS");
  for (const id of ["#labels", "#contrast", "#announced"]) {
    expect(advice.find(id).status, id).toBe("look-at");
    expect(bad.find(id).status, id).toBe("broke");
    expect(good.find(id).status, id).toBe("passed");
    expect(off.find(id), id).toBeUndefined();
  }
  expect(bad.find("#contrast").reason).toContain("p #cccccc on #ffffff");
  expect(bad.find("#labels").reason).toContain("2 places");
  expect(JSON.stringify(bad)).not.toContain("private-words");
  expect(good.verdict).toBe("PASS");
  expect(off.verdict).toBe("PASS");
}, 90000);

test("an error next to the focused field counts as spoken", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const tab = await browser.newPage();
  const spoken = async (html, focus) => {
    await tab.setContent(html);
    if (focus) await tab.locator("input").focus();
    return tab.evaluate(isAnnounced, ["It failed"]);
  };
  expect(await spoken("<p>It failed</p>")).toBe(false);
  expect(await spoken("<p>Fine</p>")).toBeUndefined();
  expect(await spoken('<div aria-live="off"><p>It failed</p></div>')).toBe(
    false,
  );
  expect(
    await spoken('<div aria-live="polite"><p>It <b>failed</b></p></div>'),
  ).toBe(true);
  expect(
    await spoken('<input aria-describedby="e"><p id="e">It failed</p>', true),
  ).toBe(true);
  expect(
    await spoken('<input aria-describedby="e"><p id="e">It failed</p>'),
  ).toBe(false);
}, 30000);

test("verify and scan can use another browser", async (t) => {
  const app = await setup(t, { "/bad": search("") });
  const wrong = await app.run("verify", "/bad", "--browser=opera");
  expect(wrong.code).not.toBe(0);
  expect(wrong.stderr).toContain("chromium, firefox or webkit");
  for (const engine of process.env.FC_ALL_BROWSERS ? [firefox, webkit] : []) {
    const name = "--browser=" + engine.name();
    const result = await app.verify("/bad", "--strict", name);
    expect(result.find("search-1").status, name).toBe("broke");
    expect(result.find("#desktop").status, name).toBe("passed");
    const scan = await app.run("scan", "/bad", "--depth=quick", name);
    expect(scan.code, scan.stdout + scan.stderr).toBe(0);
  }
}, 180000);

test("a scenario waits for its text and notices a late change", async (t) => {
  const page = (after) =>
    `<button id="b">Save</button><p id="note">Saving</p><script>b.onclick=()=>fetch("/api/save",{method:"POST"}).then(()=>{${after}})</script>`;
  const app = await setup(t, {
    "/slow": page(`setTimeout(()=>{note.textContent="Saved"},400)`),
    "/changes": page(
      `note.textContent="Saved";setTimeout(()=>{note.textContent="Lost"},150)`,
    ),
  });
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const run = (path) =>
    execute(browser, app.origin, {
      name: "text",
      path,
      requests: [
        {
          id: "save",
          method: "POST",
          url: "/api/save",
          response: { kind: "json", body: {} },
        },
      ],
      steps: [
        { op: "click", selector: "#b" },
        { op: "hold", id: "save" },
        { op: "release", id: "save" },
      ],
      expect: { selector: "#note", text: "Saved" },
    });
  const [slow, changes] = await Promise.all([run("/slow"), run("/changes")]);
  expect(slow.status).toBe("pass");
  expect(changes).toMatchObject({ status: "fail", actual: "Lost" });
}, 30000);

const note = (send) =>
  `<form id="f"><label>Name <input name="name"></label><button>Save</button></form><p id="note" role="status"></p><script>
const post=(url,body)=>fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(r=>{if(!r.ok)throw Error();return r.json()});
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;try{${send};note.textContent="Saved"}catch{note.textContent="The name could not be saved."}b.disabled=false}</script>`;
test("a form must send what was typed", async (t) => {
  const { verify, writes } = await setup(t, {
    "/empty": note(`await post("/api/names",{})`),
    "/full": note(`await post("/api/names",{name:f.elements.name.value})`),
    "/later": note(
      `const made=await post("/api/names",{});await post("/api/names/"+made.id,{name:f.elements.name.value})`,
    ),
  });
  const [empty, later, advice] = await Promise.all([
    verify("/empty", "--strict"),
    verify("/later", "--strict"),
    verify("/empty"),
  ]);
  expect(empty.find("form-1-sent")).toMatchObject({ status: "broke" });
  expect(empty.find("form-1-sent").reason).not.toContain("Test entry");
  expect(later.find("form-1-sent")).toMatchObject({ status: "passed" });
  expect(advice.find("form-1-sent")).toMatchObject({ status: "look-at" });
  expect(writes).toEqual([]);
}, 120000);
test("typed text is found in every common kind of request", () => {
  const typed = ["test@example.com", "Test entry", "1", "2030-01-15"];
  const check = (body, url = "http://x/api", values = typed) =>
    carriesTyped([{ url, body }], values);
  expect(check('{"text":"Test entry"}')).toBe(true);
  expect(check("a=1&text=Test+entry")).toBe(true);
  expect(check("email=test%40example.com")).toBe(true);
  expect(check(null, "http://x/api?t=Test%20entry")).toBe(true);
  expect(
    check('{"phone":"+1 (555) 010-0123"}', undefined, ["5550100123"]),
  ).toBe(true);
  expect(check("{}")).toBe(false);
  expect(check(null)).toBe(false);
  expect(carriesTyped([{ url: "http://x/api" }], typed)).toBe(undefined);
  // An encrypted body, or only values that apps rewrite, cannot tell.
  expect(check('{"data":"' + "aB3".repeat(20) + '"}')).toBe(undefined);
  expect(check("{}", undefined, ["1", "2030-01-15", "Test-pass-123"])).toBe(
    undefined,
  );
});
