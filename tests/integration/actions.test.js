import { expect, test } from "vitest";
import { setup } from "../helpers/verify.js";

const post = `const post=url=>fetch(url,{method:"POST",body:"{}"}).then(r=>{if(!r.ok)throw Error()});`;
const row = (code) =>
  `<p id="row">Friday 19:00 <button id="x">Delete booking</button></p><p id="note" role="status"></p><script>${post}x.onclick=async()=>{${code}}</script>`;
const undo = `row.hidden=false;note.textContent="The booking could not be deleted."`;

test("a button must take back its change when the request fails", async (t) => {
  const { verify, writes } = await setup(t, {
    "/bad": row(`row.hidden=true;await post("/api/delete").catch(()=>{})`),
    "/good": row(
      `row.hidden=true;await post("/api/delete").catch(()=>{${undo}})`,
    ),
    "/asks": row(
      `if(!confirm("Sure?"))return;row.hidden=true;await post("/api/delete").catch(()=>{})`,
    ),
    "/dialog":
      row(`d.showModal()`) +
      `<dialog id="d"><p>Sure?</p><button>Keep</button><button id="y">Delete</button></dialog><script>y.onclick=async()=>{d.close();row.hidden=true;await post("/api/delete").catch(()=>{})}</script>`,
    "/nothing": row(`note.textContent="Not possible"`),
  });
  const [bad, good, asks, dialog, nothing] = await Promise.all(
    ["/bad", "/good", "/asks", "/dialog", "/nothing"].map((p) =>
      verify(p, "--strict"),
    ),
  );
  for (const found of [bad, asks, dialog])
    expect(found.find("#action-")).toMatchObject({
      status: "broke",
      reason: expect.stringContaining("as if it had worked"),
    });
  expect(good.find("#action-")).toMatchObject({ status: "passed" });
  expect(good.verdict).toBe("PASS");
  expect(nothing.find("#action-")).toBeUndefined();
  expect(writes).toEqual([]);
}, 120000);

const dialogForm = (guard) =>
  `<button id="add">New user</button><dialog id="d"><form id="f"><label>Name <input name="name" required></label><button>Create</button></form><p id="note" role="status"></p></dialog><script>
add.onclick=()=>d.showModal();f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");${guard}
try{const r=await fetch("/api/users",{method:"POST",body:new URLSearchParams(new FormData(f))});if(!r.ok)throw Error();note.textContent="Created"}catch{note.textContent="The user could not be created."}b.disabled=false}</script>`;
test("a form in a dialog is tested like any other form", async (t) => {
  const { verify, writes } = await setup(t, {
    "/twice": dialogForm(""),
    "/once": dialogForm("if(b.disabled)return;b.disabled=true;"),
  });
  const [twice, once, advice] = await Promise.all([
    verify("/twice", "--strict"),
    verify("/once", "--strict"),
    verify("/twice"),
  ]);
  expect(twice.find("form-1-double")).toMatchObject({ status: "broke" });
  expect(twice.find("form-1-double").id).toContain("#dialog-");
  expect(once.find("form-1-double")).toMatchObject({ status: "passed" });
  expect(once.verdict).toBe("PASS");
  expect(advice.verdict).toBe("PASS");
  expect(writes).toEqual([]);
}, 120000);

const users = (first, after = "") =>
  `<div id="slot">${first}</div><script>fetch("/api/users").then(r=>r.json()).then(d=>{slot.innerHTML=${after ? JSON.stringify(after) : `"<ul><li>"+d[0].name+"</li></ul>"`}}).catch(()=>{slot.innerHTML='<p role="alert">Could not load the users.</p>'})</script>`;
test("a page must not say that it is empty while it loads", async (t) => {
  const { verify } = await setup(t, {
    "/flash": users("<p>No users</p>"),
    "/busy": users('<p aria-busy="true">Loading</p>'),
    "/text": users("<p>Loading users</p>"),
    // It is empty in the end as well, so nothing wrong was said.
    "/empty": users("<p>No users</p>", "<p>No users</p>"),
  });
  const [flash, ...correct] = await Promise.all(
    ["/flash", "/busy", "/text", "/empty"].map((p) => verify(p, "--strict")),
  );
  expect(flash.find("#empty")).toMatchObject({ status: "broke" });
  for (const page of correct)
    expect(page.find("#empty")).toMatchObject({ status: "passed" });
}, 120000);

test("controls that only work with a mouse are found", async (t) => {
  const style = "<style>.c{cursor:pointer}</style>";
  const { verify } = await setup(t, {
    "/span": `${style}<button>Invite</button> <span id="x" class="c">Edit roles for Paris</span><script>x.addEventListener("click",()=>{})</script>`,
    "/fine": `${style}<button>Invite</button>
<div class="c" id="card"><a href="/span">Open the card</a></div>
<span class="c" id="key" role="button" tabindex="0">Edit</span>
<label class="c" id="label"><input type="checkbox"> Remember</label>
<p class="c">Only looks clickable</p><p id="plain">Has a listener</p>
<script>for(const e of [card,key,label,plain])e.addEventListener("click",()=>{})</script>`,
  });
  const [span, fine] = await Promise.all([
    verify("/span", "--strict"),
    verify("/fine", "--strict"),
  ]);
  expect(span.find("#keyboard")).toMatchObject({ status: "broke" });
  expect(span.find("#keyboard").reason).not.toContain("Paris");
  expect(fine.find("#keyboard")).toMatchObject({ status: "passed" });
}, 60000);

const closed = (left) =>
  `<button>Skip</button><rate-us></rate-us><script>
customElements.define("rate-us",class extends HTMLElement{connectedCallback(){this.attachShadow({mode:"closed"}).innerHTML='<style>div{position:relative;height:60px}button{width:120px;height:48px}span{position:absolute;left:${left};top:0;width:120px;height:48px;background:#fd5}</style><div><button>Rate</button><span>New</span></div>';window.seen=this.shadowRoot}});
if(document.querySelector("rate-us").shadowRoot)throw Error("The page can see the difference")</script>`;
test("controls in closed web components are measured", async (t) => {
  const { verify } = await setup(t, {
    "/covered": closed("0"),
    "/clear": closed("130px"),
  });
  const [covered, clear] = await Promise.all([
    verify("/covered", "--strict"),
    verify("/clear", "--strict"),
  ]);
  expect(covered.verdict).toBe("FAIL");
  expect(covered.find("#desktop").reason).toContain("blocked");
  expect(clear.verdict).toBe("PASS");
}, 60000);
