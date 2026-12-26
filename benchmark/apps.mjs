// Four small apps with one planted bug per page. Every page has a fixed version
// that differs only in the marked lines, so a report on it is a false alarm.
import { createServer } from "node:http";

const alertBox = (text, again) =>
  `'<div role="alert"><p>${text}</p>${again ? `<button onclick="${again}()">Try again</button>` : ""}</div>'`;
const spinner = `'<p aria-busy="true">Loading</p>'`;
const get = `const get=url=>fetch(url).then(r=>{if(!r.ok)throw Error("HTTP "+r.status);return r.json()});
const send=(url,data)=>fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)}).then(r=>{if(!r.ok)throw Error("HTTP "+r.status);return r.json()});
const entered=form=>Object.fromEntries(new FormData(form));
const safe=text=>String(text).replace(/[&<>"]/g,c=>"&#"+c.charCodeAt()+";");
const rows=list=>list.map(x=>"<li>"+safe(x.name)+"</li>").join("");`;
// A list that loads with the page.
const list = (heading, url, onError) =>
  `<h1>${heading}</h1><button onclick="load()">Refresh</button><div id="slot"></div><script>
let last=0;function load(){const mine=++last;slot.innerHTML=${spinner};get("${url}").then(d=>{if(mine===last)slot.innerHTML='<ul data-testid="list">'+rows(d)+"</ul>"}).catch(()=>{if(mine!==last)return;${onError}})}
load()</script>`;
const field = (label, name, type = "text") =>
  `<label>${label} <input name="${name}" type="${type}" required></label>`;

