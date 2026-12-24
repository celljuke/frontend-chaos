import type { ScanReport, Row } from "./scan.js";
import { escape } from "./visual.js";
import { explainScroll } from "./triage.js";
function notes(row: Row) {
  const list = [row.detail];
  if (row.controlsStatus) list.push("controls " + row.controlsStatus);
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
  if (row.reproduction)
    list.push(
      row.reproduction.result +
        " " +
        row.reproduction.matches +
        "/" +
        row.reproduction.attempts,
    );
  if (row.causes?.length)
    list.push(row.causes[0].cause + ". " + row.causes[0].fix);
  if (row.network)
    list.push(
      row.network.attempts + " GET attempts · " + row.network.elapsedMs + "ms",
    );
  if (row.assets && (row.assets.failed || row.assets.pending))
    list.push(
      "Assets failed " + row.assets.failed + ", pending " + row.assets.pending,
    );
  if (row.changes)
    list.push(
      row.changes.cleared.length +
        " cleared · " +
        row.changes.missing.length +
        " controls missing",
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
    "Frontend Chaos · " +
      report.status.toUpperCase() +
      (report.status === "confirmed" && report.summary?.counts.incomplete
        ? " · " + report.summary.counts.incomplete + " checks incomplete"
        : ""),
    ...(report.summary
      ? [
          report.summary.headline,
          ...report.summary.network,
          ...(report.summary.coverage ?? []).map((line) => "! " + line),
          ...(report.summary.coverageOmitted
            ? ["! " + report.summary.coverageOmitted + " more in report.json"]
            : []),
          ...report.summary.actions.map(
            (a) =>
              a.title +
              " · " +
              a.control +
              " at " +
              a.width +
              "px · " +
              a.impact +
              " · " +
              a.example,
          ),
          report.summary.next,
        ]
      : []),
    ...(report.stopped
      ? [
          report.stopped.reason +
            " " +
            report.stopped.skipped +
            " planned checks skipped.",
        ]
      : []),
    ...(report.controlGroups?.length
      ? [
          report.controlGroups.length +
            " control patterns across checks. Review each pattern before counting defects.",
          ...report.controlGroups
            .slice(0, 5)
            .map(
              (g) =>
                g.name +
                " · " +
                g.kind +
                " · " +
                g.checks.length +
                " checks · " +
                g.reproduced +
                " reproducible · " +
                g.intermittent +
                " intermittent · " +
                report.dir +
                ":" +
                g.example,
            ),
        ]
      : []),
    ...(report.transitions ?? []).map((t) => "Observed transition " + t),
    ...report.rows.map(
      (r) =>
        r.status.toUpperCase() +
        "  " +
        r.name +
        " (" +
        r.width +
        "px)  " +
        notes(r).join(" · ").replace(" · \n", "\n") +
        (r.geometry?.problems?.length
          ? "\n  Investigate " + report.dir + ":" + r.name + ":1"
          : ""),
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
        return `<span class="box" style="left:${(100 * x) / row.width}%;top:${(100 * y) / (row.height ?? 800)}%;width:${(100 * w) / row.width}%;height:${(100 * h) / (row.height ?? 800)}%"><b>${i + 1}</b></span>`;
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
 pre{overflow:auto}article{overflow:auto}summary{font-weight:600}h1{letter-spacing:-.04em}details{margin-block:8px}article:target{outline:2px solid #188269} </style><header><small>FRONTEND CHAOS / LOCAL REPORT</small><h1>${report.rows.length} checks</h1>
 <p>${statuses.map((s) => report.rows.filter((r) => r.status === s).length + " " + s).join(" · ")}</p>
 ${report.stopped ? "<p><strong>" + escape(report.stopped.reason) + " " + report.stopped.skipped + " planned checks skipped.</strong></p>" : ""}
 ${report.summary ? "<section><h2>" + escape(report.summary.headline) + "</h2><p>" + escape(report.summary.next) + "</p>" + [...report.summary.network, ...(report.summary.coverage ?? []), ...(report.summary.variations ?? []), ...Object.entries(report.summary.suppressed ?? {}).map(([reason, n]) => "Suppressed observations · " + reason + " × " + n)].map((s) => "<p>" + escape(s) + "</p>").join("") + "<p>Grouped by location and likely cause. Verify each diagnosis against the component.</p><ol>" + (report.defects ?? []).map((d) => "<li><strong>" + escape(d.title) + "</strong> · " + d.confirmed + " repeated out of " + d.observations + " observations · " + d.widths.join(", ") + "px<p>" + escape(d.exampleControl) + " at " + d.exampleWidth + "px · " + escape(d.impact) + " · " + escape(d.cause) + ". " + escape(d.fix) + "</p>" + d.examples.map((ref) => '<a href="#check-' + report.rows.findIndex((r) => r.name === ref.split(":")[0]) + '">' + escape(ref) + "</a>").join(" · ") + "</li>").join("") + "</ol></section>" : ""}
 ${report.controlGroups?.length ? "<details><summary>" + report.controlGroups.length + " control patterns across checks</summary><p>Patterns group a structural target, symptom, suspected cause and receiver. Several can share one defect. Reproducible and intermittent counts refer to the control itself. Single attempts and incomplete repeats are excluded from those counts.</p><ol>" + report.controlGroups.map((g) => "<li><strong>" + escape(g.name) + " · " + escape(g.kind) + "</strong> " + escape(g.cause) + " · " + g.observations + " observations in " + g.checks.length + " checks · " + g.reproduced + " reproducible · " + g.intermittent + " intermittent · " + g.widths.join(", ") + "px · " + escape(g.example) + "</li>").join("") + "</ol></details>" : ""}
 <p>Confirmed means a repeated text mismatch, a repeated uncaught exception or a reproducible high-confidence control finding. Verify user intent before editing. Review layout measurements visually. Incomplete checks could not establish the outcome.</p><p>Confidence ranks review priority. New clipping ranks high unless ellipsis suggests intentional truncation. Positioned and transformed off-screen elements rank low. Numbers mark visible representatives of the first five groups.</p>
 ${report.baseline ? "<p>Compared with " + escape(report.baseline) + ". Each image numbers its own findings. Matches use structural paths and issue kinds. Verify moved elements manually.</p>" : ""}</header>
 <p><a href="report.json">Raw evidence</a> ${report.standalone ? ' · <a download="geometry.spec.mjs" href="standalone.spec.mjs.txt">Standalone Playwright test</a>' : ""}</p>
 <p>${report.transitions?.length ? "Observed transitions · " + escape(report.transitions.join(", ")) : ""}</p>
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
 ${interaction(r)}
 <div class="images">${image(r.annotated, "Annotated")}${image(r.pair, "Previous and current")}</div>
 ${r.pairedCrops?.length ? '<details open><summary>Matched controls before and after</summary><div class="images">' + r.pairedCrops.map((c, i) => image(c, "Previous and current · " + (i + 1))).join("") + "</div></details>" : ""}
 ${r.crops?.length ? '<details><summary>Control close-ups</summary><div class="images">' + r.crops.map((c, i) => image(c, "Control " + (i + 1))).join("") + "</div></details>" : ""}
 ${r.geometry?.errors.length ? "<details open><summary>Control geometry</summary><ul>" + r.geometry.errors.map((msg) => "<li>" + escape(msg) + "</li>").join("") + "</ul></details>" : ""}
 <div class="images">${image(r.priorImage, "Previous run", r)}${image(r.before, "Before stress")}${image(r.image, r.priorImage ? "Current run" : r.before ? "After stress" : "Browser evidence", r)}${image(r.repeatImage, "Reproduction")}</div>
 ${r.missing?.length ? "<details><summary>No longer measured (" + r.missing.length + ")</summary><ul>" + r.missing.map((m) => "<li>" + escape(m) + "</li>").join("") + "</ul></details>" : ""}
 ${diagnoses(r)}</article>`,
       )
       .join(""),
   )
   .join("")}</html>`;
}

function interaction(row: Row) {
  const g = row.geometry,
    n = row.network;
  const panels: string[] = [];
  if (row.controlsStatus)
    panels.push("<p>Control verdict · " + escape(row.controlsStatus) + "</p>");
  if (row.windowFiles?.length)
    panels.push(
      "<details><summary>Sampled list windows · numbers match each window JSON</summary>" +
        row.windowFiles
          .map(
            (w) =>
              "<p>Attempt " +
              w.attempt +
              " · Window " +
              w.index +
              " · " +
              w.offset +
              'px <a href="' +
              escape(w.file) +
              '">Geometry</a>' +
              (w.image
                ? ' · <a href="' + escape(w.image) + '">Window capture</a>'
                : "") +
              (w.map
                ? ' · <a href="' + escape(w.map) + '">Annotated map</a>'
                : "") +
              "</p>",
          )
          .join("") +
        "</details>",
    );
  if (g?.horizontalChecks?.length)
    panels.push(
      "<details><summary>Maximum horizontal scroll probes</summary>" +
        g.horizontalChecks
          .map(
            (c) =>
              "<p>" +
              escape(explainScroll(c)) +
              "</p>" +
              (c.probe.containers ?? [])
                .map(
                  (s) =>
                    "<code>" +
                    escape(s.name) +
                    " · " +
                    escape(s.selector) +
                    "</code>",
                )
                .join(" "),
          )
          .join("") +
        "<details><summary>Raw measurements</summary><pre>" +
        escape(JSON.stringify(g.horizontalChecks, null, 2)) +
        "</pre></details></details>",
    );
  if (row.reproduction)
    panels.push(
      "<p><b>" +
        escape(row.reproduction.result) +
        "</b> · " +
        row.reproduction.matches +
        " / " +
        row.reproduction.attempts +
        " matching runs</p>" +
        (row.reproduction.explanation
          ? "<p>" + escape(row.reproduction.explanation) + "</p>"
          : ""),
    );
  if (row.assets)
    panels.push(
      "<p>Assets · " +
        row.assets.decoded +
        " decoded, " +
        row.assets.pending +
        " pending, " +
        row.assets.failed +
        " failed · Fonts " +
        (row.assets.fonts ? "ready" : "pending") +
        " · Layout " +
        (row.assets.stable ? "stable" : "unsettled") +
        "</p>",
    );
  if (n)
    panels.push(`<details open><summary>Network timeline · ${n.attempts} attempts · ${n.retries} retries · ${n.elapsedMs} ms</summary>
 <p>Intervals between requests (ms) · ${n.retryDelays.join(", ") || "—"}</p>
 <table><tr><th>ms</th><th>Stage</th><th>HTTP</th><th>Loading visible</th><th>Alert visible</th><th>Existing</th><th>New or changed</th></tr>${n.events.map((e) => `<tr><td>${e.ms}</td><td>${escape(e.stage)}</td><td>${e.status ?? "—"}</td><td>${e.loading ?? "—"}</td><td>${e.error ?? "—"}</td><td>${e.existing ?? "—"}</td><td>${e.newOrChanged ?? "—"}</td></tr>`).join("")}</table></details>`);
  if (row.changes)
    panels.push(
      "<p>" +
        Object.entries(row.changes)
          .map(([k, v]) => v.length + " " + escape(k))
          .join(" · ") +
        "</p>",
    );
  if (g) {
    panels.push(
      "<p>" +
        g.evaluated +
        " controls checked · " +
        g.scrollable +
        " reached by scrolling</p>",
    );
    for (const c of row.causes ?? [])
      panels.push(
        "<p><strong>" +
          escape(c.cause) +
          " × " +
          c.count +
          "</strong> · " +
          escape(c.fix) +
          "</p>",
      );
    if (g.problems.length)
      panels.push(
        "<h3>Pointer evidence</h3><p>Blue target · Red blocker · Orange intersection or clipping · Purple container · Green formerly affected target. Red badges show overlap percentage. Blue badges show visible percentage. Numbers match findings below. Scroll probes may have no in-frame marker.</p>",
      );
    for (const [i, p] of g.problems.entries())
      panels.push(`<details class="finding" ${i === 0 ? "open" : ""}><summary>${i + 1}. ${escape(p.name)} · ${escape(p.kind)} · ${escape(p.confidence)} confidence</summary>
 <p>Visible ${p.visiblePercent}% · Geometric overlap ${p.geometricCoverage}% · Intercepted ${p.sampledInterception}% of ${p.samples} grid points · Center ${p.centerIntercepted ? "intercepted" : "no interception observed"}</p>
 <p>${p.rowIndex !== undefined ? "Row " + p.rowIndex : ""} ${p.windowIndex !== undefined ? "Window " + p.windowIndex : ""} ${p.horizontal ? "At maximum scroll · " + p.horizontal.visiblePercent + "% horizontally visible · center hit " + p.horizontal.centerHit : ""} ${p.sidebar ? "Sidebar " + p.sidebar.width + "px leaves " + p.sidebar.remaining + "px" : ""}</p>
 <p>Receiver · ${escape(p.receiver ?? "No receiver identified")}</p><code>${escape(p.selector)}</code><p>Inspect ${escape(p.ancestor)}. ${escape(p.fix)}</p>
 <p>Agent prompt · Reproduce ${escape(p.kind)} at ${row.width}px. Verify the center and edge hit targets, add a failing regression and compare the original scan after repair.</p></details>`);
  }
  for (const [title, value] of Object.entries({
    "Blocked requests and errors": row.runtime,
    "Focus order": row.keyboard,
    "Virtual windows": row.list,
    "Expected or skipped measurements": g?.suppressed,
    "Control comparison": row.changes,
  }))
    if (value)
      panels.push(
        "<details><summary>" +
          title +
          "</summary><pre>" +
          escape(JSON.stringify(value, null, 2)) +
          "</pre></details>",
      );
  return panels.join("");
}
