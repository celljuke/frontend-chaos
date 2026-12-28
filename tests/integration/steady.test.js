// The same problem must be found in every run, also when the page is slow.
import { expect, test } from "vitest";
import { fellToZero } from "../../dist/packages/reporter/src/recovery.js";
import { isEmptyState } from "../../dist/packages/ui/src/index.js";
import { setup } from "../helpers/verify.js";

// The page starts late, and its list needs an answer from another request.
const late = (start, end) => `<h1>Orders</h1><div id="list"></div><script>
fetch("/api/me").catch(() => {});
setTimeout(() => {
  list.innerHTML = ${JSON.stringify(start)};
  fetch("/api/items").then((r) => r.json()).then((d) => setTimeout(() => { list.innerHTML = ${JSON.stringify(end)}; }, 1200));
}, 1600);</script>`;
const items = '<ul id="items"><li>Item one</li></ul>';

test("text that denies the data is found on a page that starts late", async (t) => {
  const { verify } = await setup(t, {
    "/bad": late("<p>No orders found</p>", items),
    "/good": late('<p aria-busy="true">Loading</p>', items),
    "/true": late("<p>No orders found</p>", "<p>No orders found</p>"),
  });
  const [bad, good, honest] = await Promise.all(
    ["/bad", "/good", "/true"].map((p) => verify(p, "--strict")),
  );
  expect(bad.find("#empty")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("while the data was still loading"),
  });
  expect(good.find("#empty")).toMatchObject({ status: "passed" });
  expect(honest.find("#empty")).toMatchObject({ status: "passed" });
}, 120000);

test("a form that opens late is tested, and forms beyond the limit are named", async (t) => {
  const form = (i) =>
    `<form id="f${i}"><label>Name ${i} <input name="name${i}"></label><button>Save</button></form>`;
  const { verify } = await setup(t, {
    "/late": `<h1>Flows</h1><button id="b">Edit name</button><div id="slot"></div><script>
b.onclick = () => setTimeout(() => {
  slot.innerHTML = '${form(1)}<p id="note" role="alert"></p>';
  f1.onsubmit = async (e) => { e.preventDefault(); const r = await fetch("/api/save", { method: "POST", body: f1.name1.value }).catch(() => ({})); f1.name1.value = ""; note.textContent = r.ok ? "Saved" : "Could not save. Try again."; };
}, 1500);</script>`,
    "/many": [1, 2, 3, 4, 5].map(form).join(""),
  });
  const [slow, many] = await Promise.all([verify("/late"), verify("/many")]);
  expect(slow.find("form-1-failed")).toMatchObject({
    reason: expect.stringContaining("what the user entered was gone"),
  });
  expect(many.find("#forms")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining("2 more were found and not tested"),
  });
}, 120000);

test("a save that the page sends by itself is not blamed on a button", async (t) => {
  const { verify } = await setup(t, {
    // The button opens a menu, and the page saves something every second.
    "/auto": `<h1>Orders</h1><button id="b">Edit view</button><div id="menu"></div><script>
b.onclick = () => { menu.innerHTML = "<p>Columns</p><p>Rows</p>"; };
setTimeout(() => setInterval(() => fetch("/api/autosave", { method: "POST", body: "{}" }).catch(() => {}), 1000), 2500);</script>`,
    // The same address for the button and for the automatic save.
    "/form": `<h1>Note</h1><form id="f"><label>Name <input name="name"></label><button>Save note</button></form><p id="note" role="alert"></p><script>
const send = (body) => fetch("/api/notes", { method: "POST", body });
f.onsubmit = async (e) => { e.preventDefault(); const r = await send(f.name.value).catch(() => ({})); note.textContent = r.ok ? "Saved" : "Could not save. Try again."; };
setInterval(() => send("draft").catch(() => {}), 1500);</script>`,
  });
  const [auto, form] = await Promise.all([verify("/auto"), verify("/form")]);
  expect(auto.find("#action-")).toBeUndefined();
  expect(form.find("form-1-failed")).toMatchObject({ status: "passed" });
}, 120000);