export const bugs = [
  // Shop
  {
    id: "shop/products",
    bug: "The product list keeps loading forever when its request fails",
    page: (fixed) =>
      list(
        "Products",
        "/api/products",
        fixed
          ? `slot.innerHTML=${alertBox("Could not load the products.", "load")}`
          : "",
      ),
  },
  {
    id: "shop/reviews",
    bug: "The Reviews tab keeps loading forever when its request fails",
    page: (fixed) => `<h1>Tea pot</h1><div role="tablist">
<button role="tab" aria-selected="true" id="tab1">Details</button> <button role="tab" aria-selected="false" id="tab2">Reviews</button></div>
<div role="tabpanel" id="panel"><p>A pot for tea.</p></div><script>
function reviews(){tab2.setAttribute("aria-selected","true");tab1.setAttribute("aria-selected","false");panel.innerHTML=${spinner};
get("/api/reviews").then(d=>{panel.innerHTML="<ul>"+rows(d)+"</ul>"}).catch(()=>{${fixed ? `panel.innerHTML=${alertBox("Could not load the reviews.", "reviews")}` : ""}})}
tab2.onclick=reviews</script>`,
  },
  {
    id: "shop/load-more",
    bug: "Load more does nothing and says nothing when its request fails",
    page: (
      fixed,
    ) => `<h1>Orders</h1><ul id="orders" data-testid="orders"></ul><p id="note" role="status"></p><button id="more">Load more</button><script>
let n=1;const next=()=>get("/api/orders?page="+n).then(d=>{orders.insertAdjacentHTML("beforeend",rows(d));n++;note.textContent=""})
.catch(()=>{${fixed ? `note.textContent="Could not load more orders. Try again."` : ""}});
more.onclick=next;next()</script>`,
  },
  {
    id: "shop/write-review",
    bug: "The review form says thanks although the save failed",
    page: (
      fixed,
    ) => `<h1>Write a review</h1><form id="f">${field("Title", "title")}<label>Review <textarea name="text" required></textarea></label><button>Send review</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");b.disabled=true;
try{await send("/api/reviews",entered(f));note.textContent="Thanks for your review";}
catch{note.textContent=${fixed ? `"Your review could not be sent. Try again."` : `"Thanks for your review"`}}b.disabled=false}</script>`,
  },
  {
    id: "shop/order",
    bug: "A double click on the order button places two orders",
    page: (
      fixed,
    ) => `<h1>Your order</h1><form id="f">${field("Name", "name")}${field("Email", "email", "email")}<button>Place order</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");${fixed ? "if(b.disabled)return;b.disabled=true;" : ""}
try{await send("/api/orders",entered(f));note.textContent="Order placed"}catch{note.textContent="The order failed. Try again."}b.disabled=false}</script>`,
  },
  {
    id: "shop/cookie-bar",
    bug: "A cookie bar covers the checkout button on a phone",
    page: (
      fixed,
    ) => `<h1>Basket</h1><p>2 items</p><div class="end"><button>Check out</button></div><div class="bar">We use cookies to count visits.</div>
<style>body{padding:0;margin:0}main{height:100vh;position:relative;overflow:hidden}.end{position:absolute;bottom:20px;left:20px}.bar{position:fixed;bottom:0;left:0;right:0;height:90px;background:#ddd}
@media(min-width:700px){.bar{left:auto;width:300px}}${fixed ? ".end{bottom:110px}" : ""}</style>`,
  },
  {
    id: "shop/search",
    bug: "A slow answer to an old search replaces the newer result",
    page: (
      fixed,
    ) => `<h1>Search</h1><input id="q" type="search" aria-label="Search"><p id="found" role="status">Type to search</p><script>
let last=0;q.oninput=async()=>{const mine=++last;try{const d=await get("/api/search?q="+encodeURIComponent(q.value));${fixed ? "if(mine===last)" : ""}found.textContent="Result for "+d[0].name}catch{found.textContent="Search failed. Try again."}}</script>`,
  },
  {
    id: "shop/total",
    bug: "The basket total leaves out the shipping cost",
    page: (fixed) =>
      `<h1>Basket</h1><p>Tea pot 20.00</p><p>Shipping 5.00</p><p>Total <b id="total"></b></p><button>Check out</button><script>total.textContent=(20${fixed ? "+5" : ""}).toFixed(2)</script>`,
  },
  // Inbox
  {
    id: "inbox/graphql",
    bug: "The page goes blank when its GraphQL request fails",
    page: (
      fixed,
    ) => `<div id="app"><h1>Inbox</h1><p aria-busy="true">Loading</p></div><script>
const load=()=>send("/graphql",{operationName:"Inbox",query:"query Inbox { messages { name } }"}).then(r=>{app.innerHTML='<h1>Inbox</h1><button onclick="load()">Refresh</button><ul data-testid="messages">'+rows(r.data.messages)+"</ul>"})
.catch(()=>{app.innerHTML=${fixed ? alertBox("Could not load your messages.", "load") : `""`}});load()</script>`,
  },
  {
    id: "inbox/empty",
    bug: "A failed request looks like an empty inbox",
    page: (fixed) =>
      list(
        "Inbox",
        "/api/messages",
        `slot.innerHTML=${fixed ? alertBox("Could not load your messages.", "load") : `"<p>No messages yet</p>"`}`,
      ),
  },
  {
    id: "inbox/reply",
    bug: "The reply is cleared although it was not sent",
    page: (
      fixed,
    ) => `<h1>Reply</h1><form id="f"><label>Message <textarea name="text" required></textarea></label><button>Send</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;const text=f.text.value;${fixed ? "" : "f.reset();"}
try{await send("/api/replies",{text});f.reset();note.textContent="Sent"}catch{note.textContent="Your reply was not sent. Try again."}b.disabled=false}</script>`,
  },
  {
    id: "inbox/details",
    bug: "Opening a message shows an empty box when its request fails",
    page: (
      fixed,
    ) => `<h1>Inbox</h1><button id="open" aria-expanded="false">Monthly report</button><div id="box"></div><script>
open.onclick=()=>{},document.getElementById("open").onclick=e=>{e.currentTarget.setAttribute("aria-expanded","true");
get("/api/message").then(d=>{box.innerHTML="<p>"+safe(d[0].name)+"</p>"}).catch(()=>{${fixed ? `box.innerHTML='<p role="alert">Could not open this message.</p>'` : ""}})}</script>`,
  },
  {
    id: "inbox/long-subject",
    bug: "A long subject pushes the archive button out of reach",
    page: (
      fixed,
    ) => `<h1>Inbox</h1><div class="row"><span>Quarterly planning meeting with the whole product team and guests from three other departments</span><button>Archive</button></div>
<style>main{overflow:hidden}.row{display:flex;gap:8px;width:100%;overflow:hidden}.row span{${fixed ? "min-width:0;overflow-wrap:anywhere" : "white-space:nowrap;flex-shrink:0"}}.row button{flex-shrink:0}</style>`,
  },
  {
    id: "inbox/component",
    bug: "A badge covers the send button inside a web component",
    page: (
      fixed,
    ) => `<h1>New message</h1><button>Save draft</button><send-box></send-box><script>
customElements.define("send-box",class extends HTMLElement{connectedCallback(){this.attachShadow({mode:"open"}).innerHTML='<style>div{position:relative;height:60px;width:200px}button{width:120px;height:44px}span{position:absolute;left:${fixed ? "130px" : "0"};top:0;width:${fixed ? "60px" : "120px"};height:44px;background:#fd5}</style><div><button>Send</button><span>New</span></div>'}})</script>`,
  },
  {
    id: "inbox/retry",
    bug: "Try again only hides the error and never sends the message",
    page: (
      fixed,
    ) => `<h1>Contact us</h1><form id="f">${field("Email", "email", "email")}<button>Send</button></form><div id="note" role="status"></div><script>
let busy=false;const go=async()=>{if(busy)return;busy=true;note.innerHTML="";try{await send("/api/contact",entered(f));note.textContent="Message sent"}
catch{note.innerHTML='<p role="alert">Your message was not sent.</p><button type="button" id="again">Try again</button>';again.onclick=${fixed ? "go" : `()=>{again.disabled=true}`}}busy=false};
f.onsubmit=e=>{e.preventDefault();go()}</script>`,
  },
  {
    id: "inbox/unread",
    bug: "The unread count stays the same after reading a message",
    page: (fixed) =>
      `<h1>Inbox <span id="count">1</span> unread</h1><button id="read">Mark as read</button><script>read.onclick=()=>{read.disabled=true;${fixed ? `count.textContent="0"` : ""}}</script>`,
  },
  // Admin
  {
    id: "admin/search-users",
    bug: "Users loaded with a POST search keep loading forever on failure",
    page: (
      fixed,
    ) => `<h1>Users</h1><button onclick="load()">Refresh</button><div id="slot"></div><script>
function load(){slot.innerHTML=${spinner};send("/api/users/search",{status:"active"}).then(d=>{slot.innerHTML='<ul data-testid="users">'+rows(d)+"</ul>"}).catch(()=>{${fixed ? `slot.innerHTML=${alertBox("Could not load the users.", "load")}` : ""}})}load()</script>`,
  },
  {
    id: "admin/settings",
    bug: "Saving the settings fails without any message",
    page: (
      fixed,
    ) => `<h1>Settings</h1><form id="f"><label>Team name <input name="team" value="Blue"></label><button>Save</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;try{await send("/api/settings",entered(f));note.textContent="Saved"}catch{${fixed ? `note.textContent="The settings could not be saved."` : ""}}b.disabled=false}</script>`,
  },
  {
    id: "admin/toolbar",
    bug: "The export button is cut off on a phone",
    page: (
      fixed,
    ) => `<h1>Reports</h1><div class="tools"><button>Filter</button><button>Sort</button><button>Refresh</button><button>Export</button></div>
<style>main{overflow:hidden}.tools{display:flex;gap:8px;${fixed ? "flex-wrap:wrap" : ""}}.tools button{flex-shrink:0;width:120px}</style>`,
  },
  {
    id: "admin/frame",
    bug: "A label covers the save button inside an embedded page",
    page: (fixed) =>
      `<h1>Editor</h1><button>Close</button><iframe title="Editor" src="/frame/${fixed ? "fixed" : "broken"}" width="320" height="160"></iframe>`,
  },
  {
    id: "admin/crash",
    bug: "A chart script throws an error on every load",
    page: (fixed) =>
      `<h1>Usage</h1><button>Refresh</button><p id="chart">Chart</p><script>const data=${fixed ? "{points:[1,2]}" : "{}"};chart.textContent="Points "+data.points.length</script>`,
  },
  {
    id: "admin/loading-flash",
    bug: "The page says there are no users while they are still loading",
    page: (
      fixed,
    ) => `<h1>Users</h1><button onclick="load()">Refresh</button><div id="slot">${fixed ? `<p aria-busy="true">Loading</p>` : "<p>No users</p>"}</div><script>
const load=()=>get("/api/users").then(d=>{slot.innerHTML='<ul data-testid="users">'+rows(d)+"</ul>"}).catch(()=>{slot.innerHTML=${alertBox("Could not load the users.", "load")}});load()</script>`,
  },
  {
    id: "admin/keyboard",
    bug: "A menu item cannot be reached with the keyboard",
    page: (fixed) =>
      `<h1>Team</h1><button>Invite</button> ${fixed ? `<button id="x">Edit roles</button>` : `<span id="x" class="link">Edit roles</span>`}<p id="note" role="status"></p><style>.link{cursor:pointer;text-decoration:underline}</style><script>x.onclick=()=>{note.textContent="Roles"}</script>`,
  },
  {
    id: "admin/contrast",
    bug: "Light gray help text on white cannot be read",
    page: (fixed) =>
      `<h1>Billing</h1><p style="color:${fixed ? "#444" : "#f2f2f2"}">Invoices are sent on the first day of the month.</p><button>Download</button>`,
  },
  {
    id: "admin/dialog-form",
    bug: "A double click in the new user dialog creates two users",
    page: (
      fixed,
    ) => `<h1>Users</h1><button id="add">New user</button><dialog id="d"><form id="f">${field("Name", "name")}<button>Create</button></form><p id="note" role="status"></p></dialog><script>
add.onclick=()=>d.showModal();f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");${fixed ? "if(b.disabled)return;b.disabled=true;" : ""}try{await send("/api/users",entered(f));note.textContent="Created"}catch{note.textContent="The user could not be created."}b.disabled=false}</script>`,
  },
  {
    id: "admin/unlabelled",
    bug: "A screen reader cannot tell what a text field is for",
    page: (fixed) =>
      `<h1>Invite</h1><p>Email address</p><input type="email"${fixed ? ` aria-label="Email address"` : ""}><button>Invite</button>`,
  },
  {
    id: "admin/silent-error",
    bug: "A screen reader is not told that saving failed",
    page: (
      fixed,
    ) => `<h1>Profile</h1><form id="f"><label>Display name <input name="name" value="Sam"></label><button>Save</button></form><p id="note"${fixed ? ` role="status"` : ""}></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;try{await send("/api/profile",entered(f));note.textContent="Saved"}catch{note.textContent="Your profile could not be saved."}b.disabled=false}</script>`,
  },
  {
    id: "admin/session",
    bug: "An expired session sends the user to sign in and the text is lost",
    page: (
      fixed,
    ) => `<div id="app"><h1>New article</h1><form id="f"><label>Text <textarea name="text" required></textarea></label><button>Publish</button></form><p id="note" role="status"></p></div><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;const text=f.text.value;
const r=await fetch("/api/articles",{method:"POST",body:text}).catch(()=>({}));
if(r.status===401){${fixed ? `sessionStorage.setItem("draft",text);` : ""}history.pushState({},"","/sign-in");app.innerHTML="<h1>Sign in</h1><button>Sign in</button>";return}
note.textContent=r.ok?"Published":"The article could not be published. Try again.";b.disabled=false}</script>`,
  },
  {
    id: "admin/unsent",
    bug: "The form says saved but never sends what the user entered",
    page: (
      fixed,
    ) => `<h1>Company</h1><form id="f">${field("Company name", "company")}<button>Save</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;try{await send("/api/company",${fixed ? "entered(f)" : "{}"});note.textContent="Saved"}catch{note.textContent="The company could not be saved."}b.disabled=false}</script>`,
  },
  {
    id: "admin/offline",
    bug: "Show more stays disabled after the connection was lost for a moment",
    page: (
      fixed,
    ) => `<h1>Events</h1><ul id="events" data-testid="events"></ul><p id="note" role="status"></p><button id="more">Show more</button><script>
let n=1;const next=()=>get("/api/events?page="+n).then(d=>{events.insertAdjacentHTML("beforeend",rows(d));n++;note.textContent="";more.disabled=false});
more.onclick=()=>{more.disabled=true;next().catch(()=>{note.textContent="Could not load more events.";${fixed ? "more.disabled=false" : ""}})};next().catch(()=>{note.textContent="Could not load the events."})</script>`,
  },
  // Booking
  {
    id: "booking/next-week",
    bug: "The calendar disappears when the next week cannot be loaded",
    page: (fixed) => `<div id="app"></div><script>
let week=0;const show=()=>get("/api/week?n="+week).then(d=>{app.innerHTML='<h1>Free times</h1><ul data-testid="times">'+rows(d)+'</ul><p id="note" role="status"></p><button onclick="next()">Next week</button>'});
function next(){week++;show().catch(()=>{week--;${fixed ? `note.textContent="Could not load the next week. Try again."` : `app.innerHTML=""`}})}
show().catch(()=>{app.innerHTML=${alertBox("Could not load the times.", "show")}})</script>`,
  },
  {
    id: "booking/saving",
    bug: "The booking form says Saving forever when the request fails",
    page: (
      fixed,
    ) => `<h1>Book a table</h1><form id="f">${field("Name", "name")}${field("Guests", "guests", "number")}<button>Book</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;note.textContent="Saving...";try{await send("/api/bookings",entered(f));note.textContent="Booked"}catch{${fixed ? `note.textContent="The booking failed. Try again.";b.disabled=false` : ""}}}</script>`,
  },
  {
    id: "booking/arrows",
    bug: "The month name covers the arrow buttons on a phone",
    page: (
      fixed,
    ) => `<h1>Calendar</h1><div class="cal"><button aria-label="Previous">&lt;</button><strong>September 2030</strong><button aria-label="Next">&gt;</button></div>
<style>.cal{position:relative;height:60px;display:flex;justify-content:space-between}.cal button{width:60px;min-width:60px}.cal strong{position:absolute;left:50%;transform:translateX(-50%);width:${fixed ? "160px" : "330px"};height:48px;text-align:center;background:#eee}</style>`,
  },
  {
    id: "booking/false-ok",
    bug: "The page says booked although the reply says it failed",
    page: (
      fixed,
    ) => `<h1>Confirm</h1><form id="f">${field("Email", "email", "email")}<button>Confirm</button></form><p id="note" role="status"></p><script>
f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector("button");if(b.disabled)return;b.disabled=true;try{const r=await send("/api/confirm",entered(f));${fixed ? `if(!r.ok)throw Error("refused");` : ""}note.textContent="Booked"}catch{note.textContent="The booking failed. Try again."}b.disabled=false}</script>`,
  },
  {
    id: "booking/closed-component",
    bug: "A label covers a button inside a closed web component",
    page: (
      fixed,
    ) => `<h1>Rate us</h1><button>Skip</button><rate-us></rate-us><script>
customElements.define("rate-us",class extends HTMLElement{connectedCallback(){this.attachShadow({mode:"closed"}).innerHTML='<style>div{position:relative;height:60px}button{width:120px;height:44px}span{position:absolute;left:${fixed ? "130px" : "0"};top:0;width:120px;height:44px;background:#fd5}</style><div><button>Rate</button><span>New</span></div>'}})</script>`,
  },
  {
    id: "booking/cancel",
    bug: "A cancelled booking disappears although the request failed",
    page: (
      fixed,
    ) => `<h1>My bookings</h1><p id="row">Friday 19:00 <button id="x">Cancel booking</button></p><p id="note" role="status"></p><script>
x.onclick=async()=>{x.disabled=true;row.hidden=true;try{await send("/api/cancel",{booking:1})}catch{${fixed ? `row.hidden=false;x.disabled=false;note.textContent="The booking could not be cancelled."` : ""}}}</script>`,
  },
];

