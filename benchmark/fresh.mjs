// 24 bugs from public bug reports of 12 open source apps, rebuilt as small
// pages. None of our checks was built on them. See fresh.md for the rules.
// Every page keeps its own data, so one tester never sees what another did.
import { createServer } from "node:http";

const list = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
const github = "https://github.com/";

// `works` uses the page like a person would. It is true only without the bug.
export const bugs = [
  {
    id: "prefilled-slot",
    source: github + "calcom/cal.diy/issues/30707",
    bug: "Clicking a free time slot does nothing. Nothing is booked and no message appears",
    title: "Book a call",
    data: { bookings: [] },
    page: (
      fixed,
    ) => `<h1>Book a call</h1><p>You book as Ada Byron, ada@example.com. Choose a time to book it right away.</p><div id="slots"></div><div id="note"></div><script>
const skipForm=true;
for(const time of ["09:00","10:30","14:00"])slots.append(h("button",{onclick:e=>{
${fixed ? "" : "if(skipForm)return;"}
act(e.target,async()=>{await api("bookings",{name:"Ada Byron",email:"ada@example.com",time});slots.hidden=true;say(note,"Your call at "+time+" is booked.")},note,"The call could not be booked. Try again.")}},time))</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "09:00" }).click();
      return shown(page, "is booked");
    },
  },
  {
    id: "free-slot",
    source: github + "calcom/cal.diy/issues/20079",
    bug: "Choosing a time slot that is free says that it is unavailable, and it cannot be confirmed",
    title: "Choose a time",
    data: {
      slots: [
        { id: 1, time: "09:00", free: true },
        { id: 2, time: "10:00", free: false },
        { id: 3, time: "11:00", free: true },
      ],
      bookings: [],
    },
    page: (
      fixed,
    ) => `<h1>Choose a time</h1><div id="slot"></div><div id="note"></div><button id="ok" disabled>Confirm</button><script>
let chosen;load(slot,()=>api("slots"),all=>all.map(s=>h("button",{disabled:!s.free,ariaPressed:"false",onclick:e=>{
chosen=s;for(const b of slot.querySelectorAll("button"))b.ariaPressed=String(b===e.target);
const taken=all.filter(x=>!x.free).map(x=>x.${fixed ? "id" : "free"});
const bad=${fixed ? "taken.includes(s.id)" : "taken.length>0"};ok.disabled=bad;say(note,bad?"Unavailable timeslot":s.time+" is chosen.")}},s.time+(s.free?" free":" taken"))));
ok.onclick=()=>act(ok,async()=>{await api("bookings",{slot:chosen.id});slot.hidden=ok.hidden=true;say(note,"Your booking at "+chosen.time+" is confirmed.")},note,"The booking failed. Try again.")</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "09:00" }).click();
      await page
        .getByRole("button", { name: "Confirm" })
        .click({ timeout: 1000 });
      return shown(page, "is confirmed");
    },
  },
  {
    id: "edit-dialog",
    source: github + "mattermost/mattermost/issues/10771",
    bug: "Selecting text in the edit dialog closes it and loses the edit when the mouse is released outside the dialog",
    title: "Team chat",
    data: { messages: [{ id: 1, text: "The meeting starts at nine." }] },
    page: (
      fixed,
    ) => `<h1>Team chat</h1><div id="slot"></div><div id="note"></div><dialog id="d" aria-label="Edit message"><form id="f"><label>Message <textarea name="text" rows="4" cols="40" required></textarea></label><button>Save</button> <button type="button" id="no">Cancel</button></form></dialog><script>
let now;const show=()=>load(slot,()=>api("messages"),all=>all.map(m=>h("p",{},m.text+" ",h("button",{onclick:()=>{now=m;f.text.value=m.text;d.showModal()}},"Edit"))));show();
no.onclick=()=>d.close();
${fixed ? "" : `d.addEventListener("mouseup",e=>{const b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)d.close()});`}
f.onsubmit=e=>{e.preventDefault();act(f.querySelector("button"),async()=>{await api("messages/"+now.id,{text:f.text.value},"PATCH");d.close();show();say(note,"The message is saved.")},note,"The message could not be saved.",f)}</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "Edit" }).click();
      const box = page.locator("textarea");
      await box.fill("A longer text for the meeting");
      const b = await box.boundingBox();
      await page.mouse.move(b.x + b.width - 30, b.y + 12);
      await page.mouse.down();
      await page.mouse.move(b.x - 120, b.y + 12, { steps: 5 });
      await page.mouse.up();
      return box.isVisible();
    },
  },
  {
    id: "ghost-draft",
    source: github + "mattermost/mattermost/issues/24022",
    bug: "After deleting a message, an empty draft stays and the number of drafts is still 1",
    title: "Thread",
    data: { posts: [{ id: 1, text: "Who can review the plan?" }] },
    page: (
      fixed,
    ) => `<h1>Thread</h1><p>Drafts <b id="count">0</b></p><ul id="drafts"></ul><div id="slot"></div><div id="note"></div><script>
