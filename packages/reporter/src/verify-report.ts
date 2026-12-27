import type { ItemStatus, VerifyItem, VerifyResult } from "./verify.js";
import { escape } from "./visual.js";

const sections: [ItemStatus, string][] = [
  ["broke", "Broke"],
  ["not-checked", "Not checked"],
  ["look-at", "Look at"],
  ["passed", "Passed"],
];
const count = (n: number, word: string) =>
  n + " " + word + (n === 1 ? "" : "s");
const headline = (r: VerifyResult) =>
  [
    count(Object.keys(r.files).length, "file") + " changed",
    count(r.pages.length, "page"),
    ...(r.fixed ? [r.fixed + " fixed since last time"] : []),
  ].join(" · ");
const scope = (r: VerifyResult) =>
  r.checklist === "none"
    ? "There is no request checklist, so this does not say whether the change does what was asked."
    : r.checklist === "approved"
      ? "The request checklist was approved by the developer."
      : "The request checklist is waiting for the developer's approval.";
// One cause often stops several checks. Say it once.
export function merge(items: VerifyItem[]) {
  const groups = new Map<string, VerifyItem & { titles: string[] }>();
  for (const item of items) {
    const key = JSON.stringify([
      item.page,
      item.source,
      item.reason ?? (item.status === "passed" ? "" : item.id),
    ]);
    const old = groups.get(key);
    if (old) {
      if (!old.titles.includes(item.title)) old.titles.push(item.title);
      old.next ??= item.next;
      old.evidence = [...new Set([...old.evidence, ...item.evidence])];
    } else groups.set(key, { ...item, titles: [item.title] });
  }
  return [...groups.values()];
}
export function readableVerify(result: VerifyResult) {
  const lines = [result.verdict + " · " + headline(result), scope(result)];
  for (const [status, name] of sections) {
    const items = result.items.filter((i) => i.status === status);
    if (!items.length) continue;
    lines.push("", name.toUpperCase() + " (" + items.length + ")");
    for (const item of merge(items)) {
      lines.push(
        "  " +
          (item.source === "request" ? "Request" : (item.page ?? "Change")) +
          "  " +
          item.titles.join(" · ") +
          (item.reason ? ". " + item.reason : ""),
      );
      if (item.next && status !== "passed")
        lines.push("    Next: " + item.next);
    }
  }
  lines.push(
    "",
    "Report: " + result.dir + "/report.html",
    ...(["PASS", "SKIPPED"].includes(result.verdict)
      ? []
      : [
          "Run the same checks again: frontend-chaos verify " +
            result.dir.split("/")[1],
        ]),
  );
  return lines.join("\n");
}
export function renderVerify(result: VerifyResult) {
  const link = (file: string) =>
    '<a href="../' +
    escape(file.replace(/^\.frontend-chaos\//, "")).replaceAll('"', "&quot;") +
    '">' +
    (file.endsWith(".png") ? "Close-up" : "Evidence") +
    "</a>";
  const body = sections
    .map(([status, name]) => {
      const items = result.items.filter((i) => i.status === status);
      if (!items.length) return "";
      return (
        `<section class="${status}"><h2>${name} <span>${items.length}</span></h2><ul>` +
        merge(items)
          .map(
            (i) =>
              `<li><b>${escape(i.titles.join(" · "))}</b> <small>${escape(i.source === "request" ? "Request" : (i.page ?? "Change"))}</small>` +
              (i.reason ? `<p>${escape(i.reason)}</p>` : "") +
              (i.next && status !== "passed"
                ? `<p><strong>Next</strong> ${escape(i.next)}</p>`
                : "") +
              (i.evidence.length
                ? "<p>" + i.evidence.slice(0, 6).map(link).join(" · ") + "</p>"
                : "") +
              "</li>",
          )
          .join("") +
        "</ul></section>"
      );
    })
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${result.verdict} · Frontend Chaos</title><style>
body{background:#f1f4f7;color:#142b3b;font:16px/1.55 system-ui;margin:4vh auto;padding:0 5%;max-width:820px}
h1{font-size:42px;margin:0;letter-spacing:-.03em}h2{font-size:18px;margin:0 0 8px}h2 span,small{color:#516281;font-weight:400}
.PASS{color:#146855}.FAIL{color:#ae2740}.SKIPPED{color:#536273}.INCOMPLETE{color:#8a5a00}
section{background:white;border-radius:12px;border-left:5px solid #516281;padding:16px 20px;margin:14px 0}
.broke{border-color:#ae2740}.look-at{border-color:#cf8000}.passed{border-color:#23755d}
ul{margin:0;padding:0;list-style:none}li{padding:8px 0;border-top:1px solid #dae1e6;overflow-wrap:anywhere}li:first-child{border:0}li p{margin:2px 0}a{color:#095a65}
</style><h1 class="${result.verdict}">${result.verdict}</h1><p>${escape(headline(result))}</p><p>${escape(scope(result))}</p>${body}</html>`;
}