test("a tab that stays empty after a failure never passes", async (t) => {
  const tab = (show, fail) => `<h1>Case</h1><div role="tablist">
<button role="tab" aria-selected="true">Details</button><button role="tab" aria-selected="false" id="b">Files</button></div><div id="slot"></div><script>
b.onclick = () => { slot.innerHTML = ""; fetch("/api/files").then((r) => { if (!r.ok) throw 1; return r.json(); }).then((d) => setTimeout(() => { ${show} }, 900)).catch(() => { ${fail} }); };</script>`;
  const list = 'slot.innerHTML = "<ul><li>Report one</li></ul>";';
  const { verify } = await setup(t, {
    "/silent": tab(list, ""),
    "/told": tab(
      list,
      "slot.innerHTML = '<p role=\"alert\">Could not load the files. Try again.</p>'",
    ),
    "/same": tab("", ""),
  });
  const [silent, told, same] = await Promise.all(
    ["/silent", "/told", "/same"].map((p) => verify(p, "--strict")),
  );
  expect(silent.find("#click-")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("no data and no error"),
  });
  expect(told.find("#click-")).toMatchObject({ status: "passed" });
  expect(same.find("#click-")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining("showed nothing new"),
  });
}, 120000);

// Says some time after the start that a service cannot be reached.
const notice = (ms, line) =>
  `<p id="live"></p><script>setTimeout(() => { live.textContent = "${line}"; }, ${ms});</script>`;
const joins = `<script>setInterval(() => fetch("/api/liveblocks-auth", { method: "POST", body: "{}" }).catch(() => {}), 300);</script>`;

test("a notice about something else is no error message", async (t) => {
  const tab = (fail) => `<h1>Case</h1><div role="tablist">
<button role="tab" aria-selected="true">Details</button><button role="tab" aria-selected="false" id="b">Files</button></div><div id="slot"></div><script>
b.onclick = () => { fetch("/api/files").then((r) => { if (!r.ok) throw 1; slot.innerHTML = "<ul><li>Report one</li></ul>"; }).catch(() => { ${fail} }); };</script>`;
  const offline = "Live editing is unavailable, so editing is paused";
  const { verify } = await setup(t, {
    "/silent": tab("") + notice(3500, offline),
    // It comes only after the click, also when nothing fails.
    "/clicked":
      tab("") +
      `<p id="live"></p><script>b.addEventListener("click", () => setTimeout(() => { live.textContent = "${offline}"; }, 1500));</script>`,
    // The tab shows the same words as the notice.
    "/twice": tab(`slot.textContent = "${offline}"`) + notice(3500, offline),
    "/told":
      tab('slot.textContent = "Could not load the files"') +
      notice(3500, offline),
  });
  const [silent, clicked, twice, told] = await Promise.all(
    ["/silent", "/clicked", "/twice", "/told"].map((p) =>
      verify(p, "--strict"),
    ),
  );
  for (const found of [silent, clicked])
    expect(found.find("#click-")).toMatchObject({
      status: "broke",
      reason: expect.stringContaining("no data and no error"),
    });
  for (const found of [twice, told])
    expect(found.find("#click-")).toMatchObject({ status: "passed" });
}, 120000);

test("a page that joins a live service still gets its own form tested", async (t) => {
  const form = (send, fail) =>
    `<h1>Alert</h1><form id="f"><label>Name <input name="name"></label><button>Save</button></form><p id="note"></p><script>
let on; f.onsubmit = (e) => { e.preventDefault(); if (on) return; on = true; setTimeout(async () => { const r = await fetch("/api/${send}", { method: "POST", body: ${send === "ping" ? '"{}"' : "f.name.value"} }).catch(() => ({})); on = false; if (!r.ok) note.textContent = "${fail}"; }, 400); };</script>`;
  const { verify } = await setup(t, {
    "/good": form("alerts", "Could not save. Try later.") + joins,
    // The notice comes, but nothing says that the save failed.
    "/silent":
      form("alerts", "") + joins + notice(3500, "Live editing is unavailable"),
    // Its request cannot be told apart from one that the page sends itself.
    "/mixed":
      form("ping", "") +
      `<script>setInterval(() => fetch("/api/ping", { method: "POST", body: "{}" }).catch(() => {}), 500);</script>`,
  });
  const [good, silent, mixed] = await Promise.all(
    ["/good", "/silent", "/mixed"].map((p) => verify(p, "--strict")),
  );
  for (const name of ["failed", "sent", "double"])
    expect(good.find("form-1-" + name)).toMatchObject({ status: "passed" });
  expect(silent.find("form-1-sent")).toMatchObject({ status: "passed" });
  expect(["broke", "look-at"]).toContain(silent.find("form-1-failed").status);
  expect(mixed.find("form-1-failed")).toBeUndefined();
  expect(mixed.find("form-1")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining("not tested"),
  });
}, 120000);