const saved={};const draw=posts=>{const all=Object.entries(saved).filter(([,t])=>t);count.textContent=all.length;drafts.replaceChildren(...all.map(([id])=>h("li",{},"Reply to: "+(posts.find(p=>p.id==id)?.text??""))))};
load(slot,()=>api("posts"),posts=>posts.length?posts.map(p=>{const row=h("div",{},h("p",{},p.text),h("label",{},"Reply ",h("textarea",{oninput:e=>{saved[p.id]=e.target.value;draw(posts)}})),
h("button",{onclick:e=>{if(confirm("Delete this message?"))act(e.target,async()=>{await api("posts/"+p.id,undefined,"DELETE");row.replaceWith(h("p",{},"There are no messages."));${fixed ? "delete saved[p.id];" : ""}draw(posts.filter(x=>x!==p));say(note,"The message is deleted.")},note,"The message could not be deleted.")}},"Delete message"));return row}):[h("p",{},"There are no messages.")])</script>`,
    works: async (page) => {
      page.on("dialog", (d) => d.accept());
      await page.locator("textarea").fill("I can");
      await page.getByRole("button", { name: "Delete message" }).click();
      await shown(page, "is deleted");
      return (await page.locator("#count").innerText()) === "0";
    },
  },
  {
    id: "filter-page",
    source: github + "grafana/grafana/issues/118278",
    bug: "Filtering the table while on a later page shows No data although rows match",
    title: "Servers",
    data: {
      servers: list(25, (i) => ({
        id: i,
        name: "server-" + i,
        region: i % 5 ? "Europe" : "Asia",
      })),
    },
    page: (
      fixed,
    ) => `<h1>Servers</h1><label>Region <select id="region"><option>All<option>Europe<option>Asia</select></label><div id="slot"></div><script>
