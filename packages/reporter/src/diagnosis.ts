import type { Issue } from "@frontend-chaos/playwright";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod/v4";
import type { Row } from "./scan.js";

const advice: Record<string, [string, string]> = {
  clipped: [
    "Check flex or grid minimum widths and wrapping. Preserve intentional ellipsis and access to the full label.",
    "Assert scrollWidth <= clientWidth + 1 with the same label.",
  ],
  "vertical-clip": [
    "Inspect fixed heights, padding and line height. Try a minimum height that permits wrapping.",
    "Assert scrollHeight <= clientHeight + 1 after fonts load.",
  ],
  overflow: [
    "Inspect the innermost overflowing child. Check min-width and long tokens before changing a parent.",
    "Verify the intended container fits at this width with the original content.",
  ],
  "outside-viewport": [
    "Check whether the element belongs to a closed panel or scrollable region. Verify keyboard access.",
    "Open the panel and check the control is reachable by scrolling and keyboard.",
  ],
  "invisible-control": [
    "Check visibility and dimensions in the intended interaction state.",
    "Verify the control is visible and operable when needed.",
  ],
  overlap: [
    "Check adjacent controls, spacing and wrapping.",
    "Check both controls can be activated independently.",
  ],
  "broken-image": [
    "Inspect the image URL and response in the local app.",
    "Wait for image completion and assert naturalWidth > 0.",
  ],
};
function describe(issue: Issue) {
  const { kind, viewportReason, pixels } = issue;
  const { fresh, area, rect, ellipsis } = issue.evidence!;
  const ambiguous =
    ellipsis ||
    viewportReason === "positioned" ||
    viewportReason === "transformed";
  const confidence = ambiguous ? "low" : fresh ? "high" : "medium";
  const reason = ellipsis
    ? "CSS requests ellipsis. Check intentional truncation."
    : viewportReason
      ? "Off screen · " + viewportReason.replaceAll("-", " ")
      : fresh
        ? "Clipping started on this same element under stress."
        : "Measured in this view. Verify the intended behavior.";
  const [fix, test] = advice[kind] ?? [
    "Inspect the affected element.",
    "Repeat the same check.",
  ];
  return {
    kind,
    area,
    rect,
    pixels,
    fresh,
    confidence,
    reason,
    fix,
    test,
    selector: (issue.location ?? ":scope").replace(":scope", "body"),
  };
}
export function diagnose(issues: Issue[]) {
  const groups = new Map<string, Issue[]>();
  for (const i of issues) {
    const bucket = groups.get(i.group) ?? [];
    bucket.push(i);
    groups.set(i.group, bucket);
  }
  const priority = (i: Issue) =>
    Number(i.evidence!.fresh) * 8 +
    Number(i.severity === "error") * 4 +
    Number(i.kind === "clipped") * 2 +
    Number(!!i.evidence!.rect);
  return [...groups.values()]
    .map((items) => {
      const best = items.reduce((a, b) => (priority(a) > priority(b) ? a : b));
      return { ...describe(best), count: items.length };
    })
    .sort(
      (a, b) =>
        Number(a.confidence === "low") - Number(b.confidence === "low") ||
        Number(b.fresh) - Number(a.fresh) ||
        b.count - a.count,
    );
}

const priorRow = z.object({
  geometry: z
    .object({
      ids: z.array(z.string()).optional(),
      problems: z
        .array(
          z.object({
            id: z.string(),
            kind: z.string(),
            rect: z
              .object({
                x: z.number(),
                y: z.number(),
                w: z.number().nonnegative(),
                h: z.number().nonnegative(),
              })
              .optional(),
          }),
        )
        .optional(),
      errors: z.array(z.string()),
    })
    .optional(),
  image: z.string().optional(),
  name: z.string(),
  width: z.number(),
  status: z.enum(["review", "pass", "confirmed", "incomplete"]),
  findings: z
    .array(
      z.object({
        rect: z
          .object({
            x: z.number().nonnegative(),
            y: z.number().nonnegative(),
            w: z.number().positive(),
            h: z.number().positive(),
          })
          .optional(),
        area: z.string().max(4096),
        selector: z.string(),
        kind: z.string(),
        pixels: z.number().optional(),
        count: z.number(),
      }),
    )
    .optional(),
});
const baseline = z.object({ fingerprint: z.string(), rows: z.array(priorRow) });
export function readBaseline(dir: string, fingerprints: string[]) {
  if (!/^\.frontend-chaos\/scan-[a-zA-Z0-9_-]+$/.test(dir))
    throw Error("Use the previous local .frontend-chaos/scan-ID directory.");
  const path = join(dir, "report.json");
  for (const item of [".frontend-chaos", dir, path])
    if (lstatSync(item).isSymbolicLink())
      throw Error("Refusing linked scan evidence.");
  if (!lstatSync(path).isFile() || lstatSync(path).size > 96000000)
    throw Error("Invalid scan report.");
  const result = baseline.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!result.success || !fingerprints.includes(result.data.fingerprint))
    throw Error(
      "Use a compatible scan of the same origin, session configuration and plan.",
    );
  return result.data.rows;
}
type Prior = z.infer<typeof priorRow>;
export function compareRow(row: Row, old?: Prior) {
  if (!old) return "New check · no previous measurements";
  if (
    old.width !== row.width ||
    old.name !== row.name ||
    [old.status, row.status].includes("incomplete")
  )
    return "Comparison unavailable for incomplete or missing checks.";
  if (old.geometry?.problems && row.geometry) {
    const key = (p: { id: string; kind: string }) => p.id + " " + p.kind;
    const previous = new Set(old.geometry.problems.map(key)),
      now = new Set(row.geometry.problems.map(key)),
      affected = new Set(row.geometry.problems.map((p) => p.id)),
      ids = new Set(row.geometry.ids);
    row.changes = {
      added: [...now].filter((k) => !previous.has(k)),
      retained: [...now].filter((k) => previous.has(k)),
      cleared: old.geometry.problems
        .filter((p) => ids.has(p.id) && !affected.has(p.id))
        .map(key),
      missing: (old.geometry.ids ?? []).filter((k) => !ids.has(k)),
    };
    if (row.changes.missing.length && row.status === "pass") {
      row.status = "review";
      row.detail =
        "Previously measured controls moved or disappeared. Verify before accepting a repair.";
    }
  }
  const change =
    old.status +
    " → " +
    row.status +
    (old.geometry && row.geometry
      ? " · geometry " +
        old.geometry.errors.length +
        " → " +
        row.geometry.errors.length
      : "");
  if (!row.findings || !old.findings) return change;
  const key = (f: { selector: string; kind: string }) =>
    f.kind + " " + f.selector;
  const previous = new Map(old.findings.map((f) => [key(f), f]));
  let added = 0,
    retained = 0;
  for (const f of row.findings) {
    const prior = previous.get(key(f));
    if (!prior) {
      added++;
      f.change = "new";
      continue;
    }
    previous.delete(key(f));
    retained++;
    f.change = "still measured";
    if (prior.pixels !== undefined && f.pixels !== undefined)
      f.change += " · " + prior.pixels + " → " + f.pixels + "px";
    if (prior.count !== f.count)
      f.change += " · " + prior.count + " → " + f.count + " measurements";
  }
  row.missing = [...previous.values()].map(
    ({ area, kind }) => area + " · " + kind,
  );
  return (
    change +
    " · " +
    added +
    " new · " +
    retained +
    " retained · " +
    previous.size +
    " no longer measured"
  );
}