test("a count that falls to 0 is told apart from other numbers", () => {
  expect(fellToZero(["3 files"], ["0 files"])).toBe(true);
  expect(fellToZero(["12"], ["0"])).toBe(true);
  expect(fellToZero(["2 of 5 done"], ["2 of 0 done"])).toBe(true);
  for (const [good, after] of [
    ["3 files", "4 files"],
    ["0 files", "0 files"],
    ["0 of 5 done", "0 of 6 done"],
    ["Updated 2 minutes ago", "Updated 0 minutes ago"],
    ["at 10:05", "at 10:00"],
    ["Version 1.2", "Version 1.0"],
    ["Rate 3", "Price 0"],
  ])
    expect(fellToZero([good], [after]), good).toBe(false);
});

test("a sentence that there is nothing counts as an empty list", () => {
  for (const line of [
    "There is no observable to display",
    "There is no TTP to display.",
    "There's no file to show",
    "There’s nothing to see here",
    "There are no comments",
    "There are currently no open tasks",
    "No tasks to display",
  ])
    expect(isEmptyState(line), line).toBe(true);
  for (const line of [
    "There is no internet connection",
    "There is no answer from the server",
    "There are no servers that respond",
    "There was an error, so there is nothing to show",
    "There is no way to show this. Loading failed",
    "There are three files to display",
  ])
    expect(isEmptyState(line), line).toBe(false);
});

test("a failure that looks like an empty list never passes", async (t) => {
  const load = (ok, bad) =>
    `fetch("/api/files").then((r) => { if (!r.ok) throw 1; slot.innerHTML = "${ok}"; }).catch(() => { slot.innerHTML = "${bad}"; });`;
  const tab = (ok, bad) => `<h1>Alert</h1><div role="tablist">
<button role="tab" aria-selected="true">Details</button><button role="tab" aria-selected="false" id="b">Files</button></div><div id="slot"></div><script>b.onclick = () => { ${load(ok, bad)} };</script>`;
  const nothing = "<h2>Files</h2><p>Nothing to display</p>";
  const error = "<p role='alert'>Could not load the files</p>";
  const { verify } = await setup(t, {
    "/empty": tab(nothing, nothing),
    "/sentence": tab(
      "<p>There is no entry to display</p>",
      "<p>There is no entry to display</p>",
    ),
    "/told": tab(nothing, error),
    "/zero": tab("<p>3 files</p>", "<p>0 files</p>"),
    "/page": `<h1>Files</h1><button>Go</button><div id="slot"></div><script>${load("<p>3 files</p>", "<p>0 files</p>")}</script>`,
  });
  const [empty, sentence, told, zero, page] = await Promise.all(
    ["/empty", "/sentence", "/told", "/zero", "/page"].map((p) =>
      verify(p, "--strict"),
    ),
  );
  for (const found of [empty, sentence])
    expect(found.find("#click-")).toMatchObject({
      status: "look-at",
      reason: expect.stringContaining("the same as when the request works"),
    });
  expect(told.find("#click-")).toMatchObject({ status: "passed" });
  expect(zero.find("#click-")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("showed 0"),
  });
  expect(page.find("#failed-")).toMatchObject({
    status: "not-checked",
    reason: expect.stringContaining("showed 0"),
  });
}, 120000);
