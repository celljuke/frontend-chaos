import { expect, test } from "vitest";
import { setup } from "../helpers/verify.js";

const area = (style, script = "", count = 40) =>
  `<h1>Room</h1><div id="box" tabindex="0" role="log" aria-label="Messages" style="height:200px;overflow:auto;${style}">${Array.from({ length: count }, (_, i) => `<p>Message ${i}</p>`).join("")}</div><script>${script}</script>`;
test("an area must scroll to both ends", async (t) => {
  const { verify } = await setup(t, {
    "/stuck": area(
      "",
      "box.onscroll=()=>{if(box.scrollTop>300)box.scrollTop=300}",
    ),
    "/fine": area(""),
    // Chats often start at the bottom and count backwards.
    "/reversed": area("display:flex;flex-direction:column-reverse"),
    "/endless": area(
      "",
      `box.onscroll=()=>{if(box.scrollTop+box.clientHeight>box.scrollHeight-20)for(let i=0;i<20;i++)box.append(Object.assign(document.createElement("p"),{textContent:"More"}))}`,
    ),
  });
  const [stuck, fine, reversed, endless] = await Promise.all(
    ["/stuck", "/fine", "/reversed", "/endless"].map((p) =>
      verify(p, "--strict"),
    ),
  );
  expect(stuck.find("#scroll")).toMatchObject({ status: "broke" });
  expect(fine.find("#scroll")).toMatchObject({ status: "passed" });
  expect(reversed.find("#scroll")).toMatchObject({ status: "passed" });
  expect(endless.find("#scroll")).toBeUndefined();
}, 120000);

const twoFields = (script) =>
  `<h1>New project</h1><label>License <select id="a"><option value="">None<option>MIT</select></label><label>Code <input id="b"></label><script>${script}</script>`;
test("a field must let the focus go", async (t) => {
  const { verify } = await setup(t, {
    "/trap": twoFields("a.onblur=()=>{if(a.value)setTimeout(()=>a.focus())}"),
    "/fine": twoFields(""),
    // The value is wrong, and the page says so.
    "/invalid": twoFields(
      `b.onblur=()=>{if(b.value&&!/^\\d+$/.test(b.value)){b.setAttribute("aria-invalid","true");setTimeout(()=>b.focus())}}`,
    ),
  });
  const [trap, fine, invalid] = await Promise.all(
    ["/trap", "/fine", "/invalid"].map((p) => verify(p, "--strict")),
  );
  expect(trap.find("#focus")).toMatchObject({ status: "broke" });
  expect(fine.find("#focus")).toMatchObject({ status: "passed" });
  expect(invalid.find("#focus")).toMatchObject({ status: "passed" });
}, 120000);

const users = ({ list = true, add = "", url = "/api/users", ok = "r.ok" }) =>
  `<h1>Users</h1><ul id="list"></ul><form id="f"><label>Name <input name="name" required></label><button>Create</button></form><p id="note" role="alert"></p><script>
const show=()=>fetch("/api/users").then(r=>r.json()).then(d=>{list.replaceChildren(...d.map(u=>Object.assign(document.createElement("li"),{textContent:u.name})))});
${list ? "show();" : ""}
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;note.textContent="";
try{const r=await fetch("${url}",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(${url === "/graphql" ? `{query:"mutation A($name:String){add(name:$name){id}}",variables:{name:f.elements.name.value}}` : "{name:f.elements.name.value}"})});
if(r.status>=500)throw Error();const d=await r.json();if(!(${ok}))throw Error();${add}note.textContent="Created"}catch{note.textContent="The user could not be created."}b.disabled=false}</script>`;
test("a new entry must show without a reload", async (t) => {
  const { verify, writes } = await setup(t, {
    "/reload": users({}),
    "/again": users({ add: "await show();" }),
    "/no-list": users({ list: false }),
    "/live": users({}) + `<script>new EventSource("/events")</script>`,
  });
  const [reload, again, noList, live] = await Promise.all(
    ["/reload", "/again", "/no-list", "/live"].map((p) =>
      verify(p, "--strict"),
    ),
  );
  expect(reload.find("-added")).toMatchObject({ status: "broke" });
  expect(again.find("-added")).toMatchObject({ status: "passed" });
  // Nothing on the page says that the entry belongs there.
  expect(noList.find("-added")).toBeUndefined();
  // The server would announce the entry.
  expect(live.find("-added")).toBeUndefined();
  expect(writes).toEqual([]);
}, 120000);

test("refused values must not look like a success", async (t) => {
  const { verify, writes } = await setup(t, {
    "/ignores": users({ ok: "true", list: false }),
    "/reads": users({ list: false }),
    "/graphql": users({ ok: "true", url: "/graphql", list: false }),
    "/graphql-reads": users({ ok: "!d.errors", url: "/graphql", list: false }),
  });
  const [ignores, reads, graphql, graphqlReads] = await Promise.all(
    ["/ignores", "/reads", "/graphql", "/graphql-reads"].map((p) =>
      verify(p, "--strict"),
    ),
  );
  for (const found of [ignores, graphql])
    expect(found.find("-rejected")).toMatchObject({ status: "broke" });
  for (const found of [reads, graphqlReads])
    expect(found.find("-rejected")).toMatchObject({ status: "passed" });
  expect(writes).toEqual([]);
}, 120000);

test("an app that answers with a flag can say no with status 200", async (t) => {
  const page = (check) =>
    users({ ok: check, list: false }) +
    `<script>fetch("/api/state").then(r=>r.json())</script>`;
  const { verify } = await setup(t, {
    "/ignores": page("r.ok"),
    "/reads": page("r.ok&&d.ok"),
  });
  const [ignores, reads] = await Promise.all([
    verify("/ignores", "--strict"),
    verify("/reads", "--strict"),
  ]);
  expect(ignores.find("-rejected")).toMatchObject({ status: "broke" });
  expect(reads.find("-rejected")).toMatchObject({ status: "passed" });
}, 120000);