let at=0;load(slot,()=>api("servers"),all=>{const body=h("div");const draw=()=>{const rows=all.filter(r=>region.value==="All"||r.region===region.value),pages=Math.ceil(rows.length/10),part=rows.slice(at*10,at*10+10);
body.replaceChildren(part.length?h("table",{},h("tr",{},h("th",{},"Name"),h("th",{},"Region")),...part.map(r=>h("tr",{},h("td",{},r.name),h("td",{},r.region)))):h("p",{},"No data"),
h("p",{},"Page "+(at+1)+" of "+pages),h("button",{disabled:at===0,onclick:()=>{at--;draw()}},"Previous")," ",h("button",{disabled:at>=pages-1,onclick:()=>{at++;draw()}},"Next"))};
region.onchange=()=>{${fixed ? "at=0;" : ""}draw()};draw();return [body]})</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "Next" }).click();
      await page.getByRole("button", { name: "Next" }).click();
      await page.locator("select").selectOption("Asia");
      return shown(page, "server-5");
    },
  },
  {
    id: "footer-total",
    source: github + "grafana/grafana/issues/135971",
    bug: "The total below the table keeps the old value after switching to another filter with the same number of rows",
    title: "Commits",
    data: {
      commits: [
        ["Ada", 4],
        ["Ada", 6],
        ["Ben", 20],
        ["Ben", 30],
        ["Cleo", 7],
      ].map(([owner, lines], i) => ({ id: i + 1, owner, lines })),
    },
    page: (
      fixed,
    ) => `<h1>Commits</h1><label>Owner <select id="owner"><option>All<option>Ada<option>Ben<option>Cleo</select></label><div id="slot"></div><script>
load(slot,()=>api("commits"),all=>{const table=h("table");let total,size;const draw=()=>{const rows=all.filter(r=>owner.value==="All"||r.owner===owner.value);
if(${fixed ? "true" : "size!==rows.length"}){size=rows.length;total=rows.reduce((n,r)=>n+r.lines,0)}
table.replaceChildren(h("tr",{},h("th",{},"Owner"),h("th",{},"Lines")),...rows.map(r=>h("tr",{},h("td",{},r.owner),h("td",{},r.lines))),h("tr",{},h("th",{},"Total"),h("th",{id:"total"},total)))};
owner.onchange=draw;draw();return [table]})</script>`,
    works: async (page) => {
      await page.locator("select").selectOption("Ada");
      await page.locator("select").selectOption("Ben");
      return (await page.locator("#total").innerText()) === "50";
    },
  },
  {
    id: "new-item",
    source: github + "makeplane/plane/issues/4925",
    bug: "A new item does not appear in the list until the page is reloaded",
    title: "Work items",
    data: { items: [{ id: 1, name: "Write the plan" }] },
    page: (
      fixed,
    ) => `<h1>Work items</h1><form id="f"><label>Name <input name="name" required></label><button>Add</button></form><div id="note"></div><div id="slot"></div><script>
const show=()=>load(slot,()=>api("items"),all=>[h("ul",{},...all.map(i=>h("li",{},i.name)))]);show();
f.onsubmit=e=>{e.preventDefault();act(f.querySelector("button"),async()=>{await api("items",{name:f.elements.name.value});f.reset();${fixed ? "show();" : ""}say(note,"The item is added.")},note,"The item could not be added.")}</script>`,
    works: async (page) => {
      await page.getByLabel("Name").fill("Book a room");
      await page.getByRole("button", { name: "Add" }).click();
      await shown(page, "is added");
      return shown(page, "Book a room");
    },
  },
  {
    id: "open-count",
    source: github + "makeplane/plane/issues/8473",
    bug: "The number of open requests does not change after accepting or declining one",
    title: "Intake",
    data: {
      requests: ["Dark mode", "Export to PDF", "Faster search"].map(
        (name, i) => ({ id: i + 1, name, state: "open" }),
      ),
    },
    page: (
      fixed,
    ) => `<h1>Intake</h1><p>Open <b id="count"></b></p><div id="note"></div><div id="slot"></div><script>
load(slot,()=>api("requests"),all=>{const body=h("div");const draw=()=>{const open=all.filter(r=>r.state==="open");${fixed ? "" : "if(!count.textContent)"}count.textContent=open.length;
body.replaceChildren(...(open.length?open.map(r=>h("p",{},r.name+" ",...["Accept","Decline"].map(a=>h("button",{ariaLabel:a+" "+r.name,onclick:e=>act(e.target,async()=>{await api("requests/"+r.id,{state:a},"PATCH");r.state=a;draw();say(note,r.name+": "+(a==="Accept"?"accepted.":"declined."))},note,"The request could not be changed.")},a)))):[h("p",{},"Every request is answered.")]))};draw();return [body]})</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "Accept Dark mode" }).click();
      await shown(page, "accepted.");
      return (await page.locator("#count").innerText()) === "2";
    },
  },
  {
    id: "side-panel",
    source: github + "directus/directus/issues/9006",
    bug: "The side panel creates an author without a name although the name is required",
    title: "New article",
    data: { authors: [{ id: 1, name: "Ada Byron" }] },
    page: (
      fixed,
    ) => `<h1>New article</h1><p>Authors. Fields with * are required.</p><div id="slot"></div><button id="add">Create new author</button><div id="note"></div>
<dialog id="d" aria-label="New author"><form id="f" novalidate><label>Name * <input name="name" required aria-describedby="hint"></label><p id="hint" role="alert"></p><label>City <input name="city"></label><button>Create</button> <button type="button" id="no">Cancel</button></form></dialog><script>
const show=()=>load(slot,()=>api("authors"),all=>[h("ul",{},...all.map(a=>h("li",{},(a.name||"(no name)")+(a.city?", "+a.city:""))))]);show();
add.onclick=()=>{f.reset();hint.textContent="";d.showModal()};no.onclick=()=>d.close();
f.onsubmit=e=>{e.preventDefault();hint.textContent="";${fixed ? `if(!f.elements.name.value.trim()){hint.textContent="Enter a name.";f.elements.name.focus();return}` : ""}
act(f.querySelector("button"),async()=>{await api("authors",{name:f.elements.name.value,city:f.elements.city.value});d.close();show();say(note,"The author is created.")},note,"The author could not be created.",f)}</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "Create new author" }).click();
      await page.getByRole("button", { name: "Create", exact: true }).click();
      await pause(400);
      return !(await page.getByText("(no name)").count());
    },
  },
  {
    id: "silent-reject",
    source: github + "directus/directus/issues/24710",
    bug: "Saving without an owner is rejected, but the page shows no error and nothing is saved",
    title: "Collection settings",
    data: { settings: [{ id: 1, archive: false, owner: "" }] },
    rejects: (body) =>
      body.owner ? undefined : "Choose an owner before you save.",
    page: (
      fixed,
    ) => `<h1>Collection settings</h1><div id="slot"></div><div id="note"></div><script>
load(slot,()=>api("settings"),([s])=>{const f=h("form",{onsubmit:e=>{e.preventDefault();act(f.querySelector("button"),async()=>{try{await api("settings/1",{archive:f.archive.checked,owner:f.owner.value},"PATCH");say(note,"The settings are saved.")}catch(error){${fixed ? "" : `if(error.answer){console.warn(error.answer);return}`}throw error}},note,"The settings could not be saved.")}},
h("label",{},h("input",{type:"checkbox",name:"archive",checked:s.archive})," Hide archived items"),
h("label",{},"Owner ",h("select",{name:"owner"},h("option",{value:""},"Nobody"),h("option",{},"Ada"),h("option",{},"Ben"))),h("button",{},"Save"));f.owner.value=s.owner;return [f]})</script>`,
    works: async (page) => {
      await page.getByLabel("Hide archived items").check();
      await page.getByRole("button", { name: "Save" }).click();
      return shown(page, "Choose an owner");
    },
  },
  {
    id: "stale-cell",
    source: github + "nocodb/nocodb/issues/5098",
    bug: "Text typed in a row also shows in the same row of the next page",
    title: "Contacts",
    data: {
      contacts: list(10, (i) => ({ id: i, name: "Contact " + i, note: "" })),
    },
    page: (
      fixed,
    ) => `<h1>Contacts</h1><div id="slot"></div><div id="note"></div><script>
load(slot,()=>api("contacts"),all=>{let at=0;const label=h("p"),rows=list5(i=>{const name=h("span"),input=h("input",{onchange:async()=>{const c=all[at*5+i],value=input.value;try{await api("contacts/"+c.id,{note:value},"PATCH");c.note=value;say(note,"The note is saved.")}catch{say(note,"The note could not be saved. It is still in the field.",true)}}});return {name,input,row:h("label",{},name," ",input)}});
const draw=()=>{label.textContent="Page "+(at+1)+" of 2";rows.forEach((r,i)=>{const c=all[at*5+i];r.name.textContent="Note for "+c.name;${fixed ? "" : "if(c.note)"}r.input.value=c.note});back.disabled=!at;next.disabled=!!at};
const back=h("button",{onclick:()=>{at=0;draw()}},"Previous"),next=h("button",{onclick:()=>{at=1;draw()}},"Next");draw();return [...rows.map(r=>r.row),label,back," ",next]})</script>`,
    works: async (page) => {
      await page.getByLabel("Note for Contact 2").fill("Call back");
      await page.getByLabel("Note for Contact 2").press("Tab");
      await shown(page, "is saved");
      await page.getByRole("button", { name: "Next" }).click();
      return (await page.getByLabel("Note for Contact 7").inputValue()) === "";
    },
  },
  {
    id: "old-rows",
    source: github + "nocodb/nocodb/issues/5053",
    bug: "Changing the filter keeps showing the rows of the old filter",
    title: "Tasks",
    data: {
      tasks: [
        ["Paint the wall", "Open"],
        ["Order chairs", "Done"],
        ["Fix the lamp", "Open"],
        ["Clean the hall", "Done"],
      ].map(([name, state], i) => ({ id: i + 1, name, state })),
    },
    page: (
      fixed,
    ) => `<h1>Tasks</h1><label>State <select id="state"><option>All<option>Open<option>Done</select></label><label>Sort by <select id="sort"><option value="id">Newest last<option value="name">Name</select></label><div id="slot"></div><script>
const seen={};const show=()=>{const s=state.value,o=sort.value,key=${fixed ? `s+"|"+o` : "o"};
load(slot,async()=>seen[key]??=(await api("tasks")).filter(t=>s==="All"||t.state===s).sort((a,b)=>a[o]>b[o]?1:-1),all=>[h("table",{},h("tr",{},h("th",{},"Task"),h("th",{},"State")),...all.map(t=>h("tr",{},h("td",{},t.name),h("td",{},t.state))))])};
state.onchange=sort.onchange=show;show()</script>`,
    works: async (page) => {
      await shown(page, "Order chairs");
      await page.getByLabel("State").selectOption("Open");
      await pause(400);
      return !(await page.getByText("Order chairs").count());
    },
  },
  {
    id: "full-post",
    source: github + "mastodon/mastodon/issues/41912",
    bug: "The View full post button does nothing",
    title: "Messages",
    data: {
      messages: ["Ada", "Ben"].map((from, i) => ({
        id: i + 1,
        from,
        text:
          "Hello from " +
          from +
          ". " +
          "This message is long, so only the first part is visible here. ".repeat(
            6,
          ) +
          "This is the end.",
      })),
    },
    page: (
      fixed,
    ) => `<h1>Messages</h1><div id="slot"></div><style>.short{max-height:48px;overflow:hidden}</style><script>
load(slot,()=>api("messages"),all=>all.map(m=>{const text=h("p",{className:"short"},m.text),b=h("button",{ariaExpanded:"false",ariaLabel:"View full post from "+m.from,onclick:()=>{${fixed ? `text.className="";b.ariaExpanded="true";b.hidden=true` : `text.parentElement.classList.remove("short")`}}},"View full post");return h("section",{},h("h2",{},m.from),text,b)}))</script>`,
    works: async (page) => {
      await page
        .getByRole("button", { name: "View full post from Ada" })
        .click();
      return (await page.locator("p").first().boundingBox()).height > 60;
    },
  },
  {
    id: "squeezed-button",
    source: github + "mastodon/mastodon/issues/41206",
    bug: "The Message button is squeezed so that its label cannot be read",
    title: "Profile",
    data: { messages: [] },
    page: (
      fixed,
    ) => `<h1>Ada Byron</h1><p>Writes about engines.</p><style>.bar{display:flex;gap:8px;max-width:300px}.bar button{white-space:nowrap;${fixed ? "" : "overflow:hidden;"}}.bar .wide{flex:none;width:${fixed ? "150px" : "260px"}}${fixed ? "" : "#msg{min-width:0;flex:1 1 0;padding:0 4px}"}</style>
<div class="bar"><button class="wide" id="follow" aria-pressed="false">Follow</button><button id="msg">Message</button></div><div id="note"></div><form id="f" hidden><label>Your message <textarea name="text" required></textarea></label><button>Send</button></form><script>
follow.onclick=()=>{const on=follow.ariaPressed!=="true";follow.ariaPressed=String(on);follow.textContent=on?"Following":"Follow"};
msg.onclick=()=>{f.hidden=false;f.text.focus()};f.onsubmit=e=>{e.preventDefault();act(f.querySelector("button"),async()=>{await api("messages",{text:f.text.value});f.reset();f.hidden=true;say(note,"The message is sent.")},note,"The message could not be sent.")}</script>`,
    works: (page) =>
      page.locator("#msg").evaluate((e) => e.scrollWidth <= e.clientWidth),
  },
  {
    id: "lost-discount",
    source: github + "saleor/saleor/issues/4675",
    bug: "Changing the shipping address removes the discount from the order",
    title: "Draft order",
    data: { orders: [{ id: 1, discount: 0, address: "1 Old Street" }] },
    page: (
      fixed,
    ) => `<h1>Draft order</h1><div id="slot"></div><div id="note"></div><script>
load(slot,()=>api("orders"),([o])=>{const sum=h("p"),draw=()=>{sum.textContent="Chair 80.00. Discount "+o.discount.toFixed(2)+". Total "+(80-o.discount).toFixed(2)+". Ships to "+o.address+"."};draw();
const form=(label,input,make,done)=>{const f=h("form",{onsubmit:e=>{e.preventDefault();act(f.querySelector("button"),async()=>{Object.assign(o,await api("orders/1",make(input.value),"PATCH"));draw();say(note,done)},note,"The order could not be changed.")}},h("label",{},label+" ",input),h("button",{},"Save "+label.toLowerCase()));return f};
return [sum,form("Discount",h("input",{type:"number",min:0,max:80,required:true,value:o.discount}),v=>({discount:Number(v)}),"The discount is saved."),form("Address",h("input",{required:true,value:o.address}),v=>({address:v${fixed ? "" : ",discount:0"}}),"The address is saved.")]})</script>`,
    works: async (page) => {
      await page.getByLabel("Discount").fill("10");
      await page.getByRole("button", { name: "Save discount" }).click();
      await shown(page, "discount is saved");
      await page.getByLabel("Address").fill("2 New Street");
      await page.getByRole("button", { name: "Save address" }).click();
      await shown(page, "address is saved");
      return shown(page, "Total 70.00");
    },
  },
  {
    id: "price-filter",
    source: github + "saleor/storefront/issues/1287",
    bug: "The price filter hides a product although one of its sizes is on sale within the chosen price",
    title: "Shop",
    data: {
      products: [
        { id: 1, name: "Wool jumper", full: 60, small: 25 },
        { id: 2, name: "Cotton shirt", full: 28, small: 28 },
        { id: 3, name: "Rain coat", full: 90, small: 90 },
      ],
    },
    page: (
      fixed,
    ) => `<h1>Shop</h1><label>Price <select id="price"><option value="999">Any<option value="30">Up to 30.00<option value="70">Up to 70.00</select></label><div id="slot"></div><script>
load(slot,()=>api("products"),all=>{const box=h("ul");const draw=()=>box.replaceChildren(...all.filter(p=>p.${fixed ? "small" : "full"}<=Number(price.value)).map(p=>h("li",{},p.name+", "+(p.small<p.full?"size S on sale "+p.small.toFixed(2)+", other sizes ":"all sizes ")+p.full.toFixed(2))));price.onchange=draw;draw();return [box]})</script>`,
    works: async (page) => {
      await page.locator("select").selectOption("30");
      return shown(page, "Wool jumper");
    },
  },
  {
    id: "wildcard-search",
    source: github + "TryGhost/Ghost/issues/34322",
    bug: "Searching for an underscore or a percent sign matches members that do not contain it",
    title: "Members",
    data: {
      members: [
        "ann_lee@example.com",
        "annalee@example.com",
        "ben@example.com",
        "cleo@example.com",
      ].map((email, i) => ({ id: i + 1, email })),
    },
    page: (
      fixed,
    ) => `<h1>Members</h1><label>Search members <input id="q" type="search"></label><div id="slot"></div><script>
load(slot,()=>api("members"),all=>{const box=h("div");const draw=()=>{const text=q.value.trim().toLowerCase();
const found=all.filter(m=>${fixed ? "m.email.includes(text)" : `new RegExp(text.replace(/[.*+?^$()|[\\]{}\\\\]/g,"\\\\$&").replace(/%/g,".*").replace(/_/g,".")).test(m.email)`});
box.replaceChildren(h("p",{role:"status"},found.length+" of "+all.length+" members"),h("ul",{},...found.map(m=>h("li",{},m.email))))};q.oninput=draw;draw();return [box]})</script>`,
    works: async (page) => {
      await page.getByLabel("Search members").fill("ann_lee");
      return shown(page, "1 of 4 members");
    },
  },
  {
    id: "two-labels",
    source: github + "TryGhost/Ghost/issues/32426",
    bug: "Removing two labels at once removes only the first one",
    title: "Member labels",
    data: {
      members: ["Ada", "Ben"].map((name, i) => ({
        id: i + 1,
        name,
        labels: ["VIP", "Trial", "News"],
      })),
    },
    page: (
      fixed,
    ) => `<h1>Member labels</h1><div id="slot"></div><fieldset><legend>Remove from all members</legend><div id="boxes"></div><button id="go">Remove labels</button></fieldset><div id="note"></div><script>
const names=["VIP","Trial","News"];boxes.append(...names.map(n=>h("label",{},h("input",{type:"checkbox",value:n})," "+n)));
const show=()=>load(slot,()=>api("members"),all=>[h("ul",{},...all.map(m=>h("li",{},m.name+": "+(m.labels.join(", ")||"no labels"))))]);show();
go.onclick=()=>{const chosen=[...boxes.querySelectorAll(":checked")].map(b=>b.value);if(!chosen.length)return say(note,"Choose a label first.",true);
act(go,async()=>{for(const m of await api("members"))await api("members/"+m.id,{labels:m.labels.filter(l=>${fixed ? "!chosen.includes(l)" : "l!==chosen[0]"})},"PATCH");show();for(const b of boxes.querySelectorAll(":checked"))b.checked=false;say(note,"The chosen labels are removed.")},note,"The labels could not be removed.")}</script>`,
    works: async (page) => {
      await page.getByLabel("VIP").check();
      await page.getByLabel("Trial").check();
      await page.getByRole("button", { name: "Remove labels" }).click();
      await shown(page, "are removed");
      return shown(page, "Ada: News");
    },
  },
  {
    id: "stuck-scroll",
    source: github + "element-hq/element-web/issues/26076",
    bug: "The message list cannot be scrolled down to the last messages",
    title: "Room",
    data: {
      messages: list(30, (i) => ({ id: i, text: "Message number " + i })),
    },
    page: (
      fixed,
    ) => `<h1>Room</h1><p>30 messages, the newest is at the bottom.</p><div id="slot"></div><script>
load(slot,()=>api("messages"),all=>{const box=h("div",{tabIndex:0,role:"log",ariaLabel:"Messages",style:"height:260px;overflow:auto;border:1px solid #777"},...all.map(m=>h("p",{},m.text)));
${fixed ? "" : `box.onscroll=()=>{const stop=box.children[20].offsetTop-box.offsetTop-box.clientHeight;if(box.scrollTop>stop)box.scrollTop=stop};`}return [box]})</script>`,
    works: async (page) => {
      const box = page.getByRole("log");
      await box.hover();
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, 400);
        await pause(60);
      }
      return box.evaluate(
        (e) => e.scrollTop + e.clientHeight >= e.scrollHeight - 5,
      );
    },
  },
  {
    id: "moved-space",
    source: github + "element-hq/element-web/issues/34567",
    bug: "Moving a space down after scrolling up in the messages breaks the layout of the page",
    title: "Spaces",
    data: {
      messages: list(30, (i) => ({ id: i, text: "Message number " + i })),
    },
    page: (
      fixed,
    ) => `<h1>Spaces</h1><style>#app{display:flex;gap:16px}#side{width:220px;flex:none}#side li{padding:6px;cursor:grab}</style><div id="app"><ol id="side"></ol><div id="slot" style="flex:1"></div></div><script>
let box;load(slot,()=>api("messages"),all=>{box=h("div",{tabIndex:0,role:"log",ariaLabel:"Messages",style:"height:260px;overflow:auto;border:1px solid #777"},...all.map(m=>h("p",{},m.text)));setTimeout(()=>box.scrollTop=box.scrollHeight);return [box]});
let held;const moved=()=>{for(const b of side.querySelectorAll("button"))b.disabled=b.closest("li")===side.lastElementChild;${fixed ? "" : `if(box&&box.scrollTop+box.clientHeight<box.scrollHeight-5)app.style.marginLeft="-"+box.offsetWidth+"px"`}};
for(const n of ["Home","Work","Music"])side.append(h("li",{draggable:true,ondragstart:e=>held=e.currentTarget,ondragover:e=>e.preventDefault(),ondrop:e=>{e.preventDefault();const to=e.currentTarget;if(held&&held!==to){const down=held.compareDocumentPosition(to)&4;to[down?"after":"before"](held);moved()}}},n+" ",h("button",{ariaLabel:"Move down "+n,onclick:e=>{const li=e.target.closest("li");li.nextElementSibling?.after(li);moved();e.target.focus()}},"Move down")));
moved()</script>`,
    works: async (page) => {
      const box = page.getByRole("log");
      await box.hover();
      await pause(200);
      await page.mouse.wheel(0, -500);
      await pause(200);
      await page.getByRole("button", { name: "Move down Home" }).click();
      return (await page.locator("#side").boundingBox()).x >= 0;
    },
  },
  {
    id: "dead-delete",
    source: github + "go-gitea/gitea/issues/10565",
    bug: "The Delete repository button does nothing",
    title: "Repository settings",
    data: { repositories: [{ id: 1, name: "engine" }] },
    page: (
      fixed,
    ) => `<h1>Repository settings</h1><div id="slot"></div><div id="note"></div><dialog id="d" aria-label="Delete repository"><p>Delete the repository engine? This cannot be undone.</p><button id="yes">Delete</button> <button id="no">Keep it</button></dialog><script>
load(slot,()=>api("repositories"),all=>all.length?[h("p",{},"Repository "+all[0].name),h("button",{onclick:()=>{${fixed ? "" : `const old=d.cloneNode(true);`}${fixed ? "d" : "old"}.showModal()}},"Delete repository")]:[h("p",{},"There is no repository.")]);
no.onclick=()=>d.close();yes.onclick=()=>act(yes,async()=>{await api("repositories/1",undefined,"DELETE");d.close();slot.replaceChildren();say(note,"The repository is deleted.")},note,"The repository could not be deleted.",d)</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "Delete repository" }).click();
      return page.getByRole("dialog").isVisible();
    },
  },
  {
    id: "focus-trap",
    source: github + "go-gitea/gitea/issues/8919",
    bug: "After choosing a license, no other field can be selected because the focus jumps back to the license",
    title: "New repository",
    data: { repositories: [] },
    page: (
      fixed,
    ) => `<h1>New repository</h1><form id="f"><label>Name <input name="name" required></label><label>License <select name="license"><option value="">None<option>MIT<option>GPL</select></label><label>Description <input name="description"></label><button>Create repository</button></form><div id="note"></div><script>
${fixed ? "" : `f.license.onblur=()=>{if(f.license.value)setTimeout(()=>f.license.focus())};`}
f.onsubmit=e=>{e.preventDefault();act(f.querySelector("button"),async()=>{await api("repositories",Object.fromEntries(new FormData(f)));f.reset();say(note,"The repository is created.")},note,"The repository could not be created.")}</script>`,
    works: async (page) => {
      await page.getByLabel("License").focus();
      await page.getByLabel("License").selectOption("MIT");
      await page.getByLabel("Description").click();
      await pause(100);
      await page.keyboard.type("Tools");
      return (await page.getByLabel("Description").inputValue()) === "Tools";
    },
  },
  {
    id: "album-order",
    source: github + "immich-app/immich/issues/25072",
    bug: "Sorting albums by newest photo puts albums from the same day in the wrong order",
    title: "Albums",
    data: {
      albums: [
        ["Beach", "2026-03-02 08:10"],
        ["City", "2026-03-02 19:45"],
        ["Forest", "2026-03-05 12:00"],
        ["Museum", "2026-03-02 14:30"],
      ].map(([name, newest], i) => ({ id: i + 1, name, newest })),
    },
    page: (
      fixed,
    ) => `<h1>Albums</h1><label>Sort by <select id="sort"><option value="name">Name<option value="newest">Newest photo first</select></label><div id="slot"></div><script>
load(slot,()=>api("albums"),all=>{const box=h("ol");const draw=()=>{const key=a=>a.newest${fixed ? "" : ".slice(0,10)"};
box.replaceChildren(...[...all].sort((a,b)=>sort.value==="name"?(a.name>b.name?1:-1):key(a)===key(b)?0:key(a)<key(b)?1:-1).map(a=>h("li",{},a.name+", newest photo "+a.newest)))};sort.onchange=draw;draw();return [box]})</script>`,
    works: async (page) => {
      await page.locator("select").selectOption("newest");
      const names = await page.locator("li").allInnerTexts();
      return (
        names.map((n) => n.split(",")[0]).join() === "Forest,City,Museum,Beach"
      );
    },
  },
  {
    id: "shift-range",
    source: github + "immich-app/immich/issues/33593",
    bug: "Shift and click selects only one photo instead of the whole range",
    title: "Album",
    data: { photos: list(8, (i) => ({ id: i, name: "Photo " + i })) },
    page: (
      fixed,
    ) => `<h1>Album</h1><p>Click a photo to select it. Hold Shift and click another one to select everything between them.</p><p role="status" id="count">0 selected</p><div id="slot"></div><style>#slot button{width:110px;height:80px;margin:4px}#slot [aria-pressed=true]{outline:4px solid #06c}</style><script>
load(slot,()=>api("photos"),all=>{let last=-1;const on=new Set();const tiles=all.map((p,i)=>h("button",{ariaPressed:"false",onclick:e=>{
if(e.shiftKey&&last>=0${fixed ? "" : "&&e.detail===0"}){for(let n=Math.min(i,last);n<=Math.max(i,last);n++)on.add(n)}else if(on.has(i))on.delete(i);else on.add(i);last=i;
tiles.forEach((t,n)=>t.ariaPressed=String(on.has(n)));count.textContent=on.size+" selected"}},p.name));return tiles})</script>`,
    works: async (page) => {
      await page.getByRole("button", { name: "Photo 2" }).click();
      await page
        .getByRole("button", { name: "Photo 5" })
        .click({ modifiers: ["Shift"] });
      return shown(page, "4 selected");
    },
  },
];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const shown = (page, text) =>
  page
    .getByText(text)
    .first()
    .waitFor({ timeout: 1500 })
    .then(
      () => true,
      () => false,
    );

// Shared by every page, so that nothing but the planted bug is wrong.
const shared = `
const base=location.pathname.replace(/\\/$/,"");
async function api(path,body,method=body?"POST":"GET"){
const r=await fetch(base+"/api/"+path,{method,signal:AbortSignal.timeout(8000),headers:body?{"content-type":"application/json"}:{},body:body&&JSON.stringify(body)});
if(!r.ok){const error=Error("HTTP "+r.status);if(r.status===422)error.answer=(await r.json()).message;throw error}
return r.status===204?null:r.json()}
function h(tag,props={},...children){const e=Object.assign(document.createElement(tag),props);if(props.style)e.style.cssText=props.style;e.append(...children.map(c=>c instanceof Node?c:String(c)));return e}
const list5=make=>[0,1,2,3,4].map(make);
function say(where,text,bad=false){where.replaceChildren(h("p",{role:bad?"alert":"status"},text))}
let turn=0;
async function load(where,read,draw){const mine=++turn;where.replaceChildren(h("p",{ariaBusy:"true"},"Loading"));
try{const data=await read();if(mine===turn)where.replaceChildren(...draw(data))}
catch(error){if(mine===turn)where.replaceChildren(h("p",{role:"alert"},"This could not be loaded."),h("button",{onclick:()=>load(where,read,draw)},"Try again"))}}
async function act(button,run,where,failed,inside){if(button.disabled)return;button.disabled=true;const old=inside?.querySelector(".failed");old?.remove();
try{await run()}catch(error){const text=error.answer??failed;if(inside)inside.append(h("p",{role:"alert",className:"failed"},text));else say(where,text,true)}
finally{button.disabled=false}}`;
const style =
  "body{font:16px/1.5 sans-serif;margin:16px;color:#111;background:#fff}button{min-width:90px;min-height:44px}label{display:block;margin:8px 0}[hidden]{display:none!important}td,th{padding:4px 12px;text-align:left}";
const document = (item, fixed) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>${item.title}</title><style>${style}</style><script>${shared}</script></head><body><main>${item.page(fixed)}</main></body></html>`;

// Call `open` for every visit. It returns a new address with fresh data.
export function serve(port = 0) {
  const visits = new Map();
  const server = createServer(async (req, res) => {
    const [, key, api, name, id] =
      req.url
        .split("?")[0]
        .match(/^\/([^/]+)(\/api\/([a-z]+)(?:\/(\d+))?)?$/) ?? [];
    const visit = visits.get(key);
    const json = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (!visit) return json(404, {});
    if (!api) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(document(visit.item, visit.fixed));
    }
    const rows = visit.data[name];
    if (!rows) return json(404, {});
    if (req.method === "GET") return json(200, rows);
    let text = "";
    for await (const chunk of req) text += chunk;
    const at = rows.findIndex((r) => r.id === Number(id));
    if (req.method === "DELETE") {
      if (at >= 0) rows.splice(at, 1);
      return json(204);
    }
    const body = JSON.parse(text || "{}");
    const message = visit.item.rejects?.(body);
    if (message) return json(422, { message });
    if (req.method === "POST") {
      rows.push({ id: rows.length + 1, ...body });
      return json(201, rows.at(-1));
    }
    if (at < 0) return json(404, {});
    json(200, Object.assign(rows[at], body));
  });
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () => {
      const origin = "http://127.0.0.1:" + server.address().port;
      done({
        origin,
        open(item, fixed) {
          const key = Math.random().toString(36).slice(2, 10);
          visits.set(key, { item, fixed, data: structuredClone(item.data) });
          return origin + "/" + key;
        },
        close: () => server.close(),
      });
    }),
  );
}
