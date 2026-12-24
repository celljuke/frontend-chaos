import type { scan } from "@frontend-chaos/reporter";

type ScanReport = Awaited<ReturnType<typeof scan>>;
type Row = ScanReport["rows"][number];
// Claude Code saves a text result over 50,000 characters to a file, and the
// agent then sees only a reference. Leave room for the image lines.
export const resultLimit = 40000;
const size = (value: unknown) => JSON.stringify(value)?.length ?? 0;
const short = (text: string, max = 600) =>
  text.length > max ? text.slice(0, max) + "…" : text;

const lean = (row: Row) => ({
  name: row.name,
  width: row.width,
  height: row.height,
  mode: row.mode,
  status: row.status,
  controlsStatus: row.controlsStatus,
  detail: short(row.detail),
  comparison: row.comparison && short(row.comparison),
  recovery: row.recovery,
});
const brief = (row: Row) => ({
  ...lean(row),
  injected: row.injected,
  failure: row.failure,
  readiness: row.readiness,
  network: row.network && { ...row.network, events: undefined },
  runtime: row.runtime,
  confirmedErrors: row.confirmedErrors?.slice(0, 5),
  trpcReads: row.trpcReads?.slice(0, 20),
  keyboard: row.keyboard && {
    reached: row.keyboard.order.length,
    issues: row.keyboard.issues.slice(0, 5),
  },
  list: row.list && {
    ...row.list,
    issues: row.list.issues.slice(0, 3),
    totalIssues: row.list.issues.length,
  },
  causes: row.causes?.slice(0, 5),
  controls: row.geometry?.errors.slice(0, 3).map((e) => short(e, 300)),
  totalControls: row.geometry?.errors.length,
  findings: row.findings
    ?.slice(0, 3)
    .map(({ kind, area, selector, pixels, confidence, count, change }) => ({
      kind,
      area,
      selector,
      pixels,
      confidence,
      count,
      change,
    })),
  totalFindings: row.findings?.length,
  missing: row.missing?.slice(0, 3),
  totalMissing: row.missing?.length,
  image: row.image,
  annotated: row.annotated,
  crops: row.crops,
});

// The full evidence stays in report.json and in the tools named in more.
export function scanResult(report: ScanReport, extra: object = {}): object {
  const base = {
    status: report.status,
    dir: report.dir,
    ...extra,
    summary: report.summary,
    defects: report.defects?.slice(0, 10),
    totalDefects: report.defects?.length,
    totalControlGroups: report.controlGroups?.length,
    stopped: report.stopped,
    baseline: report.baseline,
    fingerprint: report.fingerprint,
    regression: report.regression,
    standalone: report.standalone,
    breakpoints: report.breakpoints?.slice(0, 20),
    transitions: report.transitions?.slice(0, 10),
    more: "Rows are shortened. Call chaos_investigate with dir and check for controls, clips and measurements, or chaos_network_timeline for request events.",
  };
  const rows = report.rows.map(brief);
  if (size({ ...base, rows }) <= resultLimit) return { ...base, rows };
  // Large scans keep every status, and detail for the checks that need work.
  const small: (ReturnType<typeof lean> | ReturnType<typeof brief>)[] =
    report.rows.map(lean);
  const left = () => resultLimit - size({ ...base, rows: small });
  for (const status of ["confirmed", "incomplete", "review"])
    report.rows.forEach((row, i) => {
      if (row.status === status && size(rows[i]) - size(small[i]) < left())
        small[i] = rows[i];
    });
  if (left() >= 0) return { ...base, rows: small };
  const rank = (row: { status: string }) =>
    ["confirmed", "incomplete", "review", "pass"].indexOf(row.status);
  const kept = [...small].sort((a, b) => rank(a) - rank(b));
  while (
    kept.length > 1 &&
    size({ ...base, rows: kept, omittedRows: report.rows.length }) > resultLimit
  )
    kept.pop();
  return { ...base, rows: kept, omittedRows: report.rows.length - kept.length };
}

// Whole checks are left out, because half a measurement is misleading.
export function fitChecks<T extends { check: string }>(rows: T[]) {
  const kept = [...rows];
  const omitted: string[] = [];
  while (kept.length > 1 && size(kept) > resultLimit)
    omitted.unshift(kept.pop()!.check);
  return omitted.length
    ? [
        ...kept,
        {
          omittedChecks: omitted,
          next: "Pass one of these as check to see it.",
        },
      ]
    : kept;
}
