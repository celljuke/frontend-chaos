import type { ScanReport, Row } from "./scan.js";
import { escape } from "./visual.js";
function notes(row: Row) {
  const list = [row.detail];
  if (row.newClips !== undefined)
    list.push("Newly clipped elements: " + row.newClips);
  if (row.viewport)
    list.push(
      row.viewport.count +
        " off-screen measurements across " +
        row.viewport.groups +
        " groups",
    );
  return list;
}
export function readableScan(report: ScanReport) {
  return [
    "Frontend Chaos · " + report.status.toUpperCase(),
    ...report.rows.map(
      (r) =>
        r.status.toUpperCase() +
        "  " +
        r.name +
        " (" +
        r.width +
        "px)  " +
        notes(r).join(" · "),
    ),
    "Local report: " + report.dir + "/report.html",
  ].join("\n");
}
const hints: Record<string, string> = {
  clipped: "Check wrapping, constrained widths and truncation.",
  "vertical-clip": "Check line height and controls with fixed heights.",
  overflow: "Inspect flex and grid minimum widths.",
  "outside-viewport": "Check scroll reachability and off-screen panels.",
  "invisible-control": "Verify that the control should be visible.",
  "broken-image": "Check the local asset response.",
  overlap: "Check adjacent control bounds.",
};
export function renderScan(report: ScanReport) {
  const statuses = ["confirmed", "incomplete", "review", "pass"];
  const image = (file: string | undefined, label: string) =>
    file
      ? '<figure><a href="' +
        escape(file) +
        '"><img src="' +
        escape(file) +
        '" alt="' +
        label +
        '"></a><figcaption>' +
        label +
        "</figcaption></figure>"
      : "";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' file:"><title>Frontend Chaos · Scan</title><style>
 body{background:#f1f4f7;color:#142b3b;font:16px/1.55 system-ui;margin:4vh auto;padding:0 5%;max-width:950px}
 header{border-top:5px solid #146855;padding-top:18px}h1,h2,p{margin:6px 0 12px}small{letter-spacing:.14em;font-weight:750}
 article{border-radius:12px;padding:20px;background:white;margin:14px 0;border-left:5px solid #23755d}
 .confirmed{border-color:#ae2740}.incomplete{border-color:#516281}.review{border-color:#cf8000}
 .images{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0;flex:1;min-width:min(100%,280px)}img{width:100%;max-height:440px;object-fit:contain;object-position:left top}
 li{margin:5px 0}figcaption{font-size:14px}code{overflow-wrap:anywhere}summary{cursor:pointer}
 </style><header><small>FRONTEND CHAOS / LOCAL REPORT</small><h1>${report.rows.length} checks</h1>
 <p>${statuses.map((s) => report.rows.filter((r) => r.status === s).length + " " + s).join(" · ")}</p>
 <p>Confirmed means the same declared text mismatch happened twice. Review layout measurements visually. Incomplete checks could not establish the outcome.</p></header>
 ${statuses
   .map((status) =>
     report.rows
       .filter((r) => r.status === status)
       .map(
         (
           r,
         ) => `<article class="${status}"><small>${status.toUpperCase()}</small><h2>${escape(r.name)} · ${r.width}px</h2>
 ${notes(r)
   .map((line) => "<p>" + escape(line) + "</p>")
   .join("")}
 <ul>${Object.entries(r.counts ?? {})
   .map(
     ([kind, n]) =>
       "<li><b>" +
       n +
       " " +
       escape(kind) +
       "</b> · " +
       escape(hints[kind] ?? "Review visually.") +
       "</li>",
   )
   .join("")}</ul>
 ${
   r.viewport
     ? "<details><summary>Why elements were flagged</summary>" +
       Object.entries(r.viewport.reasons)
         .map(
           ([k, v]) =>
             "<p>" + v + " · " + escape(k.replaceAll("-", " ")) + "</p>",
         )
         .join("") +
       "</details>"
     : ""
 }
 ${r.examples?.length ? "<details><summary>Locate up to five groups</summary><p>Copy a selector into browser developer tools on the same page state.</p>" + r.examples.map((e) => "<p>" + escape(e.kind) + " · " + e.count + " measurements<br><code>" + escape(e.selector) + "</code></p>").join("") + "</details>" : ""}
 <div class="images">${image(r.before, "Before stress")}${image(r.image, r.before ? "After stress" : "Browser evidence")}${image(r.repeatImage, "Reproduction")}</div></article>`,
       )
       .join(""),
   )
   .join("")}</html>`;
}