const style =
  "body{font:16px/1.5 sans-serif;margin:16px}button{min-width:90px;min-height:44px}label{display:block;margin:8px 0}[hidden]{display:none}";
export const document = (item, fixed) =>
  `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>${item.id}</title><style>${style}</style><body><script>${get}</script><main>${item.page(fixed)}</main></body></html>`;
const frame = (
  fixed,
) => `<!doctype html><html lang="en"><title>Editor</title><style>div{position:relative}button{width:120px;height:44px}i{position:absolute;left:${fixed ? "130px" : "0"};top:0;width:120px;height:44px;background:#fd5}</style>
<div><button>Save</button><i>Draft</i></div>`;

// Every page lives at /<app>/<name>/broken and /<app>/<name>/fixed.
// Neutral addresses hide which one is which.
export function serve(port = 0, addresses = new Map()) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const { searchParams } = url;
    const pathname = addresses.get(url.pathname) ?? url.pathname;
    const html = (body, status = 200) => {
      for (const [address, path] of addresses)
        body = body.replaceAll(`"${path}"`, `"${address}"`);
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    };
    const json = (body) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const [, name, version] = pathname.match(/^\/(.+)\/(broken|fixed)$/) ?? [];
    if (name === "frame") return html(frame(version === "fixed"));
    const item = bugs.find((b) => b.id === name);
    if (item) return html(document(item, version === "fixed"));
    if (pathname === "/graphql")
      return json({
        data: { messages: [{ name: "Welcome" }, { name: "Your invoice" }] },
      });
    if (pathname === "/api/confirm") return json({ ok: false });
    if (pathname.startsWith("/api/")) {
      if (pathname === "/api/search")
        return json([{ name: searchParams.get("q") || "nothing" }]);
      const n = Number(searchParams.get("page") ?? searchParams.get("n") ?? 0);
      return json(
        ["First", "Second", "Third"].map((x, i) => ({
          name: x + " entry " + (n * 3 + i + 1),
        })),
      );
    }
    html("Not found", 404);
  });
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () =>
      done({
        origin: "http://127.0.0.1:" + server.address().port,
        close: () => server.close(),
      }),
    ),
  );
}
