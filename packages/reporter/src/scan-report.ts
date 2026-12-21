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
  if (row.geometry?.errors.length)
    list.push(
      row.geometry.errors.length +
        " control warnings · " +
        row.geometry.errors[0],
    );
  if (row.comparison) list.push(row.comparison);
  const first = row.findings?.[0];
  if (first)
    list.push(
      "\n  Inspect " +
        first.area +
        " · " +
        first.kind +
        (first.pixels ? " " + first.pixels + "px" : "") +
        " · " +
        first.confidence +
        " confidence. " +
        first.fix,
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
        notes(r).join(" · ").replace(" · \n", "\n"),
    ),
    ...(report.regression
      ? ["Playwright source: " + report.dir + "/" + report.regression]
      : []),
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
function highlights(row: Row, previous = false) {
  return (
    (previous ? row.priorMarkers : row.findings)
      ?.slice(0, 5)
      .map(({ rect }, i) => {
        if (!rect) return "";
        const { x, y, w, h } = rect;
        return `<span class="box" style="left:${(100 * x) / row.width}%;top:${y / 8}%;width:${(100 * w) / row.width}%;height:${h / 8}%"><b>${i + 1}</b></span>`;
      })
      .join("") ?? ""
  );
}
function diagnoses(row: Row) {
  if (!row.findings?.length) return "";
  return (
    "<h3>Inspect first</h3>" +
    row.findings
      .map((f, i) => {
        const size = f.pixels === undefined ? "" : " · " + f.pixels + "px";
        const prompt =
          "Investigate " +
          f.kind +
          " in " +
          f.area +
          " under " +
          row.name +
          " at " +
          row.width +
          "px. Locate the component using the structural selector below. Check intentional behavior, reproduce with the same plan and propose a failing Playwright test before editing. " +
          f.test +
          " Preserve keyboard behavior and existing assertions. Compare both runs. Ask before editing or sharing evidence.";
        return `<details class="finding" ${i === 0 ? "open" : ""}><summary><strong>${i + 1}. ${escape(f.area)}</strong> · ${escape(f.kind + size)} · ${escape(f.confidence)} confidence · ${f.count} measured</summary>
 ${f.change ? "<b>" + escape(f.change) + "</b>" : ""}
 <p>${escape(f.reason)} ${!f.rect ? "No visible rectangle in this viewport." : ""}</p>
 <p>${escape(f.fix)}</p><p><strong>Regression check</strong> · ${escape(f.test)}</p>
 <details><summary>Agent prompt and selector</summary><p>${escape(prompt)}</p><code>${escape(f.selector)}</code></details></details>`;
      })
      .join("")
  );
}
function matrix(report: ScanReport) {
  const rows = report.rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => a.row.width - b.row.width);
  return `<section><h2>Viewport review</h2>
 ${report.breakpoints?.length ? "<p>CSS breakpoints in pixels · " + report.breakpoints.slice(0, 8).join(", ") + "</p>" : ""}
 ${report.regression ? '<p><a href="geometry.spec.mjs.txt" download="geometry.spec.mjs">Save Playwright geometry tests</a> · Review the route, control counts and readiness before running.</p>' : ""}
 <table><thead><tr><th>Width</th><th>Check</th><th>Status</th><th>Groups</th><th>Control warnings</th>${report.baseline ? "<th>Change</th>" : ""}</tr></thead><tbody>${rows.map(({ row: r, i }) => `<tr><td>${r.width}</td><td><a href="#check-${i}">${escape(r.name)}</a></td><td>${escape(r.status)}</td><td>${r.groups ?? "—"}</td><td>${r.geometry?.errors.length ?? "—"}</td>${report.baseline ? "<td>" + escape(r.comparison ?? "No baseline") + "</td>" : ""}</tr>`).join("")}</tbody></table></section>`;
}
export function renderScan(report: ScanReport) {
  const statuses = ["confirmed", "incomplete", "review", "pass"];
  const image = (file: string | undefined, label: string, row?: Row) =>
    file
      ? '<figure><a class="frame" href="' +
        escape(file) +
        '"><img src="' +
        escape(file) +
        '" alt="' +
        label +
        '">' +
        (row ? highlights(row, file === row.priorImage) : "") +
        "</a><figcaption>" +
        label +
        "</figcaption></figure>"
      : "";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' file:"><title>Frontend Chaos · Scan</title><style>
 body{background:#f1f4f7;color:#142b3b;font:16px/1.55 system-ui;margin:4vh auto;padding:0 5%;max-width:950px}
 header{border-top:5px solid #146855;padding-top:18px}h1,h2,p{margin:6px 0 12px}small{letter-spacing:.14em;font-weight:750}
 article{border-radius:12px;padding:20px;background:white;margin:14px 0;border-left:5px solid #23755d}
 .confirmed{border-color:#ae2740}.incomplete{border-color:#516281}.review{border-color:#cf8000}
 .images{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0;flex:1;min-width:min(100%,280px)}img{width:100%;display:block}.frame{position:relative;display:block;overflow:hidden}.box{position:absolute;outline:2px solid #bd1547;outline-offset:-2px;background:#fc23521c;pointer-events:none}.box b{position:absolute;top:0;left:0;background:#a10936;color:white;padding:0 5px;font-size:12px}.finding{padding:10px;border-top:1px solid #dae1e6}.finding[open]{background:#f4f8fb}.images{align-items:start}
 li{margin:5px 0}figcaption{font-size:14px}code{overflow-wrap:anywhere}summary{cursor:pointer}
 section{overflow:auto;background:white;padding:16px;border-radius:12px}table{width:100%;border-collapse:collapse;text-align:left;font-size:14px}th,td{padding:8px;border-bottom:1px solid #dae1e6}a{color:#095a65}tr:hover{background:#eff7f7}
 </style><header><small>FRONTEND CHAOS / LOCAL REPORT</small><h1>${report.rows.length} checks</h1>
 <p>${statuses.map((s) => report.rows.filter((r) => r.status === s).length + " " + s).join(" · ")}</p>
 <p>Confirmed means the same declared text mismatch happened twice. Review layout measurements visually. Incomplete checks could not establish the outcome.</p><p>Confidence ranks review priority. New clipping ranks high unless ellipsis suggests intentional truncation. Positioned and transformed off-screen elements rank low. Numbers mark visible representatives of the first five groups.</p>
 ${report.baseline ? "<p>Compared with " + escape(report.baseline) + ". Each image numbers its own findings. Matches use structural paths and issue kinds. Verify moved elements manually.</p>" : ""}</header>
 ${matrix(report)}
 ${statuses
   .map((status) =>
     report.rows
       .filter((r) => r.status === status)
       .map(
         (
           r,
         ) => `<article id="check-${report.rows.indexOf(r)}" class="${status}"><small>${status.toUpperCase()}</small><h2>${escape(r.name)} · ${r.width}px</h2>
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
 ${r.geometry?.errors.length ? "<details open><summary>Control geometry</summary><ul>" + r.geometry.errors.map((msg) => "<li>" + escape(msg) + "</li>").join("") + "</ul></details>" : ""}
 <div class="images">${image(r.priorImage, "Previous run", r)}${image(r.before, "Before stress")}${image(r.image, r.priorImage ? "Current run" : r.before ? "After stress" : "Browser evidence", r)}${image(r.repeatImage, "Reproduction")}</div>
 ${r.missing?.length ? "<details><summary>No longer measured (" + r.missing.length + ")</summary><ul>" + r.missing.map((m) => "<li>" + escape(m) + "</li>").join("") + "</ul></details>" : ""}
 ${diagnoses(r)}</article>`,
       )
       .join(""),
   )
   .join("")}</html>`;
}
