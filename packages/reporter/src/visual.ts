import { readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod/v4";

const summary = z.object({
  name: z.string(),
  status: z.enum(["pass", "fail", "error"]),
  origin: z.string(),
  browser: z.string().optional(),
  fingerprint: z.string().optional(),
  screenshot: z.boolean().optional(),
  actual: z.union([z.string(), z.number(), z.boolean()]).optional(),
  expected: z.union([z.string(), z.number(), z.boolean()]).optional(),
  issues: z
    .array(
      z.object({
        kind: z.string(),
        target: z.string(),
        pixels: z.number().optional(),
      }),
    )
    .optional(),
  groups: z
    .array(
      z.object({
        kind: z.string(),
        severity: z.string(),
        target: z.string(),
        hint: z.string(),
        count: z.number(),
      }),
    )
    .optional(),
  viewport: z
    .object({
      count: z.number(),
      groups: z.number(),
      reasons: z.record(z.string(), z.number()),
    })
    .optional(),
  errors: z.number().optional(),
  warnings: z.number().optional(),
  error: z.string().optional(),
});
type Summary = z.infer<typeof summary>;
export const escape = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const viewportHints = new Map([
  [
    "clipping-ancestor",
    "A parent clips content. Check whether the missing portion should be visible.",
  ],
  [
    "offscreen-scroller",
    "The scroll container itself crosses the screen edge. Check its width and position.",
  ],
  [
    "beyond-scroll-range",
    "Part of the element lies beyond the horizontal scroll range.",
  ],
  [
    "positioned",
    "A positioned element may escape its scroller. Check fixed controls and virtualized rows.",
  ],
  [
    "transformed",
    "A CSS transform affects the element. Check translated rows and animated panels.",
  ],
  ["no-scroller", "No horizontal scroller was found before the page boundary."],
]);
export function findings(r: Summary) {
  if (!r.groups?.length) return "";
  return (
    "<h3>" +
    r.errors +
    " errors · " +
    r.warnings +
    " warnings</h3>" +
    (r.viewport
      ? "<p>" +
        r.viewport.count +
        (r.viewport.count === 1
          ? " off-screen measurement in "
          : " off-screen measurements in ") +
        r.viewport.groups +
        (r.viewport.groups === 1 ? " group" : " groups") +
        ". Check the containing layout before reviewing individual elements.</p><ul>" +
        Object.entries(r.viewport.reasons)
          .map(
            ([key, n]) =>
              "<li>" +
              n +
              " · " +
              escape(viewportHints.get(key) ?? key.replaceAll("-", " ")) +
              "</li>",
          )
          .join("") +
        "</ul>"
      : "") +
    r.groups
      .map(
        (g) =>
          "<p><b>" +
          escape(g.severity) +
          " · " +
          escape(g.kind) +
          "</b> " +
          escape(g.target) +
          " × " +
          g.count +
          "<br>" +
          escape(g.hint) +
          "</p>",
      )
      .join("")
  );
}
function panel(dir: string, label: string) {
  const r = summary.parse(
    JSON.parse(readFileSync(join(dir, "report.json"), "utf8")),
  );
  const path = join(dir, "screen.png");
  let image = "";
  if (r.screenshot && lstatSync(path, { throwIfNoEntry: false })?.isFile()) {
    const png = readFileSync(path);
    if (png.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
      image =
        '<img alt="' +
        label +
        ' screenshot" src="data:image/png;base64,' +
        png.toString("base64") +
        '">';
  }
  const details =
    r.status === "error"
      ? escape(r.error)
      : "Expected " + escape(r.expected) + " · Actual " + escape(r.actual);
  const issues = r.issues ?? [];
  const body = issues.find(
    (i) => i.kind === "overflow" && /^body(\.|$)/.test(i.target),
  );
  return {
    status: r.status,
    html:
      "<section><h2>" +
      label +
      ' <span class="' +
      r.status +
      '">' +
      r.status +
      "</span></h2><small>" +
      escape(r.origin) +
      " · " +
      escape(r.browser ?? "browser unknown") +
      "</small><p>" +
      details +
      "</p>" +
      (image ||
        "<aside>No screenshot saved. Rerun with --screenshot.</aside>") +
      (issues.length
        ? "<h3>" +
          issues.length +
          " findings" +
          (body ? " · body overflow " + body.pixels + "px" : "") +
          "</h3>"
        : "") +
      findings(r) +
      "<ul>" +
      issues
        .map(
          (i) =>
            "<li>" +
            escape(i.target) +
            " · " +
            escape(i.kind) +
            (i.pixels === undefined ? "" : " · " + i.pixels + "px") +
            "</li>",
        )
        .join("") +
      "</ul></section>",
  };
}
export function comparison(
  before: string,
  after: string,
  name: string,
  fingerprint: string,
) {
  const left = panel(before, "Before"),
    right = panel(after, "After");
  return {
    before: left.status,
    after: right.status,
    html: `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Frontend Chaos · ${escape(name)}</title>
<style>
body{background:#0b1220;color:#f2f6ff;max-width:1320px;margin:4vh auto;padding:20px;font:16px/1.5 system-ui;overflow-wrap:anywhere}
header,b,.pass{color:#73e5cd}header{font:600 13px monospace;letter-spacing:2px}
main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-top:24px}
section{background:#172233;border:1px solid #30405b;border-radius:16px;padding:20px}
h1,h2{margin:8px 0}span{float:right;text-transform:uppercase;font-size:.68em}
small,li{color:#bdcce1}.fail,.error{color:#ffad96}aside{padding:30px;background:#101828}
img{display:block;max-width:100%;margin:auto;border-radius:8px} @media(max-width:700px){main{grid-template-columns:1fr}}
</style><header>FRONTEND CHAOS / RUN COMPARISON</header>
<h1>${escape(name)}</h1><small>Same scenario · ${fingerprint.slice(0, 16)} · Review locally before sharing</small>
<main>${left.html}${right.html}</main>`,
  };
}
