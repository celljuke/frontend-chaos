// The same problem must be found in every run, also when the page is slow.
import { expect, test } from "vitest";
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
